const express = require("express");
const mongoose = require("mongoose");
const {
  SubjectOffering,
  SubjectAllocation,
  StudentAcademicRecord,
  StudentEnrollment,
  AttendanceSession,
  Ica,
  ScheduledTest,
  Notification,
  User,
  Question,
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
const { sendTestNotificationEmail } = require("../utils/mailer");
const { emitToUsers } = require("../utils/sseBus");
const { logger } = require("../utils/logger");
const {
  getCohortStudentIds,
  findMatchingAttendanceSession,
  reconcileStudentResult,
  notifyEndedQuizzes,
} = require("../utils/quizHelpers");

const router = express.Router();

const ICA_EXAM_TYPES = new Set(["Test1", "Test1_Retest", "Test2", "Assignment1", "Lab", "Quiz"]);

const PROG_HIERARCHY_POPULATE = {
  path: "programmeId",
  match: { isDeleted: { $ne: true } },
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

router.use(requireAuth, requirePortal("faculty"));

function isValidObjectId(id) {
  return typeof id === "string"
    ? mongoose.Types.ObjectId.isValid(id)
    : id instanceof mongoose.Types.ObjectId;
}

function handleError(res, err, fallbackMsg) {
  if (err?.code === 11000) {
    return res.status(409).json({ message: "Duplicate record already exists" });
  }
  if (err?.name === "ValidationError" || err?.name === "CastError") {
    return res.status(400).json({ message: err.message });
  }
  logger.error(fallbackMsg, { error: err });
  return res.status(500).json({ message: fallbackMsg });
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

function getRefId(value) {
  return value && typeof value === "object" && value._id ? value._id : value;
}

function buildRosterFilter(allocation) {
  const filter = {
    subjectId: getRefId(allocation.subjectId),
    programmeId: getRefId(allocation.programmeId),
    academicYear: allocation.academicYear,
    semester: allocation.semester,
    division: allocation.division,
    isDeleted: { $ne: true },
  };
  if (allocation.batch && !(allocation.type === "Theory" && allocation.batch === "ALL")) {
    filter.batch = allocation.batch;
  }
  return filter;
}

async function findActiveOwnedAllocation(
  allocationId,
  userId,
  { requireActiveOffering = false } = {}
) {
  if (!isValidObjectId(allocationId)) {
    return { errorStatus: 400, errorMessage: "Invalid allocationId" };
  }

  const allocation = await SubjectAllocation.findOne({
    _id: allocationId,
    isDeleted: { $ne: true },
  })
    .populate(PROG_HIERARCHY_POPULATE)
    .populate({
      path: "subjectId",
      match: { isDeleted: { $ne: true } },
      select: "subjectCode syllabusYear name hasTheory hasLab",
    });

  if (!allocation || allocation.teacherId.toString() !== userId) {
    return { errorStatus: 404, errorMessage: "Allocation not found" };
  }
  if (!allocation.subjectId || !isHierarchyActive(allocation.programmeId)) {
    return { errorStatus: 404, errorMessage: "Allocation not found" };
  }

  let offering = null;
  if (requireActiveOffering) {
    offering = await SubjectOffering.findOne({
      subjectId: allocation.subjectId._id,
      programmeId: allocation.programmeId._id,
      academicYear: allocation.academicYear,
      semester: allocation.semester,
      isDeleted: { $ne: true },
    }).lean();

    if (!offering || !offering.isActive) {
      return {
        errorStatus: 400,
        errorMessage: "This subject offering is not active for the selected semester",
      };
    }
  }

  return { allocation, offering };
}

async function getActiveTeacherAllocations(teacherId) {
  const allocations = await SubjectAllocation.find({
    teacherId,
    isDeleted: { $ne: true },
  })
    .populate(PROG_HIERARCHY_POPULATE)
    .populate({
      path: "subjectId",
      match: { isDeleted: { $ne: true } },
      select: "subjectCode syllabusYear name hasTheory hasLab",
    })
    .sort({ academicYear: -1, semester: 1, division: 1, type: 1 });

  const offerings = await SubjectOffering.find({
    subjectId: { $in: allocations.map((a) => a.subjectId?._id).filter(Boolean) },
    isDeleted: { $ne: true },
  }).lean();

  const offeringMap = new Map();
  for (const off of offerings) {
    const key = `${off.subjectId}:${off.programmeId}:${off.academicYear}:${off.semester}`;
    offeringMap.set(key, off);
  }

  const active = [];
  for (const alloc of allocations) {
    if (!alloc.programmeId || !alloc.subjectId || !isHierarchyActive(alloc.programmeId)) {
      continue;
    }

    const offKey = `${alloc.subjectId._id}:${alloc.programmeId._id}:${alloc.academicYear}:${alloc.semester}`;
    const offering = offeringMap.get(offKey);
    if (!offering || !offering.isActive) continue;

    active.push({ alloc, offering });
  }

  return active;
}

async function fetchTeacherDefaulters(teacherObjectId, { subjectId = null } = {}) {
  const matchStage = { teacherId: teacherObjectId, isDeleted: { $ne: true } };
  if (subjectId) {
    matchStage.subjectId = new mongoose.Types.ObjectId(subjectId);
  }

  return AttendanceSession.aggregate([
    { $match: matchStage },
    { $unwind: "$records" },
    {
      $group: {
        _id: {
          studentId: "$records.studentId",
          subjectId: "$subjectId",
          programmeId: "$programmeId",
          academicYear: "$academicYear",
          semester: "$semester",
        },
        totalHours: { $sum: "$hours" },
        presentHours: {
          $sum: { $cond: ["$records.isPresent", "$hours", 0] },
        },
      },
    },
    { $match: { totalHours: { $gt: 0 } } },
    {
      $project: {
        totalHours: 1,
        presentHours: 1,
        percentage: {
          $round: [
            { $multiply: [{ $divide: ["$presentHours", "$totalHours"] }, 100] },
            2,
          ],
        },
      },
    },
    { $match: { percentage: { $lt: 75 } } },
    {
      $lookup: {
        from: "users",
        localField: "_id.studentId",
        foreignField: "_id",
        as: "student",
      },
    },
    { $unwind: "$student" },
    { $match: { "student.isDeleted": { $ne: true } } },
    {
      $lookup: {
        from: "subjects",
        localField: "_id.subjectId",
        foreignField: "_id",
        as: "subject",
      },
    },
    { $unwind: "$subject" },
    { $match: { "subject.isDeleted": { $ne: true } } },
    {
      $lookup: {
        from: "programmes",
        localField: "_id.programmeId",
        foreignField: "_id",
        as: "programme",
      },
    },
    { $unwind: "$programme" },
    { $match: { "programme.isDeleted": { $ne: true } } },
    {
      $lookup: {
        from: "colleges",
        localField: "programme.collegeId",
        foreignField: "_id",
        as: "college",
      },
    },
    { $unwind: "$college" },
    { $match: { "college.isDeleted": { $ne: true } } },
    {
      $lookup: {
        from: "institutions",
        localField: "college.institutionId",
        foreignField: "_id",
        as: "institution",
      },
    },
    { $unwind: "$institution" },
    { $match: { "institution.isDeleted": { $ne: true } } },
    {
      $lookup: {
        from: "organizations",
        localField: "institution.organizationId",
        foreignField: "_id",
        as: "organization",
      },
    },
    { $unwind: "$organization" },
    { $match: { "organization.isDeleted": { $ne: true } } },
    {
      $project: {
        _id: 0,
        studentId: "$_id.studentId",
        sapId: "$student.sapId",
        studentName: "$student.name",
        programmeCode: "$programme.programmeCode",
        programmeName: "$programme.name",
        subjectCode: "$subject.subjectCode",
        subjectName: "$subject.name",
        semester: "$_id.semester",
        academicYear: "$_id.academicYear",
        presentHours: 1,
        totalHours: 1,
        percentage: 1,
      },
    },
    {
      $sort: {
        percentage: 1,
        programmeCode: 1,
        subjectCode: 1,
        sapId: 1,
      },
    },
  ]);
}

// GET /api/faculty/dashboard
router.get(
  "/dashboard",
  requireAnyPermission(
    [
      "attendance:read",
      "attendance:mark",
      "attendance:update",
      "ica:read",
      "tests:read",
      "questions:read",
      "timetable:read",
      "notifications:read",
    ],
    "faculty"
  ),
  async (req, res) => {
  try {
    if (!isValidObjectId(req.user.userId)) {
      return res.status(400).json({ message: "Invalid user id" });
    }
    const teacherId = req.user.userId;
    const teacherObjectId = new mongoose.Types.ObjectId(teacherId);
    const facultyPerms = req.user.portalPermissions?.faculty;
    const canReadAttendance = hasPermission(facultyPerms, "attendance:read");
    const canMarkOrUpdateAttendance =
      hasPermission(facultyPerms, "attendance:mark") ||
      hasPermission(facultyPerms, "attendance:update");
    const canReadIca = hasPermission(facultyPerms, "ica:read");
    const canReadTests = hasPermission(facultyPerms, "tests:read");
    const canReadTimetable = hasPermission(facultyPerms, "timetable:read");
    const canReadNotifications = hasPermission(facultyPerms, "notifications:read");
    const canReadQuestions = hasPermission(facultyPerms, "questions:read");

    const now = new Date();
    const todayDayOfWeek = now.getDay();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    const fortyEightHoursAgo = new Date(now.getTime() - 48 * 60 * 60 * 1000);

    if (canReadTests || canReadNotifications) {
      await notifyEndedQuizzes({ teacherId });
    }

    const [
      activeAllocations,
      todaySlots,
      allDefaulters,
      upcomingTestDocs,
      unreadCount,
      unreadNotificationDocs,
      subjectHealth,
      recentSessionDocs,
      todaySessionDocs,
      icaDocs,
      draftTestDocs,
      recentEditableDocs,
      activeQuizDocs,
    ] = await Promise.all([
      canReadAttendance ||
      canMarkOrUpdateAttendance ||
      canReadIca ||
      canReadTests ||
      canReadQuestions
        ? getActiveTeacherAllocations(teacherId)
        : Promise.resolve([]),
      canReadTimetable
        ? TimetableSlot.find({
            teacherId,
            dayOfWeek: todayDayOfWeek,
            isDeleted: { $ne: true },
          })
            .populate("programmeId", "programmeCode name")
            .populate("subjectId", "subjectCode name")
            .sort({ startTime: 1 })
            .lean()
        : Promise.resolve([]),
      canReadAttendance ? fetchTeacherDefaulters(teacherObjectId) : Promise.resolve([]),
      canReadTests
        ? ScheduledTest.find({
            teacherId,
            isDeleted: { $ne: true },
            endTime: { $gte: now },
          })
            .populate("subjectId", "subjectCode name")
            .populate("programmeId", "programmeCode name")
            .sort({ startTime: 1 })
            .lean()
        : Promise.resolve([]),
      canReadNotifications
        ? Notification.countDocuments({ recipientId: teacherId, isRead: false })
        : Promise.resolve(0),
      canReadNotifications
        ? Notification.find({ recipientId: teacherId, isRead: false })
            .sort({ createdAt: -1 })
            .limit(5)
            .lean()
        : Promise.resolve([]),
      canReadAttendance
        ? AttendanceSession.aggregate([
            { $match: { teacherId: teacherObjectId, isDeleted: { $ne: true } } },
            { $unwind: "$records" },
            {
              $group: {
                _id: "$subjectId",
                totalHours: { $sum: "$hours" },
                presentHours: {
                  $sum: { $cond: ["$records.isPresent", "$hours", 0] },
                },
              },
            },
            { $match: { totalHours: { $gt: 0 } } },
            {
              $lookup: {
                from: "subjects",
                localField: "_id",
                foreignField: "_id",
                as: "subject",
              },
            },
            { $unwind: "$subject" },
            { $match: { "subject.isDeleted": { $ne: true } } },
            {
              $project: {
                _id: 0,
                subjectCode: "$subject.subjectCode",
                subjectName: "$subject.name",
                presentHours: 1,
                totalHours: 1,
                percentage: {
                  $round: [
                    { $multiply: [{ $divide: ["$presentHours", "$totalHours"] }, 100] },
                    2,
                  ],
                },
              },
            },
            { $sort: { subjectCode: 1 } },
          ])
        : Promise.resolve([]),
      canReadAttendance
        ? AttendanceSession.find({
            teacherId: teacherObjectId,
            isDeleted: { $ne: true },
          })
            .select("startTime records")
            .sort({ startTime: -1 })
            .limit(10)
            .lean()
        : Promise.resolve([]),
      canReadAttendance
        ? AttendanceSession.find({
            teacherId: teacherObjectId,
            isDeleted: { $ne: true },
            startTime: { $gte: startOfToday, $lte: endOfToday },
          })
            .select("programmeId subjectId academicYear semester division batch type")
            .lean()
        : Promise.resolve([]),
      canReadIca
        ? Ica.find({
            teacherId: teacherObjectId,
            isDeleted: { $ne: true },
          })
            .select("programmeId subjectId academicYear semester")
            .lean()
        : Promise.resolve([]),
      canReadTests
        ? ScheduledTest.find({
            teacherId,
            isDeleted: { $ne: true },
            isOnlineQuiz: true,
            quizStatus: "draft",
          })
            .populate("subjectId", "subjectCode name")
            .populate("programmeId", "programmeCode name")
            .sort({ startTime: 1 })
            .lean()
        : Promise.resolve([]),
      canReadAttendance
        ? AttendanceSession.find({
            teacherId: teacherObjectId,
            isDeleted: { $ne: true },
            createdAt: { $gte: fortyEightHoursAgo },
          })
            .populate("programmeId", "programmeCode")
            .populate("subjectId", "subjectCode name")
            .sort({ createdAt: -1 })
            .limit(5)
            .lean()
        : Promise.resolve([]),
      canReadTests
        ? ScheduledTest.find({
            teacherId,
            isDeleted: { $ne: true },
            isOnlineQuiz: true,
            quizStatus: { $in: ["published", "closed"] },
          })
            .populate("subjectId", "subjectCode name")
            .populate("programmeId", "programmeCode name")
            .sort({ startTime: -1 })
            .limit(5)
            .lean()
        : Promise.resolve([]),
    ]);

    const allocations = activeAllocations.map(({ alloc }) => ({
      id: alloc._id.toString(),
      programmeId: alloc.programmeId._id.toString(),
      programmeCode: alloc.programmeId.programmeCode,
      programmeName: alloc.programmeId.name,
      subjectId: alloc.subjectId._id.toString(),
      subjectCode: alloc.subjectId.subjectCode,
      subjectName: alloc.subjectId.name,
      academicYear: alloc.academicYear,
      semester: alloc.semester,
      division: alloc.division,
      batch: alloc.batch,
      type: alloc.type,
    }));

    const todaySchedule = todaySlots.map((s) => ({
      id: s._id.toString(),
      allocationId: s.allocationId ? s.allocationId.toString() : "",
      programmeId: s.programmeId?._id?.toString() || "",
      programmeCode: s.programmeId?.programmeCode || "",
      programmeName: s.programmeId?.name || "",
      subjectId: s.subjectId?._id?.toString() || "",
      subjectCode: s.subjectId?.subjectCode || "",
      subjectName: s.subjectId?.name || "",
      academicYear: s.academicYear,
      semester: s.semester,
      division: s.division,
      batch: s.batch,
      type: s.type,
      startTime: s.startTime,
      endTime: s.endTime,
      room: s.room || "",
    }));

    const defaulters = allDefaulters.slice(0, 10).map((d) => ({
      studentId: d.studentId,
      sapId: d.sapId,
      studentName: d.studentName,
      programmeCode: d.programmeCode,
      subjectCode: d.subjectCode,
      subjectName: d.subjectName,
      semester: d.semester,
      academicYear: d.academicYear,
      presentHours: d.presentHours,
      totalHours: d.totalHours,
      percentage: d.percentage,
    }));

    const validUpcomingTests = upcomingTestDocs.filter((d) => d.subjectId && d.programmeId);
    const upcomingTests = validUpcomingTests.slice(0, 5).map((d) => ({
      id: d._id.toString(),
      programmeCode: d.programmeId.programmeCode,
      subjectCode: d.subjectId.subjectCode,
      subjectName: d.subjectId.name,
      title: d.title,
      examType: d.examType,
      startTime: d.startTime,
      endTime: d.endTime,
      room: d.room || "",
      maxMarks: d.maxMarks ?? null,
      isOnlineQuiz: Boolean(d.isOnlineQuiz),
      quizStatus: d.quizStatus || "scheduled",
      durationMinutes: d.durationMinutes ?? null,
      questionCount: d.questionCount ?? null,
    }));

    const unreadItems = unreadNotificationDocs.map((n) => ({
      id: n._id.toString(),
      type: n.type,
      title: n.title,
      message: n.message,
      scheduledTestId: n.scheduledTestId ? n.scheduledTestId.toString() : null,
      isRead: Boolean(n.isRead),
      createdAt: n.createdAt,
    }));

    const attendanceTrend = recentSessionDocs
      .slice()
      .reverse()
      .map((s) => {
        const total = Array.isArray(s.records) ? s.records.length : 0;
        const present = total > 0 ? s.records.filter((r) => r.isPresent).length : 0;
        const value = total > 0 ? Math.round((present / total) * 10000) / 100 : 0;
        const label = s.startTime
          ? new Date(s.startTime).toLocaleDateString("en-US", {
              month: "short",
              day: "numeric",
            })
          : "";
        return { label, value };
      });

    const unmarkedSlotsToday =
      canReadAttendance && canReadTimetable
        ? todaySchedule.filter((slot) => {
            const hasSession = todaySessionDocs.some(
              (sess) =>
                String(sess.programmeId) === slot.programmeId &&
                String(sess.subjectId) === slot.subjectId &&
                sess.academicYear === slot.academicYear &&
                sess.semester === slot.semester &&
                sess.division === slot.division &&
                sess.type === slot.type &&
                ((slot.type === "Theory" && slot.batch === "ALL") ||
                  !slot.batch ||
                  sess.batch === slot.batch)
            );
            return !hasSession;
          })
        : [];

    const icaKeySet = new Set(
      icaDocs.map(
        (doc) => `${doc.programmeId}:${doc.subjectId}:${doc.academicYear}:${doc.semester}`
      )
    );
    const pendingIcaAllocations = canReadIca
      ? allocations.filter(
          (a) => !icaKeySet.has(`${a.programmeId}:${a.subjectId}:${a.academicYear}:${a.semester}`)
        )
      : [];

    const draftTests = draftTestDocs
      .filter((d) => d.subjectId && d.programmeId)
      .map((d) => ({
        id: d._id.toString(),
        programmeCode: d.programmeId.programmeCode,
        subjectCode: d.subjectId.subjectCode,
        subjectName: d.subjectId.name,
        title: d.title,
        examType: d.examType,
        startTime: d.startTime,
        endTime: d.endTime,
        room: d.room || "",
        maxMarks: d.maxMarks ?? null,
        isOnlineQuiz: Boolean(d.isOnlineQuiz),
        quizStatus: d.quizStatus || "draft",
        durationMinutes: d.durationMinutes ?? null,
        questionCount: d.questionCount ?? null,
      }));

    const recentEditableSessions = recentEditableDocs.map((s) => {
      const records = Array.isArray(s.records) ? s.records : [];
      return {
        id: s._id.toString(),
        programmeId: s.programmeId?._id?.toString() || "",
        programmeCode: s.programmeId?.programmeCode || "",
        subjectId: s.subjectId?._id?.toString() || "",
        subjectCode: s.subjectId?.subjectCode || "",
        subjectName: s.subjectId?.name || "",
        academicYear: s.academicYear,
        semester: s.semester,
        division: s.division,
        batch: s.batch || null,
        date: s.startTime ? new Date(s.startTime).toISOString().slice(0, 10) : null,
        startTime: s.startTime,
        endTime: s.endTime,
        hours: s.hours,
        presentCount: records.filter((r) => r.isPresent).length,
        totalCount: records.length,
        createdAt: s.createdAt,
      };
    });

    const validActiveQuizzes = activeQuizDocs.filter((q) => q.subjectId && q.programmeId);
    const activeQuizIds = validActiveQuizzes.map((q) => q._id);

    const uniqueSubjectMap = new Map();
    for (const a of allocations) {
      if (!uniqueSubjectMap.has(a.subjectId)) {
        uniqueSubjectMap.set(a.subjectId, {
          subjectId: a.subjectId,
          subjectCode: a.subjectCode,
          subjectName: a.subjectName,
        });
      }
    }
    const uniqueSubjectIds = Array.from(uniqueSubjectMap.keys()).map(
      (id) => new mongoose.Types.ObjectId(id)
    );

    const [attemptStats, cohortLists, questionBankCounts] = await Promise.all([
      activeQuizIds.length > 0
        ? QuizAttempt.aggregate([
            { $match: { scheduledTestId: { $in: activeQuizIds } } },
            {
              $group: {
                _id: { scheduledTestId: "$scheduledTestId", status: "$status" },
                count: { $sum: 1 },
              },
            },
          ])
        : [],
      Promise.all(
        validActiveQuizzes.map((q) =>
          getCohortStudentIds({
            programmeId: q.programmeId._id,
            subjectId: q.subjectId._id,
            academicYear: q.academicYear,
            semester: q.semester,
            division: q.division,
            batch: q.batch,
          })
        )
      ),
      canReadQuestions && uniqueSubjectIds.length > 0
        ? Question.aggregate([
            {
              $match: {
                teacherId: teacherObjectId,
                subjectId: { $in: uniqueSubjectIds },
                isDeleted: { $ne: true },
              },
            },
            { $group: { _id: "$subjectId", count: { $sum: 1 } } },
          ])
        : [],
    ]);

    const attemptMap = new Map();
    for (const row of attemptStats) {
      const qid = row._id.scheduledTestId.toString();
      if (!attemptMap.has(qid)) {
        attemptMap.set(qid, { submittedCount: 0, inProgressCount: 0 });
      }
      const entry = attemptMap.get(qid);
      if (row._id.status === "submitted" || row._id.status === "auto_submitted") {
        entry.submittedCount += row.count;
      } else if (row._id.status === "in_progress") {
        entry.inProgressCount += row.count;
      }
    }

    const activeQuizzes = validActiveQuizzes.map((q, idx) => {
      const qid = q._id.toString();
      const counts = attemptMap.get(qid) || { submittedCount: 0, inProgressCount: 0 };
      return {
        id: qid,
        title: q.title,
        subjectCode: q.subjectId.subjectCode,
        subjectName: q.subjectId.name,
        programmeCode: q.programmeId.programmeCode,
        quizStatus: q.quizStatus,
        startTime: q.startTime,
        endTime: q.endTime,
        durationMinutes: q.durationMinutes ?? null,
        questionCount: q.questionCount ?? null,
        submittedCount: counts.submittedCount,
        inProgressCount: counts.inProgressCount,
        enrolledCount: cohortLists[idx] ? cohortLists[idx].length : 0,
      };
    });

    const questionCountMap = new Map(
      questionBankCounts.map((row) => [row._id.toString(), row.count])
    );
    const questionBankBySubject = canReadQuestions
      ? Array.from(uniqueSubjectMap.values())
          .map((subj) => ({
            subjectId: subj.subjectId,
            subjectCode: subj.subjectCode,
            subjectName: subj.subjectName,
            questionCount: questionCountMap.get(subj.subjectId) || 0,
          }))
          .sort((a, b) => a.subjectCode.localeCompare(b.subjectCode))
      : [];

    return res.json({
      summary: {
        allocationCount: allocations.length,
        defaulterCount: allDefaulters.length,
        todayClassesCount: todaySchedule.length,
        upcomingTestsCount: validUpcomingTests.length,
        unreadNotificationsCount: unreadCount,
      },
      allocations,
      todaySchedule,
      defaulters,
      upcomingTests,
      unreadNotifications: {
        count: unreadCount,
        items: unreadItems,
      },
      subjectHealth,
      attendanceTrend,
      pendingQueue: {
        unmarkedSlotsToday,
        pendingIcaAllocations,
        draftTests,
      },
      recentEditableSessions,
      quizAndBankHealth: {
        activeQuizzes,
        questionBankBySubject,
      },
    });
  } catch (err) {
    return handleError(res, err, "Failed to load faculty dashboard");
  }
});

// POST /api/faculty/notify-defaulters
router.post("/notify-defaulters", requirePermission("attendance:notify", "faculty"), async (req, res) => {
  try {
    if (!isValidObjectId(req.user.userId)) {
      return res.status(400).json({ message: "Invalid user id" });
    }
    const { subjectId } = req.body || {};
    if (subjectId !== undefined && subjectId !== null && subjectId !== "" && !isValidObjectId(subjectId)) {
      return res.status(400).json({ message: "Invalid subjectId" });
    }

    const teacherObjectId = new mongoose.Types.ObjectId(req.user.userId);
    const defaulters = await fetchTeacherDefaulters(teacherObjectId, {
      subjectId: subjectId || null,
    });

    if (defaulters.length === 0) {
      return res.json({ sentCount: 0 });
    }

    const docs = defaulters.map((d) => ({
      recipientId: d.studentId,
      senderId: teacherObjectId,
      type: "TEST_SCHEDULED",
      title: `Attendance Warning: ${d.subjectCode} (${d.percentage}%)`,
      message: `Your attendance in ${d.subjectName} (${d.subjectCode}) is ${d.percentage}% (${d.presentHours}/${d.totalHours} hrs), which is below the 75% requirement.`,
      isRead: false,
    }));

    await Notification.insertMany(docs);

    const recipientIds = Array.from(
      new Set(defaulters.map((d) => d.studentId.toString()))
    );
    emitToUsers(recipientIds, "notification_update", {
      type: "DEFAULTER_WARNING",
      subjectId: subjectId || null,
    });

    return res.json({ sentCount: docs.length });
  } catch (err) {
    return handleError(res, err, "Failed to notify defaulters");
  }
});

// GET /api/faculty/allocations
router.get(
  "/allocations",
  requireAnyPermission(
    [
      "attendance:read",
      "attendance:mark",
      "attendance:update",
      "ica:read",
      "ica:write",
      "tests:read",
      "tests:create",
      "questions:read",
      "questions:write",
    ],
    "faculty"
  ),
  async (req, res) => {
  try {
    const activeAllocations = await getActiveTeacherAllocations(req.user.userId);

    const programmeMap = new Map();
    for (const { alloc, offering } of activeAllocations) {
      const progId = alloc.programmeId._id.toString();
      if (!programmeMap.has(progId)) {
        programmeMap.set(progId, {
          programme: alloc.programmeId,
          allocations: [],
        });
      }

      programmeMap.get(progId).allocations.push({
        _id: alloc._id,
        subject: alloc.subjectId,
        academicYear: alloc.academicYear,
        semester: alloc.semester,
        division: alloc.division,
        batch: alloc.batch,
        type: alloc.type,
        semesterStartDate: offering.semesterStartDate || null,
        semesterEndDate: offering.semesterEndDate || null,
      });
    }

    return res.json({ programmes: Array.from(programmeMap.values()) });
  } catch (err) {
    return handleError(res, err, "Failed to load allocations");
  }
});

// GET /api/faculty/roster?allocationId=...
router.get(
  "/roster",
  requireAnyPermission(
    [
      "attendance:read",
      "attendance:mark",
      "attendance:update",
      "ica:read",
      "ica:write",
      "tests:read",
      "tests:create",
    ],
    "faculty"
  ),
  async (req, res) => {
  try {
    const { allocationId } = req.query;
    if (!allocationId) {
      return res.status(400).json({ message: "allocationId is required" });
    }

    const { allocation, errorStatus, errorMessage } = await findActiveOwnedAllocation(
      allocationId,
      req.user.userId
    );
    if (errorStatus) {
      return res.status(errorStatus).json({ message: errorMessage });
    }

    const enrollments = await StudentEnrollment.find(buildRosterFilter(allocation))
      .populate({ path: "studentId", match: { isDeleted: { $ne: true } }, select: "sapId name" })
      .lean();

    const students = enrollments
      .filter((e) => e.studentId)
      .map((e) => ({
        studentId: e.studentId._id,
        sapId: e.studentId.sapId,
        name: e.studentId.name,
        batch: e.batch,
        enrollmentType: e.enrollmentType,
      }))
      .sort((a, b) => a.sapId.localeCompare(b.sapId));

    return res.json({ students });
  } catch (err) {
    return handleError(res, err, "Failed to load class roster");
  }
});

// GET /api/faculty/attendance?allocationId=...
router.get("/attendance", requirePermission("attendance:read", "faculty"), async (req, res) => {
  try {
    const { allocationId } = req.query;
    if (!allocationId) {
      return res.status(400).json({ message: "allocationId is required" });
    }

    const { allocation, errorStatus, errorMessage } = await findActiveOwnedAllocation(
      allocationId,
      req.user.userId
    );
    if (errorStatus) {
      return res.status(errorStatus).json({ message: errorMessage });
    }

    const sessions = await AttendanceSession.find({
      subjectId: allocation.subjectId._id,
      programmeId: allocation.programmeId._id,
      academicYear: allocation.academicYear,
      semester: allocation.semester,
      division: allocation.division,
      batch: allocation.batch,
      type: allocation.type,
      isDeleted: { $ne: true },
    })
      .populate("records.studentId", "sapId name")
      .populate("markedBy", "name")
      .sort({ startTime: -1 })
      .lean();

    return res.json({ sessions });
  } catch (err) {
    return handleError(res, err, "Failed to load attendance sessions");
  }
});

// POST /api/faculty/attendance
router.post("/attendance", requirePermission("attendance:mark", "faculty"), async (req, res) => {
  try {
    const { allocationId, startTime, endTime, isExtra, records } = req.body || {};

    if (!allocationId || !startTime || !endTime || !Array.isArray(records) || records.length === 0) {
      return res.status(400).json({
        message: "allocationId, startTime, endTime, and non-empty records are required",
      });
    }

    const { allocation, offering, errorStatus, errorMessage } = await findActiveOwnedAllocation(
      allocationId,
      req.user.userId,
      { requireActiveOffering: true }
    );
    if (errorStatus) {
      return res.status(errorStatus).json({ message: errorMessage });
    }

    const start = new Date(startTime);
    const end = new Date(endTime);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
      return res.status(400).json({ message: "endTime must be after startTime" });
    }

    const ATTENDANCE_GRACE_MS = 2 * 24 * 60 * 60 * 1000;
    const semStart = new Date(offering.semesterStartDate);
    const semEnd = new Date(offering.semesterEndDate);
    const semEndWithGrace = new Date(semEnd.getTime() + ATTENDANCE_GRACE_MS);

    const fmt = (d) =>
      new Date(d).toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      });

    if (Date.now() > semEndWithGrace.getTime()) {
      return res.status(400).json({
        message: `Attendance marking window closed on ${fmt(
          semEndWithGrace
        )} (2-day grace after semester end)`,
      });
    }

    if (start < semStart || end > semEnd) {
      return res.status(400).json({
        message: `Lecture date/time must be within the semester window (${fmt(
          semStart
        )} – ${fmt(semEnd)})`,
      });
    }

    const hours = Number(((end - start) / (1000 * 60 * 60)).toFixed(2));

    // Check roster enrollment integrity (exclude soft-deleted students)
    const enrolled = await StudentEnrollment.find(buildRosterFilter(allocation))
      .populate({ path: "studentId", match: { isDeleted: { $ne: true } }, select: "_id" })
      .lean();
    const enrolledIds = new Set(
      enrolled.filter((e) => e.studentId).map((e) => e.studentId._id.toString())
    );

    const seenIds = new Set();
    const normalizedRecords = [];
    for (const rec of records) {
      if (!rec || typeof rec !== "object") {
        return res.status(400).json({ message: "Each attendance record must be an object" });
      }
      if (!isValidObjectId(rec.studentId)) {
        return res.status(400).json({ message: "Invalid studentId in attendance records" });
      }
      const sid = String(rec.studentId);
      if (seenIds.has(sid)) {
        return res.status(400).json({ message: "Duplicate studentId in attendance records" });
      }
      seenIds.add(sid);
      if (!enrolledIds.has(sid)) {
        return res.status(400).json({
          message: "One or more students are not actively enrolled in this class/batch",
        });
      }
      if (typeof rec.isPresent !== "boolean") {
        return res.status(400).json({ message: "Each record must include boolean isPresent" });
      }
      normalizedRecords.push({
        studentId: new mongoose.Types.ObjectId(sid),
        isPresent: rec.isPresent,
      });
    }

    // Check overlapping lecture clash for this teacher (markedBy or teacherId)
    const teacherClash = await AttendanceSession.exists({
      isDeleted: { $ne: true },
      $or: [{ markedBy: req.user.userId }, { teacherId: req.user.userId }],
      startTime: { $lt: end },
      endTime: { $gt: start },
    });
    if (teacherClash) {
      return res.status(409).json({
        message: "You already have a lecture marked during this time range",
      });
    }

    const session = await AttendanceSession.create({
      subjectId: allocation.subjectId._id,
      teacherId: allocation.teacherId,
      markedBy: req.user.userId,
      programmeId: allocation.programmeId._id,
      academicYear: allocation.academicYear,
      semester: allocation.semester,
      division: allocation.division,
      batch: allocation.batch,
      type: allocation.type,
      hours,
      isExtra: Boolean(isExtra),
      startTime: start,
      endTime: end,
      records: normalizedRecords,
    });

    logger.audit("faculty.attendance.mark", req, {
      sessionId: String(session._id),
      allocationId: String(allocationId),
      studentCount: normalizedRecords.length,
    });
    return res.status(201).json({ session });
  } catch (err) {
    if (err?.code === 11000) {
      return res.status(409).json({
        message: "Attendance for this exact lecture start time already exists",
      });
    }
    return handleError(res, err, "Failed to save attendance");
  }
});

