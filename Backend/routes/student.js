const express = require("express");
const mongoose = require("mongoose");
const {
  StudentAcademicRecord,
  SubjectOffering,
  StudentEnrollment,
  AttendanceSession,
  Ica,
  ScheduledTest,
  Notification,
  QuizAttempt,
  TimetableSlot,
} = require("../models");
const { requireAuth } = require("../middleware/auth");
const {
  requirePortal,
  requirePermission,
  requireAnyPermission,
  hasPermission,
} = require("../middleware/rbac");
const { logger } = require("../utils/logger");
const {
  getCohortStudentIds,
  findMatchingAttendanceSession,
  reconcileStudentResult,
} = require("../utils/quizHelpers");

const router = express.Router();

const PROG_HIERARCHY_POPULATE = {
  path: "programmeId",
  select: "programmeCode name isDeleted collegeId",
  populate: {
    path: "collegeId",
    select: "isDeleted institutionId",
    populate: {
      path: "institutionId",
      select: "isDeleted organizationId",
      populate: { path: "organizationId", select: "isDeleted" },
    },
  },
};

router.use(requireAuth, requirePortal("student"));

function handleError(res, err, fallbackMsg) {
  if (err?.name === "ValidationError" || err?.name === "CastError") {
    return res.status(400).json({ message: err.message });
  }
  logger.error(fallbackMsg, { error: err });
  return res.status(500).json({ message: fallbackMsg });
}

function calcPct(present, total) {
  if (!total) return null;
  return Number(((present / total) * 100).toFixed(2));
}

function isHierarchyActive(programme) {
  return Boolean(
    programme &&
      !programme.isDeleted &&
      programme.collegeId &&
      !programme.collegeId.isDeleted &&
      programme.collegeId.institutionId &&
      !programme.collegeId.institutionId.isDeleted &&
      programme.collegeId.institutionId.organizationId &&
      !programme.collegeId.institutionId.organizationId.isDeleted
  );
}

async function resolveActiveStudentContext(studentObjectId) {
  const academicRecord = await StudentAcademicRecord.findOne({
    studentId: studentObjectId,
    status: "ACTIVE",
    isDeleted: { $ne: true },
  })
    .sort({ academicYear: -1, semester: -1 })
    .populate(PROG_HIERARCHY_POPULATE)
    .lean();

  const programme = academicRecord?.programmeId || null;
  if (!academicRecord || !isHierarchyActive(programme)) {
    return null;
  }

  const activeOfferings = await SubjectOffering.find({
    programmeId: programme._id,
    academicYear: academicRecord.academicYear,
    isActive: true,
    isDeleted: { $ne: true },
  })
    .select("subjectId semester")
    .lean();

  const activeOfferingKeys = new Set(
    activeOfferings.map((o) => `${o.subjectId}:${o.semester}`)
  );

  return { academicRecord, programme, activeOfferingKeys };
}

async function fetchStudentIcaRecords(
  studentObjectId,
  { sort = { academicYear: -1, semester: -1, examType: 1 }, limit } = {}
) {
  const docs = await Ica.find({
    studentId: studentObjectId,
    isDeleted: { $ne: true },
  })
    .populate(PROG_HIERARCHY_POPULATE)
    .populate({
      path: "subjectId",
      match: { isDeleted: { $ne: true } },
      select: "subjectCode name",
    })
    .populate("teacherId", "name")
    .sort(sort)
    .lean();

  const activeHierarchyDocs = docs.filter(
    (d) => d.subjectId && isHierarchyActive(d.programmeId)
  );

  const progIds = [...new Set(activeHierarchyDocs.map((d) => d.programmeId._id.toString()))];
  const subIds = [...new Set(activeHierarchyDocs.map((d) => d.subjectId._id.toString()))];

  const offerings =
    progIds.length > 0 && subIds.length > 0
      ? await SubjectOffering.find({
          programmeId: { $in: progIds },
          subjectId: { $in: subIds },
          isDeleted: { $ne: true },
        })
          .select("subjectId programmeId academicYear semester")
          .lean()
      : [];

  const nonDeletedOfferingKeys = new Set(
    offerings.map((o) => `${o.subjectId}:${o.programmeId}:${o.academicYear}:${o.semester}`)
  );

  const filtered = activeHierarchyDocs.filter((d) =>
    nonDeletedOfferingKeys.has(
      `${d.subjectId._id}:${d.programmeId._id}:${d.academicYear}:${d.semester}`
    )
  );

  const sliced = typeof limit === "number" ? filtered.slice(0, limit) : filtered;

  return sliced.map((d) => ({
    id: d._id.toString(),
    subjectCode: d.subjectId.subjectCode,
    subjectName: d.subjectId.name,
    teacherName: d.teacherId?.name || "—",
    examType: d.examType,
    academicYear: d.academicYear,
    semester: d.semester,
    maxMarks: d.maxMarks,
    marksAwarded: d.marksAwarded,
    status: d.status,
  }));
}

