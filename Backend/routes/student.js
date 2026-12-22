const express = require("express");
const mongoose = require("mongoose");
const {
  StudentAcademicRecord,
  SubjectOffering,
  StudentEnrollment,
  AttendanceSession,
  Ica,
} = require("../models");
const { requireAuth } = require("../middleware/auth");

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

function requireStudent(req, res, next) {
  if (!req.user || req.user.role !== "student") {
    return res.status(403).json({ message: "Student access required" });
  }
  return next();
}

router.use(requireAuth, requireStudent);

function handleError(res, err, fallbackMsg) {
  if (err?.name === "ValidationError" || err?.name === "CastError") {
    return res.status(400).json({ message: err.message });
  }
  console.error(fallbackMsg, err);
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

// GET /api/student/dashboard
router.get("/dashboard", async (req, res) => {
  try {
    const studentObjectId = new mongoose.Types.ObjectId(req.user.userId);
    const ctx = await resolveActiveStudentContext(studentObjectId);

    if (!ctx) {
      return res.json({
        programme: null,
        academicRecord: null,
        overallAttendance: { presentHours: 0, totalHours: 0, percentage: null },
        subjects: [],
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

    const attendanceRows =
      activeSubjectIds.length > 0
        ? await AttendanceSession.aggregate([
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
        : [];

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

    const subjects = activeEnrollments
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
      .sort((a, b) => a.subjectCode.localeCompare(b.subjectCode));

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
    });
  } catch (err) {
    return handleError(res, err, "Failed to load student dashboard");
  }
});

// GET /api/student/attendance-details?subjectId=...
router.get("/attendance-details", async (req, res) => {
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
router.get("/ica", async (req, res) => {
  try {
    const studentObjectId = new mongoose.Types.ObjectId(req.user.userId);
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
      .sort({ academicYear: -1, semester: -1, examType: 1 })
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

    const records = activeHierarchyDocs
      .filter((d) =>
        nonDeletedOfferingKeys.has(
          `${d.subjectId._id}:${d.programmeId._id}:${d.academicYear}:${d.semester}`
        )
      )
      .map((d) => ({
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

    return res.json({ records });
  } catch (err) {
    return handleError(res, err, "Failed to load ICA marks");
  }
});

module.exports = router;