// PATCH /api/faculty/attendance/:sessionId/student
router.patch("/attendance/:sessionId/student", requirePermission("attendance:update", "faculty"), async (req, res) => {
  try {
    const { sessionId } = req.params;
    const { studentId, isPresent } = req.body || {};

    if (!isValidObjectId(sessionId)) {
      return res.status(400).json({ message: "Invalid sessionId" });
    }
    if (!isValidObjectId(studentId) || typeof isPresent !== "boolean") {
      return res.status(400).json({ message: "Valid studentId and boolean isPresent are required" });
    }

    const existing = await AttendanceSession.findOne({
      _id: sessionId,
      isDeleted: { $ne: true },
    })
      .populate(PROG_HIERARCHY_POPULATE)
      .populate({ path: "subjectId", match: { isDeleted: { $ne: true } }, select: "_id" });

    if (!existing || !existing.subjectId || !isHierarchyActive(existing.programmeId)) {
      return res.status(404).json({ message: "Attendance session not found" });
    }

    if (
      existing.teacherId.toString() !== req.user.userId &&
      existing.markedBy.toString() !== req.user.userId
    ) {
      return res.status(403).json({ message: "Not authorized to edit this session" });
    }

    const hasStudent = existing.records.some(
      (r) => r.studentId && r.studentId.toString() === String(studentId)
    );
    if (!hasStudent) {
      return res.status(404).json({ message: "Student not found in this attendance session" });
    }

    const updated = await AttendanceSession.findOneAndUpdate(
      { _id: sessionId },
      { $set: { "records.$[r].isPresent": isPresent } },
      {
        arrayFilters: [{ "r.studentId": new mongoose.Types.ObjectId(String(studentId)) }],
        new: true,
      }
    )
      .populate("records.studentId", "sapId name")
      .populate("markedBy", "name");

    logger.audit("faculty.attendance.update_student", req, {
      sessionId,
      studentId: String(studentId),
      isPresent,
    });
    return res.json({ session: updated });
  } catch (err) {
    return handleError(res, err, "Failed to update student attendance");
  }
});