async function fetchStudentScheduledTests(
  studentId,
  { records: existingRecords, enrollments: existingEnrollments, endTimeGte, limit } = {}
) {
  const [records, enrollments] =
    existingRecords && existingEnrollments
      ? [existingRecords, existingEnrollments]
      : await Promise.all([
          StudentAcademicRecord.find({
            studentId,
            status: "ACTIVE",
            isDeleted: { $ne: true },
          })
            .select("programmeId academicYear semester division batch")
            .lean(),
          StudentEnrollment.find({
            studentId,
            isDeleted: { $ne: true },
          })
            .select("programmeId subjectId academicYear semester division batch")
            .lean(),
        ]);

  if (records.length === 0 || enrollments.length === 0) {
    return [];
  }

  const recordByKey = new Map(
    records.map((r) => [
      `${r.programmeId?._id || r.programmeId}:${r.academicYear}:${r.semester}:${r.division}`,
      r,
    ])
  );

  const enrolledOrs = [];
  for (const enr of enrollments) {
    const progId = enr.programmeId?._id || enr.programmeId;
    const recKey = `${progId}:${enr.academicYear}:${enr.semester}:${enr.division}`;
    const rec = recordByKey.get(recKey);
    if (!rec) continue;

    const batchOptions = [null];
    if (enr.batch || rec.batch) {
      batchOptions.push(enr.batch || rec.batch);
    }
    enrolledOrs.push({
      programmeId: progId,
      subjectId: enr.subjectId?._id || enr.subjectId,
      academicYear: enr.academicYear,
      semester: enr.semester,
      division: enr.division,
      batch: { $in: batchOptions },
    });
  }

  if (enrolledOrs.length === 0) {
    return [];
  }

  const query = {
    isDeleted: { $ne: true },
    $or: enrolledOrs,
  };
  if (endTimeGte) {
    query.endTime = { $gte: endTimeGte };
  }

  const docs = await ScheduledTest.find(query)
    .populate("subjectId", "subjectCode name isDeleted")
    .populate("teacherId", "name sapId")
    .populate("programmeId", "programmeCode name")
    .sort({ startTime: 1 })
    .lean();

  const validDocs = docs.filter((d) => d.subjectId && !d.subjectId.isDeleted && d.programmeId);
  const slicedDocs = typeof limit === "number" ? validDocs.slice(0, limit) : validDocs;
  const testIds = slicedDocs.map((d) => d._id);
  const attempts =
    testIds.length > 0
      ? await QuizAttempt.find({
          scheduledTestId: { $in: testIds },
          studentId,
        }).lean()
      : [];
  const attemptByTestId = new Map(attempts.map((a) => [a.scheduledTestId.toString(), a]));
  const nowMs = Date.now();

  return slicedDocs.map((d) => {
    const att = attemptByTestId.get(d._id.toString()) || null;
    const ended = nowMs >= new Date(d.endTime).getTime();
    return {
      id: d._id.toString(),
      programmeCode: d.programmeId.programmeCode,
      programmeName: d.programmeId.name,
      subjectId: d.subjectId._id.toString(),
      subjectCode: d.subjectId.subjectCode,
      subjectName: d.subjectId.name,
      teacherName: d.teacherId?.name || "Faculty",
      teacherSapId: d.teacherId?.sapId || "",
      academicYear: d.academicYear,
      semester: d.semester,
      division: d.division,
      batch: d.batch,
      title: d.title,
      examType: d.examType,
      startTime: d.startTime,
      endTime: d.endTime,
      room: d.room || "",
      maxMarks: d.maxMarks ?? null,
      instructions: d.instructions || "",
      isOnlineQuiz: Boolean(d.isOnlineQuiz),
      quizStatus: d.quizStatus || "scheduled",
      durationMinutes: d.durationMinutes ?? null,
      questionCount: d.questionCount ?? null,
      attemptSummary: att
        ? {
            status: att.status,
            startedAt: att.startedAt,
            expiresAt: att.expiresAt,
            submittedAt: att.submittedAt,
            violationReason: att.violationReason,
            ...(ended ? { rawScore: att.rawScore, maxScore: att.maxScore } : {}),
          }
        : null,
    };
  });
}