// GET /api/faculty/defaulters
router.get("/defaulters", requirePermission("attendance:read", "faculty"), async (req, res) => {
  try {
    if (!isValidObjectId(req.user.userId)) {
      return res.status(400).json({ message: "Invalid user id" });
    }
    const teacherObjectId = new mongoose.Types.ObjectId(req.user.userId);
    const defaulters = await fetchTeacherDefaulters(teacherObjectId);

    return res.json({ defaulters });
  } catch (err) {
    return handleError(res, err, "Failed to load defaulters report");
  }
});

// GET /api/faculty/ica?allocationId=...&examType=...
router.get("/ica", requirePermission("ica:read", "faculty"), async (req, res) => {
  try {
    const { allocationId, examType } = req.query;
    if (!allocationId || !examType) {
      return res.status(400).json({ message: "allocationId and examType are required" });
    }
    if (typeof examType !== "string" || !ICA_EXAM_TYPES.has(examType)) {
      return res.status(400).json({ message: "Invalid examType" });
    }

    const { allocation, errorStatus, errorMessage } = await findActiveOwnedAllocation(
      allocationId,
      req.user.userId
    );
    if (errorStatus) {
      return res.status(errorStatus).json({ message: errorMessage });
    }

    const enrollments = await StudentEnrollment.find(buildRosterFilter(allocation))
      .populate({ path: "studentId", match: { isDeleted: { $ne: true } }, select: "sapId name" })
      .lean();

    const activeEnrollments = enrollments.filter((e) => e.studentId);
    const enrolledIds = activeEnrollments.map((e) => e.studentId._id);

    const existing =
      enrolledIds.length > 0
        ? await Ica.find({
            studentId: { $in: enrolledIds },
            subjectId: allocation.subjectId._id,
            programmeId: allocation.programmeId._id,
            academicYear: allocation.academicYear,
            semester: allocation.semester,
            examType,
            isDeleted: { $ne: true },
          }).lean()
        : [];

    const byStudent = new Map(existing.map((e) => [e.studentId.toString(), e]));
    const maxMarks = existing[0]?.maxMarks || 20;

    const students = activeEnrollments
      .map((e) => {
        const sid = e.studentId._id.toString();
        const rec = byStudent.get(sid);
        return {
          studentId: sid,
          sapId: e.studentId.sapId,
          name: e.studentId.name,
          status: rec?.status || "PRESENT",
          marksAwarded: rec?.marksAwarded ?? "",
        };
      })
      .sort((a, b) => a.sapId.localeCompare(b.sapId));

    return res.json({ maxMarks, students });
  } catch (err) {
    return handleError(res, err, "Failed to load ICA sheet");
  }
});