async function fetchTimetableSlots({
  programmeId,
  academicYear,
  semester,
  division,
  batch,
  subjectIds,
  dayOfWeek,
}) {
  if (!subjectIds || subjectIds.length === 0 || dayOfWeek === 0) {
    return [];
  }

  const batchFilter = batch ? { $in: [null, batch] } : null;
  const filter = {
    programmeId,
    academicYear,
    semester,
    division,
    batch: batchFilter,
    subjectId: { $in: subjectIds },
    isDeleted: { $ne: true },
  };
  if (typeof dayOfWeek === "number") {
    filter.dayOfWeek = dayOfWeek;
  }

  const slots = await TimetableSlot.find(filter)
    .populate("subjectId", "subjectCode name")
    .populate("teacherId", "name")
    .sort({ dayOfWeek: 1, startTime: 1 })
    .lean();

  return slots.map((s) => ({
    id: s._id.toString(),
    academicYear: s.academicYear,
    semester: s.semester,
    division: s.division,
    batch: s.batch,
    type: s.type,
    subjectId: s.subjectId?._id?.toString() || "",
    subjectCode: s.subjectId?.subjectCode || "",
    subjectName: s.subjectId?.name || "",
    teacherName: s.teacherId?.name || "Faculty",
    dayOfWeek: s.dayOfWeek,
    startTime: s.startTime,
    endTime: s.endTime,
    room: s.room || "",
  }));
}

async function fetchStudentNotifications(userId, { unreadOnly = false, limit = 30 } = {}) {
  const itemFilter = {
    recipientId: userId,
    ...(unreadOnly ? { isRead: false } : {}),
  };
  const [items, unreadCount] = await Promise.all([
    Notification.find(itemFilter)
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean(),
    Notification.countDocuments({ recipientId: userId, isRead: false }),
  ]);

  return {
    unreadCount,
    notifications: items.map((n) => ({
      id: n._id.toString(),
      type: n.type,
      title: n.title,
      message: n.message,
      scheduledTestId: n.scheduledTestId ? n.scheduledTestId.toString() : null,
      isRead: Boolean(n.isRead),
      createdAt: n.createdAt,
    })),
  };
}

// GET /api/student/dashboard
router.get(
  "/dashboard",
  requireAnyPermission(
    [
      "attendance:read",
      "ica:read",
      "tests:read",
      "timetable:read",
      "notifications:read",
    ],
    "student"
  ),
  async (req, res) => {
  try {
    const studentObjectId = new mongoose.Types.ObjectId(req.user.userId);
    const studentPerms = req.user.portalPermissions?.student;
    const canReadAttendance = hasPermission(studentPerms, "attendance:read");
    const canReadIca = hasPermission(studentPerms, "ica:read");
    const canReadTests = hasPermission(studentPerms, "tests:read");
    const canReadTimetable = hasPermission(studentPerms, "timetable:read");
    const canReadNotifications = hasPermission(studentPerms, "notifications:read");

    const [ctx, recentIcaRows, notifSummary] = await Promise.all([
      canReadAttendance || canReadTests || canReadTimetable
        ? resolveActiveStudentContext(studentObjectId)
        : Promise.resolve(null),
      canReadIca
        ? fetchStudentIcaRecords(studentObjectId, {
            sort: { updatedAt: -1, createdAt: -1 },
            limit: 6,
          })
        : Promise.resolve([]),
      canReadNotifications
        ? fetchStudentNotifications(req.user.userId, { unreadOnly: true, limit: 5 })
        : Promise.resolve({ unreadCount: 0, notifications: [] }),
    ]);

    const recentIca = recentIcaRows.map(
      ({
        id,
        subjectCode,
        subjectName,
        examType,
        academicYear,
        semester,
        maxMarks,
        marksAwarded,
        status,
      }) => ({
        id,
        subjectCode,
        subjectName,
        examType,
        academicYear,
        semester,
        maxMarks,
        marksAwarded,
        status,
      })
    );

    const unreadNotifications = {
      count: notifSummary.unreadCount,
      items: notifSummary.notifications.map(
        ({ id, type, title, message, scheduledTestId, createdAt }) => ({
          id,
          type,
          title,
          message,
          scheduledTestId,
          createdAt,
        })
      ),
    };

    if (!ctx) {
      return res.json({
        programme: null,
        academicRecord: null,
        overallAttendance: { presentHours: 0, totalHours: 0, percentage: null },
        subjects: [],
        todaySchedule: [],
        upcomingTests: [],
        recentIca,
        unreadNotifications,
        attendanceTrend: [],
      });
    }

    const { academicRecord, programme, activeOfferingKeys } = ctx;

    const enrollments = await StudentEnrollment.find({
      studentId: studentObjectId,
      programmeId: programme._id,
      academicYear: academicRecord.academicYear,
      isDeleted: { $ne: true },
    })
      .populate({
        path: "subjectId",
        match: { isDeleted: { $ne: true } },
        select: "subjectCode syllabusYear name credits isElective",
      })
      .lean();

    const activeEnrollments = enrollments.filter(
      (e) => e.subjectId && activeOfferingKeys.has(`${e.subjectId._id}:${e.semester}`)
    );
    const activeSubjectIds = activeEnrollments.map((e) => e.subjectId._id);
    const currentSemSubjectIds = activeEnrollments
      .filter(
        (e) =>
          e.semester === academicRecord.semester &&
          e.division === academicRecord.division
      )
      .map((e) => e.subjectId._id);
    const todayDayOfWeek = new Date().getDay();

    const [attendanceRows, todaySlots, upcomingTestRows, recentAttendanceSessions] = await Promise.all([
      canReadAttendance && activeSubjectIds.length > 0
        ? AttendanceSession.aggregate([
            {
              $match: {
                "records.studentId": studentObjectId,
                programmeId: programme._id,
                academicYear: academicRecord.academicYear,
                subjectId: { $in: activeSubjectIds },
                isDeleted: { $ne: true },
              },
            },
            { $unwind: "$records" },
            { $match: { "records.studentId": studentObjectId } },
            {
              $group: {
                _id: {
                  subjectId: "$subjectId",
                  semester: "$semester",
                  type: "$type",
                },
                totalHours: { $sum: "$hours" },
                presentHours: {
                  $sum: { $cond: ["$records.isPresent", "$hours", 0] },
                },
              },
            },
          ])
        : Promise.resolve([]),
      canReadTimetable
        ? fetchTimetableSlots({
            programmeId: programme._id,
            academicYear: academicRecord.academicYear,
            semester: academicRecord.semester,
            division: academicRecord.division,
            batch: academicRecord.batch,
            subjectIds: currentSemSubjectIds,
            dayOfWeek: todayDayOfWeek,
          })
        : Promise.resolve([]),
      canReadTests
        ? fetchStudentScheduledTests(req.user.userId, {
            records: [academicRecord],
            enrollments: activeEnrollments,
            endTimeGte: new Date(),
            limit: 5,
          })
        : Promise.resolve([]),
      canReadAttendance && activeSubjectIds.length > 0
        ? AttendanceSession.find({
            "records.studentId": studentObjectId,
            programmeId: programme._id,
            academicYear: academicRecord.academicYear,
            semester: academicRecord.semester,
            subjectId: { $in: activeSubjectIds },
            isDeleted: { $ne: true },
          })
            .select("startTime records")
            .sort({ startTime: -1 })
            .limit(10)
            .lean()
        : Promise.resolve([]),
    ]);

    const attendanceTrend = [...recentAttendanceSessions].reverse().map((s) => {
      const d = new Date(s.startTime);
      const label = Number.isNaN(d.getTime())
        ? ""
        : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
      const myRecord = s.records?.find(
        (r) => r.studentId && r.studentId.toString() === req.user.userId
      );
      return {
        label,
        value: myRecord?.isPresent ? 100 : 0,
      };
    });

    const todaySchedule = todaySlots.map(
      ({
        id,
        subjectId,
        subjectCode,
        subjectName,
        teacherName,
        type,
        startTime,
        endTime,
        room,
        division,
        batch,
      }) => ({
        id,
        subjectId,
        subjectCode,
        subjectName,
        teacherName,
        type,
        startTime,
        endTime,
        room,
        division,
        batch,
      })
    );

    const upcomingTests = upcomingTestRows.map(
      ({
        id,
        subjectCode,
        subjectName,
        title,
        examType,
        startTime,
        endTime,
        room,
        maxMarks,
        isOnlineQuiz,
        quizStatus,
        durationMinutes,
        attemptSummary,
      }) => ({
        id,
        subjectCode,
        subjectName,
        title,
        examType,
        startTime,
        endTime,
        room,
        maxMarks,
        isOnlineQuiz,
        quizStatus,
        durationMinutes,
        attemptSummary,
      })
    );

    const statsBySubject = new Map();
    for (const row of attendanceRows) {
      if (!activeOfferingKeys.has(`${row._id.subjectId}:${row._id.semester}`)) {
        continue;
      }
      const sid = row._id.subjectId.toString();
      if (!statsBySubject.has(sid)) {
        statsBySubject.set(sid, {
          theory: { presentHours: 0, totalHours: 0, percentage: null },
          lab: { presentHours: 0, totalHours: 0, percentage: null },
        });
      }
      const entry = statsBySubject.get(sid);
      const bucket = row._id.type === "Lab" ? "lab" : "theory";
      entry[bucket] = {
        presentHours: entry[bucket].presentHours + row.presentHours,
        totalHours: entry[bucket].totalHours + row.totalHours,
        percentage: calcPct(
          entry[bucket].presentHours + row.presentHours,
          entry[bucket].totalHours + row.totalHours
        ),
      };
    }

    let overallPresent = 0;
    let overallTotal = 0;

    const subjects = canReadAttendance
      ? activeEnrollments
          .map((e) => {
            const sid = e.subjectId._id.toString();
            const breakdown = statsBySubject.get(sid) || {
              theory: { presentHours: 0, totalHours: 0, percentage: null },
              lab: { presentHours: 0, totalHours: 0, percentage: null },
            };
            const presentHours =
              breakdown.theory.presentHours + breakdown.lab.presentHours;
            const totalHours =
              breakdown.theory.totalHours + breakdown.lab.totalHours;

            overallPresent += presentHours;
            overallTotal += totalHours;

            return {
              enrollmentId: e._id,
              subjectId: e.subjectId._id,
              subjectCode: e.subjectId.subjectCode,
              syllabusYear: e.subjectId.syllabusYear,
              name: e.subjectId.name,
              credits: e.subjectId.credits,
              isElective: e.subjectId.isElective,
              enrollmentType: e.enrollmentType,
              presentHours,
              totalHours,
              percentage: calcPct(presentHours, totalHours),
              theory: breakdown.theory,
              lab: breakdown.lab,
            };
          })
          .sort((a, b) => a.subjectCode.localeCompare(b.subjectCode))
      : [];

    return res.json({
      programme,
      academicRecord: {
        academicYear: academicRecord.academicYear,
        semester: academicRecord.semester,
        division: academicRecord.division,
        batch: academicRecord.batch,
        status: academicRecord.status,
      },
      overallAttendance: {
        presentHours: overallPresent,
        totalHours: overallTotal,
        percentage: calcPct(overallPresent, overallTotal),
      },
      subjects,
      todaySchedule,
      upcomingTests,
      recentIca,
      unreadNotifications,
      attendanceTrend,
    });
  } catch (err) {
    return handleError(res, err, "Failed to load student dashboard");
  }
});