// POST /api/faculty/ica/bulk
router.post("/ica/bulk", requirePermission("ica:write", "faculty"), async (req, res) => {
  try {
    const { allocationId, examType, maxMarks, records } = req.body || {};
    if (!allocationId || !examType || !Array.isArray(records) || records.length === 0) {
      return res
        .status(400)
        .json({ message: "allocationId, examType, and non-empty records are required" });
    }
    if (typeof examType !== "string" || !ICA_EXAM_TYPES.has(examType)) {
      return res.status(400).json({ message: "Invalid examType" });
    }
    if (
      maxMarks === "" ||
      maxMarks === null ||
      maxMarks === undefined ||
      typeof maxMarks === "boolean" ||
      String(maxMarks).trim() === ""
    ) {
      return res.status(400).json({ message: "maxMarks must be at least 1" });
    }
    const maxNum = Number(String(maxMarks).trim());
    if (!Number.isFinite(maxNum) || maxNum < 1) {
      return res.status(400).json({ message: "maxMarks must be at least 1" });
    }

    const { allocation, errorStatus, errorMessage } = await findActiveOwnedAllocation(
      allocationId,
      req.user.userId,
      { requireActiveOffering: true }
    );
    if (errorStatus) {
      return res.status(errorStatus).json({ message: errorMessage });
    }

    const enrollments = await StudentEnrollment.find(buildRosterFilter(allocation))
      .populate({ path: "studentId", match: { isDeleted: { $ne: true } }, select: "_id" })
      .lean();
    const enrolledIds = new Set(
      enrollments.filter((e) => e.studentId).map((e) => e.studentId._id.toString())
    );

    const teacherObjId = new mongoose.Types.ObjectId(req.user.userId);
    const seenIds = new Set();
    const ops = [];

    for (const r of records) {
      if (!r || typeof r !== "object") {
        return res.status(400).json({ message: "Each ICA record must be an object" });
      }
      if (!isValidObjectId(r.studentId)) {
        return res.status(400).json({ message: "Invalid studentId in ICA records" });
      }
      const sid = String(r.studentId);
      if (seenIds.has(sid)) {
        return res.status(400).json({ message: `Duplicate studentId ${sid} in ICA records` });
      }
      seenIds.add(sid);

      if (!enrolledIds.has(sid)) {
        return res.status(403).json({
          message: "One or more students are not actively enrolled in this class/batch",
        });
      }

      if (r.status !== "PRESENT" && r.status !== "ABSENT") {
        return res.status(400).json({
          message: `Invalid status for student ${sid}; expected PRESENT or ABSENT`,
        });
      }

      const status = r.status;
      let marksAwarded = null;
      if (status === "PRESENT") {
        if (
          r.marksAwarded === "" ||
          r.marksAwarded === null ||
          r.marksAwarded === undefined ||
          typeof r.marksAwarded === "boolean" ||
          String(r.marksAwarded).trim() === ""
        ) {
          return res.status(400).json({
            message: "Marks are required for all PRESENT students (or mark them ABSENT)",
          });
        }
        const m = Number(String(r.marksAwarded).trim());
        if (!Number.isFinite(m) || m < 0 || m > maxNum || !Number.isInteger(m * 2)) {
          return res.status(400).json({
            message: `Invalid marks for student ${sid} (0..${maxNum} in 0.5 increments)`,
          });
        }
        marksAwarded = m;
      }

      ops.push({
        updateOne: {
          filter: {
            studentId: new mongoose.Types.ObjectId(sid),
            subjectId: allocation.subjectId._id,
            examType,
            academicYear: allocation.academicYear,
          },
          update: {
            $set: {
              programmeId: allocation.programmeId._id,
              semester: allocation.semester,
              teacherId: teacherObjId,
              maxMarks: maxNum,
              marksAwarded,
              status,
              lastModifiedBy: teacherObjId,
              isDeleted: false,
              deletedAt: null,
            },
          },
          upsert: true,
        },
      });
    }

    await Ica.bulkWrite(ops);
    logger.audit("faculty.ica.bulk_save", req, { count: ops.length });
    emitToUsers([req.user.userId, ...Array.from(enrolledIds)], "ica_update", {
      programmeId: allocation.programmeId._id.toString(),
      subjectId: allocation.subjectId._id.toString(),
      examType,
    });
    return res.json({ message: "ICA marks saved", count: ops.length });
  } catch (err) {
    return handleError(res, err, "Failed to save ICA marks");
  }
});