// GET /api/student/attendance-details?subjectId=...
router.get("/attendance-details", requirePermission("attendance:read", "student"), async (req, res) => {
  try {
    const studentObjectId = new mongoose.Types.ObjectId(req.user.userId);
    const { subjectId } = req.query;

    if (subjectId !== undefined && subjectId !== "") {
      if (typeof subjectId !== "string" || !mongoose.Types.ObjectId.isValid(subjectId)) {
        return res.status(400).json({ message: "Invalid subjectId" });
      }
    }

    const ctx = await resolveActiveStudentContext(studentObjectId);
    if (!ctx) {
      return res.json({ records: [] });
    }

    const { academicRecord, programme, activeOfferingKeys } = ctx;

    const filter = {
      "records.studentId": studentObjectId,
      programmeId: programme._id,
      academicYear: academicRecord.academicYear,
      isDeleted: { $ne: true },
    };

    if (subjectId) {
      filter.subjectId = new mongoose.Types.ObjectId(subjectId);
    }

    const sessions = await AttendanceSession.find(filter)
      .populate({
        path: "subjectId",
        match: { isDeleted: { $ne: true } },
        select: "subjectCode name",
      })
      .sort({ startTime: -1 })
      .lean();

    const records = sessions
      .filter((s) => s.subjectId && activeOfferingKeys.has(`${s.subjectId._id}:${s.semester}`))
      .map((s) => {
        const myRecord = s.records.find(
          (r) => r.studentId && r.studentId.toString() === req.user.userId
        );
        return {
          sessionId: s._id,
          subjectId: s.subjectId._id,
          subjectCode: s.subjectId.subjectCode,
          subjectName: s.subjectId.name,
          type: s.type,
          hours: s.hours,
          isExtra: s.isExtra,
          startTime: s.startTime,
          endTime: s.endTime,
          isPresent: Boolean(myRecord?.isPresent),
        };
      });

    return res.json({ records });
  } catch (err) {
    return handleError(res, err, "Failed to load detailed attendance");
  }
});