async function notifyTargetCohort({ test, subjectDoc, teacherUser, type }) {
  const recipientIds = await getCohortStudentIds(test);
  const teacherIdStr = test.teacherId ? test.teacherId.toString() : null;
  const calendarTargets = teacherIdStr ? [...recipientIds, teacherIdStr] : recipientIds;

  if (recipientIds.length === 0) {
    emitToUsers(calendarTargets, "calendar_update", {
      type,
      testId: test._id.toString(),
    });
    return 0;
  }

  const dateStr = new Date(test.startTime).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const timeStr = `${new Date(test.startTime).toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
  })} – ${new Date(test.endTime).toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
  })}`;
  const subLabel = subjectDoc
    ? `${subjectDoc.subjectCode} (${subjectDoc.name})`
    : "Subject";
  const teacherName = teacherUser?.name || "Faculty";

  let title = `Test Scheduled: ${test.title}`;
  let message = `${teacherName} scheduled ${test.title} for ${subLabel} on ${dateStr} (${timeStr})${test.room ? ` in ${test.room}` : ""}.`;
  if (type === "TEST_RESCHEDULED") {
    title = `Test Rescheduled: ${test.title}`;
    message = `${teacherName} rescheduled ${test.title} for ${subLabel} to ${dateStr} (${timeStr})${test.room ? ` in ${test.room}` : ""}.`;
  } else if (type === "TEST_CANCELLED") {
    title = `Test Cancelled: ${test.title}`;
    message = `${teacherName} cancelled ${test.title} for ${subLabel} originally scheduled on ${dateStr}.`;
  } else if (type === "QUIZ_PUBLISHED") {
    title = `Quiz Live Now: ${test.title}`;
    message = `${teacherName} published ${test.title} for ${subLabel}. Open the Academic Calendar to start your attempt before ${new Date(test.endTime).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}.`;
  }

  await Notification.insertMany(
    recipientIds.map((rid) => ({
      recipientId: rid,
      senderId: test.teacherId,
      type,
      title,
      message,
      scheduledTestId: test._id,
    }))
  );

  emitToUsers(recipientIds, "notification_update", {
    type,
    testId: test._id.toString(),
  });
  emitToUsers(calendarTargets, "calendar_update", {
    type,
    testId: test._id.toString(),
  });

  User.find({ _id: { $in: recipientIds }, isDeleted: { $ne: true } })
    .select("email")
    .lean()
    .then((users) => {
      const emails = users.map((u) => u.email).filter(Boolean);
      return sendTestNotificationEmail(emails, { subject: title, text: message });
    })
    .catch(() => {});

  return recipientIds.length;
}

// Helper: verify faculty is allocated to subjectId
async function hasSubjectAllocation(teacherId, subjectId) {
  const alloc = await SubjectAllocation.findOne({
    teacherId,
    subjectId,
    isDeleted: { $ne: true },
  })
    .select("_id")
    .lean();
  return Boolean(alloc);
}

// GET /api/faculty/question-bank?subjectId=...
router.get("/question-bank", requirePermission("questions:read", "faculty"), async (req, res) => {
  try {
    const { subjectId } = req.query;
    if (!isValidObjectId(subjectId)) {
      return res.status(400).json({ message: "Valid subjectId is required" });
    }
    const allowed = await hasSubjectAllocation(req.user.userId, subjectId);
    if (!allowed) {
      return res.status(403).json({ message: "You are not allocated to this subject" });
    }

    const questions = await Question.find({
      subjectId,
      isDeleted: { $ne: true },
    })
      .populate("teacherId", "name sapId")
      .sort({ createdAt: -1 })
      .lean();

    return res.json({
      questions: questions.map((q) => ({
        id: q._id.toString(),
        subjectId: q.subjectId.toString(),
        questionText: q.questionText,
        options: q.options,
        correctOptionIndex: q.correctOptionIndex,
        marks: q.marks,
        topic: q.topic || "",
        uploadedBy: q.teacherId?.name || "Faculty",
        createdAt: q.createdAt,
      })),
    });
  } catch (err) {
    return handleError(res, err, "Failed to load question bank");
  }
});

// POST /api/faculty/question-bank
router.post("/question-bank", requirePermission("questions:write", "faculty"), async (req, res) => {
  try {
    const { subjectId, questionText, options, correctOptionIndex, marks, topic } = req.body || {};
    if (!isValidObjectId(subjectId)) {
      return res.status(400).json({ message: "Valid subjectId is required" });
    }
    const allowed = await hasSubjectAllocation(req.user.userId, subjectId);
    if (!allowed) {
      return res.status(403).json({ message: "You are not allocated to this subject" });
    }
    if (!questionText || !String(questionText).trim()) {
      return res.status(400).json({ message: "Question text is required" });
    }
    const cleanOptions = Array.isArray(options) ? options.map((o) => String(o || "").trim()) : [];
    if (cleanOptions.length !== 4 || cleanOptions.some((o) => !o)) {
      return res.status(400).json({ message: "Exactly 4 non-empty options are required" });
    }
    const idx = Number(correctOptionIndex);
    if (!Number.isInteger(idx) || idx < 0 || idx > 3) {
      return res.status(400).json({ message: "correctOptionIndex must be 0, 1, 2, or 3" });
    }

    const doc = await Question.create({
      subjectId,
      teacherId: req.user.userId,
      questionText: String(questionText).trim(),
      options: cleanOptions,
      correctOptionIndex: idx,
      marks: marks ? Number(marks) : 1,
      topic: topic ? String(topic).trim() : null,
    });

    logger.audit("faculty.question_bank.create", req, {
      questionId: doc._id.toString(),
      subjectId: String(subjectId),
    });
    return res.status(201).json({
      id: doc._id.toString(),
      message: "Question added to Question Bank",
    });
  } catch (err) {
    return handleError(res, err, "Failed to add question");
  }
});

// POST /api/faculty/question-bank/bulk
router.post("/question-bank/bulk", requirePermission("questions:write", "faculty"), async (req, res) => {
  try {
    const { subjectId, questions } = req.body || {};
    if (!isValidObjectId(subjectId)) {
      return res.status(400).json({ message: "Valid subjectId is required" });
    }
    const allowed = await hasSubjectAllocation(req.user.userId, subjectId);
    if (!allowed) {
      return res.status(403).json({ message: "You are not allocated to this subject" });
    }
    if (!Array.isArray(questions) || questions.length === 0) {
      return res.status(400).json({ message: "At least one question is required" });
    }

    const docs = [];
    for (let i = 0; i < questions.length; i += 1) {
      const q = questions[i] || {};
      const text = String(q.questionText || "").trim();
      const opts = Array.isArray(q.options) ? q.options.map((o) => String(o || "").trim()) : [];
      const idx = Number(q.correctOptionIndex);
      if (!text || opts.length !== 4 || opts.some((o) => !o) || !Number.isInteger(idx) || idx < 0 || idx > 3) {
        return res.status(400).json({
          message: `Invalid question at row ${i + 1}: requires questionText, 4 options, and correctOptionIndex (0-3)`,
        });
      }
      docs.push({
        subjectId,
        teacherId: req.user.userId,
        questionText: text,
        options: opts,
        correctOptionIndex: idx,
        marks: q.marks ? Number(q.marks) : 1,
        topic: q.topic ? String(q.topic).trim() : null,
      });
    }

    await Question.insertMany(docs);
    logger.audit("faculty.question_bank.bulk_upload", req, {
      subjectId: String(subjectId),
      insertedCount: docs.length,
    });
    return res.status(201).json({
      insertedCount: docs.length,
      message: `${docs.length} question(s) uploaded to Question Bank`,
    });
  } catch (err) {
    return handleError(res, err, "Failed to bulk upload questions");
  }
});

// DELETE /api/faculty/question-bank/:id
router.delete("/question-bank/:id", requirePermission("questions:write", "faculty"), async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: "Invalid question id" });
    }
    const q = await Question.findOne({ _id: req.params.id, isDeleted: { $ne: true } });
    if (!q) {
      return res.status(404).json({ message: "Question not found" });
    }
    const allowed = await hasSubjectAllocation(req.user.userId, q.subjectId);
    if (!allowed) {
      return res.status(403).json({ message: "You are not allocated to this subject" });
    }
    q.isDeleted = true;
    await q.save();
    logger.audit("faculty.question_bank.delete", req, { questionId: req.params.id });
    return res.json({ message: "Question removed from Question Bank" });
  } catch (err) {
    return handleError(res, err, "Failed to delete question");
  }
});

// GET /api/faculty/scheduled-tests
router.get("/scheduled-tests", requirePermission("tests:read", "faculty"), async (req, res) => {
  try {
    const docs = await ScheduledTest.find({
      teacherId: req.user.userId,
      isDeleted: { $ne: true },
    })
      .populate("subjectId", "subjectCode name")
      .populate("programmeId", "programmeCode name")
      .sort({ startTime: 1 })
      .lean();

    const tests = docs
      .filter((d) => d.subjectId && d.programmeId)
      .map((d) => ({
        id: d._id.toString(),
        programmeId: d.programmeId._id.toString(),
        programmeCode: d.programmeId.programmeCode,
        programmeName: d.programmeId.name,
        subjectId: d.subjectId._id.toString(),
        subjectCode: d.subjectId.subjectCode,
        subjectName: d.subjectId.name,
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
        publishedAt: d.publishedAt || null,
        durationMinutes: d.durationMinutes ?? null,
        questionCount: d.questionCount ?? null,
        attendanceSessionId: d.attendanceSessionId ? d.attendanceSessionId.toString() : null,
      }));

    return res.json({ tests });
  } catch (err) {
    return handleError(res, err, "Failed to load scheduled tests");
  }
});

// POST /api/faculty/scheduled-tests
router.post("/scheduled-tests", requirePermission("tests:create", "faculty"), async (req, res) => {
  try {
    const {
      programmeId,
      subjectId,
      academicYear,
      semester,
      division,
      batch,
      title,
      examType,
      startTime,
      endTime,
      room,
      maxMarks,
      instructions,
      isOnlineQuiz,
      questionCount,
      durationMinutes,
    } = req.body || {};

    if (!isValidObjectId(programmeId) || !isValidObjectId(subjectId)) {
      return res.status(400).json({ message: "Valid programmeId and subjectId are required" });
    }
    if (!title || !String(title).trim()) {
      return res.status(400).json({ message: "Test title is required" });
    }
    if (!division || !String(division).trim()) {
      return res.status(400).json({ message: "Division is required" });
    }

    const start = new Date(startTime);
    const end = new Date(endTime);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      return res.status(400).json({ message: "Valid startTime and endTime are required" });
    }
    if (start.getTime() < Date.now() - 15 * 60 * 1000) {
      return res.status(400).json({ message: "Cannot schedule a test in the past" });
    }
    if (end <= start) {
      return res.status(400).json({ message: "endTime must be after startTime" });
    }

    const normDiv = String(division).trim().toUpperCase();
    const normBatch =
      batch && String(batch).trim() && String(batch).trim().toUpperCase() !== "ALL"
        ? String(batch).trim().toUpperCase()
        : null;

    const allocFilter = {
      teacherId: req.user.userId,
      programmeId,
      subjectId,
      academicYear: String(academicYear || "").trim(),
      semester: Number(semester),
      division: normDiv,
      isDeleted: { $ne: true },
    };
    const alloc = await SubjectAllocation.findOne(allocFilter)
      .populate("subjectId", "subjectCode name isDeleted")
      .lean();
    if (!alloc || !alloc.subjectId || alloc.subjectId.isDeleted) {
      return res.status(403).json({
        message: "You are not allocated to teach this subject for the selected cohort",
      });
    }

    const batchMatch = normBatch
      ? { $in: [null, normBatch] }
      : { $in: [null, ...["1", "2", "3"].map((n) => `${normDiv}${n}`)] };

    const overlap = await ScheduledTest.findOne({
      programmeId,
      academicYear: alloc.academicYear,
      semester: alloc.semester,
      division: normDiv,
      batch: batchMatch,
      isDeleted: { $ne: true },
      startTime: { $lt: end },
      endTime: { $gt: start },
    }).lean();

    if (overlap) {
      return res.status(409).json({
        message: `Time slot overlaps with "${overlap.title}" already scheduled for Div ${normDiv}`,
      });
    }

    let drawnQuestions = [];
    let computedMaxMarks =
      maxMarks !== undefined && maxMarks !== "" && maxMarks !== null ? Number(maxMarks) : null;
    const onlineQuizFlag =
      examType === "Online" ? true : examType === "Offline" ? false : Boolean(isOnlineQuiz);
    const resolvedExamType = examType || (onlineQuizFlag ? "Online" : "Offline");

    if (onlineQuizFlag) {
      const qCount = Number(questionCount);
      if (!Number.isInteger(qCount) || qCount < 1) {
        return res.status(400).json({ message: "Valid questionCount (>= 1) is required for an online quiz" });
      }
      const bank = await Question.find({
        subjectId,
        isDeleted: { $ne: true },
      }).lean();

      if (bank.length < qCount) {
        return res.status(400).json({
          message: `Question Bank for this subject only has ${bank.length} question(s); cannot draw ${qCount}.`,
        });
      }

      // Fisher-Yates shuffle once at creation time so all students receive the same fixed Quiz Paper
      const pool = [...bank];
      for (let i = pool.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      drawnQuestions = pool.slice(0, qCount).map((q) => ({
        questionId: q._id,
        questionText: q.questionText,
        options: q.options,
        correctOptionIndex: q.correctOptionIndex,
        marks: q.marks || 1,
      }));
      if (computedMaxMarks === null) {
        computedMaxMarks = drawnQuestions.reduce((sum, q) => sum + (q.marks || 1), 0);
      }
    }

    const created = await ScheduledTest.create({
      programmeId,
      subjectId,
      teacherId: req.user.userId,
      academicYear: alloc.academicYear,
      semester: alloc.semester,
      division: normDiv,
      batch: normBatch,
      title: String(title).trim(),
      examType: resolvedExamType,
      startTime: start,
      endTime: end,
      room: room ? String(room).trim() : null,
      maxMarks: computedMaxMarks,
      instructions: instructions ? String(instructions).trim() : null,
      isOnlineQuiz: onlineQuizFlag,
      quizStatus: "scheduled",
      durationMinutes: durationMinutes ? Number(durationMinutes) : null,
      questionCount: onlineQuizFlag ? drawnQuestions.length : null,
      quizQuestions: drawnQuestions,
    });

    const teacherUser = await User.findById(req.user.userId).select("name").lean();
    const notifiedCount = await notifyTargetCohort({
      test: created,
      subjectDoc: alloc.subjectId,
      teacherUser,
      type: "TEST_SCHEDULED",
    });

    logger.audit("faculty.scheduled_test.create", req, {
      testId: created._id.toString(),
      isOnlineQuiz: Boolean(created.isOnlineQuiz),
      notifiedCount,
    });
    return res.status(201).json({
      id: created._id.toString(),
      notifiedCount,
      message: `Test scheduled and ${notifiedCount} student(s) notified`,
    });
  } catch (err) {
    return handleError(res, err, "Failed to schedule test");
  }
});