// GET /api/student/ica
router.get("/ica", requirePermission("ica:read", "student"), async (req, res) => {
  try {
    const studentObjectId = new mongoose.Types.ObjectId(req.user.userId);
    const records = await fetchStudentIcaRecords(studentObjectId);
    return res.json({ records });
  } catch (err) {
    return handleError(res, err, "Failed to load ICA marks");
  }
});

// GET /api/student/scheduled-tests
router.get("/scheduled-tests", requirePermission("tests:read", "student"), async (req, res) => {
  try {
    const tests = await fetchStudentScheduledTests(req.user.userId);
    return res.json({ tests });
  } catch (err) {
    return handleError(res, err, "Failed to load scheduled tests");
  }
});

function gradeQuizAnswers(quizQuestions, submittedAnswers) {
  const answerMap = new Map();
  if (Array.isArray(submittedAnswers)) {
    for (const a of submittedAnswers) {
      if (a && a.questionId) {
        answerMap.set(
          String(a.questionId),
          a.selectedOptionIndex !== null && a.selectedOptionIndex !== undefined
            ? Number(a.selectedOptionIndex)
            : null
        );
      }
    }
  }
  let rawScore = 0;
  let maxScore = 0;
  const normalizedAnswers = [];
  for (const q of quizQuestions || []) {
    const qid = q.questionId.toString();
    const marks = q.marks || 1;
    maxScore += marks;
    const sel = answerMap.has(qid) ? answerMap.get(qid) : null;
    if (sel !== null && sel === q.correctOptionIndex) {
      rawScore += marks;
    }
    normalizedAnswers.push({
      questionId: q.questionId,
      selectedOptionIndex: sel,
    });
  }
  return { rawScore, maxScore, normalizedAnswers };
}