// PATCH /api/faculty/scheduled-tests/:id
router.patch("/scheduled-tests/:id", requirePermission("tests:create", "faculty"), async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: "Invalid scheduled test id" });
    }
    const existing = await ScheduledTest.findOne({
      _id: req.params.id,
      teacherId: req.user.userId,
      isDeleted: { $ne: true },
    }).populate("subjectId", "subjectCode name");
    if (!existing) {
      return res.status(404).json({ message: "Scheduled test not found" });
    }

    const { title, examType, startTime, endTime, room, maxMarks, instructions, durationMinutes } = req.body || {};
    const nextStart = startTime !== undefined ? new Date(startTime) : existing.startTime;
    const nextEnd = endTime !== undefined ? new Date(endTime) : existing.endTime;

    if (Number.isNaN(nextStart.getTime()) || Number.isNaN(nextEnd.getTime())) {
      return res.status(400).json({ message: "Valid startTime and endTime are required" });
    }
    if (nextStart.getTime() < Date.now() - 60 * 1000) {
      return res.status(400).json({ message: "Cannot reschedule a test to the past" });
    }
    if (nextEnd <= nextStart) {
      return res.status(400).json({ message: "endTime must be after startTime" });
    }

    const batchMatch = existing.batch
      ? { $in: [null, existing.batch] }
      : { $in: [null, ...["1", "2", "3"].map((n) => `${existing.division}${n}`)] };

    const overlap = await ScheduledTest.findOne({
      _id: { $ne: existing._id },
      programmeId: existing.programmeId,
      academicYear: existing.academicYear,
      semester: existing.semester,
      division: existing.division,
      batch: batchMatch,
      isDeleted: { $ne: true },
      startTime: { $lt: nextEnd },
      endTime: { $gt: nextStart },
    }).lean();

    if (overlap) {
      return res.status(409).json({
        message: `Time slot overlaps with "${overlap.title}" for Div ${existing.division}`,
      });
    }

    if (title !== undefined && String(title).trim()) existing.title = String(title).trim();
    if (examType !== undefined) existing.examType = examType;
    existing.startTime = nextStart;
    existing.endTime = nextEnd;
    existing.teacherEndNotifiedAt = null;
    if (room !== undefined) existing.room = room ? String(room).trim() : null;
    if (maxMarks !== undefined) {
      existing.maxMarks = maxMarks !== "" && maxMarks !== null ? Number(maxMarks) : null;
    }
    if (instructions !== undefined) {
      existing.instructions = instructions ? String(instructions).trim() : null;
    }
    if (durationMinutes !== undefined) {
      existing.durationMinutes = durationMinutes ? Number(durationMinutes) : null;
    }

    await existing.save();

    const teacherUser = await User.findById(req.user.userId).select("name").lean();
    const notifiedCount = await notifyTargetCohort({
      test: existing,
      subjectDoc: existing.subjectId,
      teacherUser,
      type: "TEST_RESCHEDULED",
    });

    logger.audit("faculty.scheduled_test.update", req, {
      testId: existing._id.toString(),
      notifiedCount,
    });
    return res.json({
      message: `Test updated and ${notifiedCount} student(s) notified`,
    });
  } catch (err) {
    return handleError(res, err, "Failed to update scheduled test");
  }
});

// DELETE /api/faculty/scheduled-tests/:id
router.delete("/scheduled-tests/:id", requirePermission("tests:create", "faculty"), async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: "Invalid scheduled test id" });
    }
    const existing = await ScheduledTest.findOne({
      _id: req.params.id,
      teacherId: req.user.userId,
      isDeleted: { $ne: true },
    }).populate("subjectId", "subjectCode name");
    if (!existing) {
      return res.status(404).json({ message: "Scheduled test not found" });
    }

    existing.isDeleted = true;
    existing.deletedAt = new Date();
    await existing.save();

    const teacherUser = await User.findById(req.user.userId).select("name").lean();
    const notifiedCount = await notifyTargetCohort({
      test: existing,
      subjectDoc: existing.subjectId,
      teacherUser,
      type: "TEST_CANCELLED",
    });

    logger.audit("faculty.scheduled_test.cancel", req, {
      testId: existing._id.toString(),
      notifiedCount,
    });
    return res.json({
      message: `Test cancelled and ${notifiedCount} student(s) notified`,
    });
  } catch (err) {
    return handleError(res, err, "Failed to cancel scheduled test");
  }
});

// POST /api/faculty/scheduled-tests/:id/publish
router.post("/scheduled-tests/:id/publish", requirePermission("tests:publish", "faculty"), async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: "Invalid scheduled test id" });
    }
    const test = await ScheduledTest.findOne({
      _id: req.params.id,
      teacherId: req.user.userId,
      isDeleted: { $ne: true },
    }).populate("subjectId", "subjectCode name");
    if (!test) {
      return res.status(404).json({ message: "Scheduled test not found" });
    }
    if (!test.isOnlineQuiz) {
      return res.status(400).json({ message: "Only online quizzes can be published" });
    }
    if (test.quizStatus === "published") {
      return res.json({ message: "Quiz is already published", publishedAt: test.publishedAt });
    }

    const now = new Date();
    if (now < new Date(test.startTime)) {
      return res.status(400).json({
        message: "Quiz cannot be published before its scheduled start time",
      });
    }
    if (now >= new Date(test.endTime)) {
      return res.status(400).json({
        message: "Quiz window has already ended",
      });
    }

    test.quizStatus = "published";
    test.publishedAt = now;
    await test.save();

    const teacherUser = await User.findById(req.user.userId).select("name").lean();
    const notifiedCount = await notifyTargetCohort({
      test,
      subjectDoc: test.subjectId,
      teacherUser,
      type: "QUIZ_PUBLISHED",
    });

    logger.audit("faculty.scheduled_test.publish", req, {
      testId: test._id.toString(),
      notifiedCount,
    });
    return res.json({
      message: `Quiz published and ${notifiedCount} student(s) notified`,
      publishedAt: test.publishedAt,
    });
  } catch (err) {
    return handleError(res, err, "Failed to publish quiz");
  }
});

// GET /api/faculty/scheduled-tests/:id/results
router.get("/scheduled-tests/:id/results", requirePermission("tests:read", "faculty"), async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: "Invalid scheduled test id" });
    }
    const test = await ScheduledTest.findOne({
      _id: req.params.id,
      teacherId: req.user.userId,
      isDeleted: { $ne: true },
    })
      .populate("subjectId", "subjectCode name")
      .lean();
    if (!test) {
      return res.status(404).json({ message: "Scheduled test not found" });
    }

    const [cohortStudentIds, attempts, { matchedSession, availableSessions }] = await Promise.all([
      getCohortStudentIds(test),
      QuizAttempt.find({ scheduledTestId: test._id }).lean(),
      findMatchingAttendanceSession(test),
    ]);

    const students = await User.find({
      _id: { $in: cohortStudentIds },
      isDeleted: { $ne: true },
    })
      .select("name sapId email")
      .sort({ sapId: 1 })
      .lean();

    const attemptByStudent = new Map(attempts.map((a) => [a.studentId.toString(), a]));
    const maxScore =
      test.quizQuestions && test.quizQuestions.length > 0
        ? test.quizQuestions.reduce((sum, q) => sum + (q.marks || 1), 0)
        : test.maxMarks || 0;

    const rows = students.map((st) => {
      const sid = st._id.toString();
      const attempt = attemptByStudent.get(sid) || null;
      const reconciled = reconcileStudentResult(sid, attempt, matchedSession);
      return {
        studentId: sid,
        sapId: st.sapId || "",
        name: st.name || "",
        attemptStatus: attempt ? attempt.status : "not_started",
        violationReason: attempt ? attempt.violationReason : null,
        submittedAt: attempt ? attempt.submittedAt : null,
        rawScore: attempt ? attempt.rawScore : null,
        maxScore,
        effectiveStatus: reconciled.effectiveStatus,
        effectiveScore: reconciled.effectiveScore,
      };
    });

    return res.json({
      reconciliationStatus: matchedSession ? "reconciled" : "pending_attendance",
      matchedSessionId: matchedSession ? matchedSession._id.toString() : null,
      availableSessions: availableSessions.map((s) => ({
        id: s._id.toString(),
        startTime: s.startTime,
        type: s.type,
        hours: s.hours,
        batch: s.batch,
        presentCount: (s.records || []).filter((r) => r.isPresent).length,
        totalCount: (s.records || []).length,
      })),
      maxScore,
      rows,
    });
  } catch (err) {
    return handleError(res, err, "Failed to load quiz results");
  }
});

// PATCH /api/faculty/scheduled-tests/:id/attendance-session
router.patch(
  "/scheduled-tests/:id/attendance-session",
  requireAnyPermission(["tests:create", "attendance:update"], "faculty"),
  async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: "Invalid scheduled test id" });
    }
    const { attendanceSessionId } = req.body || {};
    if (attendanceSessionId && !isValidObjectId(attendanceSessionId)) {
      return res.status(400).json({ message: "Invalid attendanceSessionId" });
    }
    const test = await ScheduledTest.findOne({
      _id: req.params.id,
      teacherId: req.user.userId,
      isDeleted: { $ne: true },
    });
    if (!test) {
      return res.status(404).json({ message: "Scheduled test not found" });
    }
    test.attendanceSessionId = attendanceSessionId || null;
    await test.save();
    if (test.isOnlineQuiz && attendanceSessionId) {
      const sessionDoc = await AttendanceSession.findById(attendanceSessionId).lean();
      if (sessionDoc) {
        await syncTestMarksToIca({ test, sessionDoc, teacherId: req.user.userId });
      }
    }
    return res.json({ message: "Attendance session linked and ICA marks synced" });
  } catch (err) {
    return handleError(res, err, "Failed to link attendance session");
  }
});

async function syncTestMarksToIca({ test, sessionDoc, teacherId }) {
  if (!test.isOnlineQuiz || !ICA_EXAM_TYPES.has(test.examType) || !sessionDoc) {
    return 0;
  }
  const [cohortIds, attempts] = await Promise.all([
    getCohortStudentIds(test),
    QuizAttempt.find({ scheduledTestId: test._id }).lean(),
  ]);
  if (cohortIds.length === 0) return 0;

  const attemptByStudent = new Map(attempts.map((a) => [a.studentId.toString(), a]));
  const maxScore =
    test.quizQuestions && test.quizQuestions.length > 0
      ? test.quizQuestions.reduce((sum, q) => sum + (q.marks || 1), 0)
      : test.maxMarks || 20;
  const teacherObjId = new mongoose.Types.ObjectId(teacherId);

  const ops = cohortIds.map((sid) => {
    const attempt = attemptByStudent.get(sid) || null;
    const reconciled = reconcileStudentResult(sid, attempt, sessionDoc);
    const isPresent = reconciled.effectiveStatus === "Present";
    const raw = attempt ? attempt.rawScore : 0;
    const rounded = Math.min(maxScore, Math.round(raw * 2) / 2);

    return {
      updateOne: {
        filter: {
          studentId: new mongoose.Types.ObjectId(sid),
          subjectId: test.subjectId,
          examType: test.examType,
          academicYear: test.academicYear,
        },
        update: {
          $set: {
            programmeId: test.programmeId,
            semester: test.semester,
            teacherId: teacherObjId,
            maxMarks: Math.max(1, maxScore),
            marksAwarded: isPresent ? rounded : null,
            status: isPresent ? "PRESENT" : "ABSENT",
            lastModifiedBy: teacherObjId,
            isDeleted: false,
            deletedAt: null,
          },
        },
        upsert: true,
      },
    };
  });

  await Ica.bulkWrite(ops);
  return ops.length;
}

// POST /api/faculty/scheduled-tests/:id/attendance
router.post("/scheduled-tests/:id/attendance", requirePermission("attendance:mark", "faculty"), async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: "Invalid scheduled test id" });
    }
    const test = await ScheduledTest.findOne({
      _id: req.params.id,
      teacherId: req.user.userId,
      isDeleted: { $ne: true },
    });
    if (!test) {
      return res.status(404).json({ message: "Scheduled test not found" });
    }

    const { presentStudentIds } = req.body || {};
    if (!Array.isArray(presentStudentIds)) {
      return res.status(400).json({ message: "presentStudentIds array is required" });
    }

    const cohortIds = await getCohortStudentIds(test);
    const presentSet = new Set(presentStudentIds.map(String));
    const records = cohortIds.map((sid) => ({
      studentId: sid,
      isPresent: presentSet.has(sid),
    }));

    const { matchedSession } = await findMatchingAttendanceSession(test);
    let sessionDoc = null;
    if (matchedSession) {
      sessionDoc = await AttendanceSession.findByIdAndUpdate(
        matchedSession._id,
        {
          $set: {
            records,
            markedBy: req.user.userId,
          },
        },
        { new: true }
      );
    } else {
      const sTime = new Date(test.startTime);
      const rawEnd = new Date(test.endTime);
      const rawHours = (rawEnd.getTime() - sTime.getTime()) / (1000 * 60 * 60);
      const hours = Math.max(0.5, Number(rawHours.toFixed(2)));
      const eTime = new Date(sTime.getTime() + hours * 60 * 60 * 1000);
      const sessionType = test.batch ? "Lab" : "Theory";

      sessionDoc = await AttendanceSession.create({
        subjectId: test.subjectId,
        teacherId: req.user.userId,
        markedBy: req.user.userId,
        programmeId: test.programmeId,
        academicYear: test.academicYear,
        semester: test.semester,
        division: test.division,
        batch: sessionType === "Lab" ? test.batch : null,
        type: sessionType,
        hours,
        isExtra: true,
        startTime: sTime,
        endTime: eTime,
        records,
      });
    }

    test.attendanceSessionId = sessionDoc._id;
    await test.save();

    const icaSynced = await syncTestMarksToIca({
      test,
      sessionDoc: sessionDoc.toObject ? sessionDoc.toObject() : sessionDoc,
      teacherId: req.user.userId,
    });

    logger.audit("faculty.scheduled_test.attendance_sync", req, {
      testId: test._id.toString(),
      attendanceSessionId: sessionDoc._id.toString(),
      presentCount: presentSet.size,
      totalCount: cohortIds.length,
      icaSynced,
    });
    return res.json({
      attendanceSessionId: sessionDoc._id.toString(),
      icaSynced,
      message: `Attendance saved (${presentSet.size}/${cohortIds.length} present), results reconciled${icaSynced ? `, and ${icaSynced} ICA mark(s) updated` : ""}.`,
    });
  } catch (err) {
    return handleError(res, err, "Failed to save quiz attendance");
  }
});

// GET /api/faculty/timetable
router.get("/timetable", requirePermission("timetable:read", "faculty"), async (req, res) => {
  try {
    const slots = await TimetableSlot.find({
      teacherId: req.user.userId,
      isDeleted: { $ne: true },
    })
      .populate("programmeId", "programmeCode name")
      .populate("subjectId", "subjectCode name")
      .sort({ dayOfWeek: 1, startTime: 1 })
      .lean();

    return res.json({
      slots: slots.map((s) => ({
        id: s._id.toString(),
        programmeId: s.programmeId?._id?.toString() || "",
        programmeCode: s.programmeId?.programmeCode || "",
        programmeName: s.programmeId?.name || "",
        academicYear: s.academicYear,
        semester: s.semester,
        division: s.division,
        batch: s.batch,
        type: s.type,
        subjectId: s.subjectId?._id?.toString() || "",
        subjectCode: s.subjectId?.subjectCode || "",
        subjectName: s.subjectId?.name || "",
        allocationId: s.allocationId ? s.allocationId.toString() : "",
        dayOfWeek: s.dayOfWeek,
        startTime: s.startTime,
        endTime: s.endTime,
        room: s.room || "",
      })),
    });
  } catch (err) {
    return handleError(res, err, "Failed to load timetable");
  }
});

// GET /api/faculty/notifications
router.get("/notifications", requirePermission("notifications:read", "faculty"), async (req, res) => {
  try {
    await notifyEndedQuizzes({ teacherId: req.user.userId });

    const [items, unreadCount] = await Promise.all([
      Notification.find({ recipientId: req.user.userId })
        .sort({ createdAt: -1 })
        .limit(30)
        .lean(),
      Notification.countDocuments({ recipientId: req.user.userId, isRead: false }),
    ]);

    return res.json({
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
    });
  } catch (err) {
    return handleError(res, err, "Failed to load notifications");
  }
});

// PATCH /api/faculty/notifications/read-all
router.patch("/notifications/read-all", requirePermission("notifications:update", "faculty"), async (req, res) => {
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

// PATCH /api/faculty/notifications/:id/read
router.patch("/notifications/:id/read", requirePermission("notifications:update", "faculty"), async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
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