// POST /api/student/scheduled-tests/:id/start
router.post("/scheduled-tests/:id/start", requirePermission("tests:attempt", "student"), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: "Invalid scheduled test id" });
    }
    const test = await ScheduledTest.findOne({
      _id: req.params.id,
      isDeleted: { $ne: true },
    }).lean();
    if (!test || !test.isOnlineQuiz) {
      return res.status(404).json({ message: "Online quiz not found" });
    }
    const cohortIds = await getCohortStudentIds(test);
    if (!cohortIds.includes(req.user.userId)) {
      return res.status(403).json({ message: "You are not enrolled in this quiz's cohort" });
    }
    if (test.quizStatus !== "published") {
      return res.status(403).json({ message: "This quiz has not been published by your teacher yet" });
    }

    const now = new Date();
    if (now < new Date(test.startTime)) {
      return res.status(403).json({ message: "Quiz has not started yet" });
    }
    if (now >= new Date(test.endTime)) {
      return res.status(403).json({ message: "Quiz window has already ended" });
    }

    let attempt = await QuizAttempt.findOne({
      scheduledTestId: test._id,
      studentId: req.user.userId,
    });

    if (attempt) {
      if (attempt.status !== "in_progress") {
        return res.status(409).json({
          message: "You have already submitted this quiz",
          status: attempt.status,
        });
      }
      if (now >= new Date(attempt.expiresAt)) {
        const graded = gradeQuizAnswers(test.quizQuestions, attempt.answers);
        attempt.status = "auto_submitted";
        attempt.violationReason = "time_expired";
        attempt.submittedAt = now;
        attempt.rawScore = graded.rawScore;
        attempt.maxScore = graded.maxScore;
        await attempt.save();
        return res.status(409).json({
          message: "Your quiz time has expired and your attempt was auto-submitted",
          status: attempt.status,
        });
      }
    } else {
      const endMs = new Date(test.endTime).getTime();
      const durationMs = test.durationMinutes ? test.durationMinutes * 60 * 1000 : Infinity;
      const expiresAt = new Date(Math.min(endMs, now.getTime() + durationMs));
      const maxScore = (test.quizQuestions || []).reduce((sum, q) => sum + (q.marks || 1), 0);

      attempt = await QuizAttempt.create({
        scheduledTestId: test._id,
        studentId: req.user.userId,
        startedAt: now,
        expiresAt,
        maxScore,
      });
    }

    const sanitizedQuestions = (test.quizQuestions || []).map((q, index) => ({
      index,
      questionId: q.questionId.toString(),
      questionText: q.questionText,
      options: q.options,
      marks: q.marks || 1,
    }));

    logger.audit("student.quiz.start", req, {
      testId: test._id.toString(),
      attemptId: attempt._id.toString(),
      questionCount: sanitizedQuestions.length,
    });
    return res.json({
      attemptId: attempt._id.toString(),
      startedAt: attempt.startedAt,
      expiresAt: attempt.expiresAt,
      savedAnswers: (attempt.answers || []).map((a) => ({
        questionId: a.questionId.toString(),
        selectedOptionIndex: a.selectedOptionIndex,
      })),
      questions: sanitizedQuestions,
    });
  } catch (err) {
    return handleError(res, err, "Failed to start quiz");
  }
});

// POST /api/student/scheduled-tests/:id/submit
router.post("/scheduled-tests/:id/submit", requirePermission("tests:attempt", "student"), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: "Invalid scheduled test id" });
    }
    const test = await ScheduledTest.findOne({
      _id: req.params.id,
      isDeleted: { $ne: true },
    }).lean();
    if (!test || !test.isOnlineQuiz) {
      return res.status(404).json({ message: "Online quiz not found" });
    }

    const attempt = await QuizAttempt.findOne({
      scheduledTestId: test._id,
      studentId: req.user.userId,
    });
    if (!attempt) {
      return res.status(404).json({ message: "No active quiz attempt found" });
    }
    if (attempt.status !== "in_progress") {
      return res.json({
        alreadySubmitted: true,
        status: attempt.status,
        violationReason: attempt.violationReason,
        submittedAt: attempt.submittedAt,
      });
    }

    const { answers, autoSubmitted, violationReason } = req.body || {};
    const graded = gradeQuizAnswers(test.quizQuestions, answers);
    const allowedViolations = new Set(["tab_switch", "window_blur", "fullscreen_exit", "time_expired"]);

    attempt.answers = graded.normalizedAnswers;
    attempt.rawScore = graded.rawScore;
    attempt.maxScore = graded.maxScore;
    attempt.submittedAt = new Date();
    attempt.status = autoSubmitted ? "auto_submitted" : "submitted";
    attempt.violationReason = autoSubmitted
      ? allowedViolations.has(violationReason)
        ? violationReason
        : "tab_switch"
      : null;

    await attempt.save();

    logger.audit("student.quiz.submit", req, {
      testId: test._id.toString(),
      attemptId: attempt._id.toString(),
      status: attempt.status,
      violationReason: attempt.violationReason,
      rawScore: attempt.rawScore,
      maxScore: attempt.maxScore,
    });

    return res.json({
      status: attempt.status,
      violationReason: attempt.violationReason,
      submittedAt: attempt.submittedAt,
      message: autoSubmitted
        ? "Quiz auto-submitted due to leaving the test window."
        : "Quiz submitted successfully!",
    });
  } catch (err) {
    return handleError(res, err, "Failed to submit quiz");
  }
});

// GET /api/student/scheduled-tests/:id/result
router.get("/scheduled-tests/:id/result", requirePermission("tests:read", "student"), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: "Invalid scheduled test id" });
    }
    const test = await ScheduledTest.findOne({
      _id: req.params.id,
      isDeleted: { $ne: true },
    }).lean();
    if (!test || !test.isOnlineQuiz) {
      return res.status(404).json({ message: "Online quiz not found" });
    }

    const attempt = await QuizAttempt.findOne({
      scheduledTestId: test._id,
      studentId: req.user.userId,
    }).lean();

    if (!attempt) {
      const cohortIds = await getCohortStudentIds(test);
      if (!cohortIds.includes(req.user.userId)) {
        return res.status(403).json({ message: "You are not enrolled in this quiz's cohort" });
      }
    }

    const now = new Date();
    if (now < new Date(test.endTime)) {
      return res.json({
        resultsLocked: true,
        endTime: test.endTime,
        attemptStatus: attempt ? attempt.status : "not_started",
        violationReason: attempt ? attempt.violationReason : null,
        submittedAt: attempt ? attempt.submittedAt : null,
      });
    }

    const { matchedSession } = await findMatchingAttendanceSession(test);
    const reconciled = reconcileStudentResult(req.user.userId, attempt, matchedSession);
    const maxScore = (test.quizQuestions || []).reduce((sum, q) => sum + (q.marks || 1), 0);

    const ansMap = new Map(
      (attempt?.answers || []).map((a) => [a.questionId.toString(), a.selectedOptionIndex])
    );

    const review = (test.quizQuestions || []).map((q, idx) => ({
      index: idx,
      questionText: q.questionText,
      options: q.options,
      correctOptionIndex: q.correctOptionIndex,
      selectedOptionIndex: ansMap.has(q.questionId.toString())
        ? ansMap.get(q.questionId.toString())
        : null,
      marks: q.marks || 1,
    }));

    return res.json({
      resultsLocked: false,
      attemptStatus: attempt ? attempt.status : "not_started",
      violationReason: attempt ? attempt.violationReason : null,
      submittedAt: attempt ? attempt.submittedAt : null,
      rawScore: attempt ? attempt.rawScore : 0,
      maxScore,
      effectiveStatus: reconciled.effectiveStatus,
      effectiveScore: reconciled.effectiveScore,
      review,
    });
  } catch (err) {
    return handleError(res, err, "Failed to load quiz result");
  }
});

// GET /api/student/timetable
router.get("/timetable", requirePermission("timetable:read", "student"), async (req, res) => {
  try {
    const rec = await StudentAcademicRecord.findOne({
      studentId: req.user.userId,
      status: "ACTIVE",
      isDeleted: { $ne: true },
    })
      .sort({ semester: -1, createdAt: -1 })
      .lean();

    if (!rec) {
      return res.json({ slots: [] });
    }

    const enrollments = await StudentEnrollment.find({
      studentId: req.user.userId,
      programmeId: rec.programmeId,
      academicYear: rec.academicYear,
      semester: rec.semester,
      division: rec.division,
      isDeleted: { $ne: true },
    })
      .select("subjectId batch")
      .lean();

    const slots = await fetchTimetableSlots({
      programmeId: rec.programmeId,
      academicYear: rec.academicYear,
      semester: rec.semester,
      division: rec.division,
      batch: rec.batch,
      subjectIds: enrollments.map((e) => e.subjectId),
    });

    return res.json({ slots });
  } catch (err) {
    return handleError(res, err, "Failed to load timetable");
  }
});

// GET /api/student/notifications
router.get("/notifications", requirePermission("notifications:read", "student"), async (req, res) => {
  try {
    const result = await fetchStudentNotifications(req.user.userId, { limit: 30 });
    return res.json(result);
  } catch (err) {
    return handleError(res, err, "Failed to load notifications");
  }
});

// PATCH /api/student/notifications/read-all
router.patch("/notifications/read-all", requirePermission("notifications:update", "student"), async (req, res) => {
  try {
    await Notification.updateMany(
      { recipientId: req.user.userId, isRead: false },
      { $set: { isRead: true, readAt: new Date() } }
    );
    return res.json({ message: "All notifications marked as read" });
  } catch (err) {
    return handleError(res, err, "Failed to mark notifications as read");
  }
});

// PATCH /api/student/notifications/:id/read
router.patch("/notifications/:id/read", requirePermission("notifications:update", "student"), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: "Invalid notification id" });
    }
    await Notification.findOneAndUpdate(
      { _id: req.params.id, recipientId: req.user.userId },
      { $set: { isRead: true, readAt: new Date() } }
    );
    return res.json({ message: "Notification marked as read" });
  } catch (err) {
    return handleError(res, err, "Failed to mark notification as read");
  }
});

module.exports = router;
