const express = require("express");
const mongoose = require("mongoose");
const {
  SubjectOffering,
  SubjectAllocation,
  StudentEnrollment,
  AttendanceSession,
  Ica,
} = require("../models");
const { requireAuth } = require("../middleware/auth");

const router = express.Router();

const ICA_EXAM_TYPES = new Set(["Test1", "Test1_Retest", "Test2", "Assignment1", "Lab"]);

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

function requireFaculty(req, res, next) {
  if (!req.user || req.user.role !== "faculty") {
    return res.status(403).json({ message: "Faculty access required" });
  }
  return next();
}

router.use(requireAuth, requireFaculty);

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
  console.error(fallbackMsg, err);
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

// GET /api/faculty/allocations
router.get("/allocations", async (req, res) => {
  try {
    const allocations = await SubjectAllocation.find({
      teacherId: req.user.userId,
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

    const programmeMap = new Map();
    for (const alloc of allocations) {
      if (!alloc.programmeId || !alloc.subjectId || !isHierarchyActive(alloc.programmeId)) {
        continue;
      }

      const offKey = `${alloc.subjectId._id}:${alloc.programmeId._id}:${alloc.academicYear}:${alloc.semester}`;
      const offering = offeringMap.get(offKey);
      if (!offering || !offering.isActive) continue;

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
router.get("/roster", async (req, res) => {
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
router.get("/attendance", async (req, res) => {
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
router.post("/attendance", async (req, res) => {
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

    if (start < new Date(offering.semesterStartDate) || end > new Date(offering.semesterEndDate)) {
      const fmt = (d) =>
        new Date(d).toLocaleString("en-IN", {
          day: "2-digit",
          month: "short",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hour12: true,
        });
      return res.status(400).json({
        message: `Lecture date/time must be within the semester window (${fmt(
          offering.semesterStartDate
        )} – ${fmt(offering.semesterEndDate)})`,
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
router.patch("/attendance/:sessionId/student", async (req, res) => {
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

    return res.json({ session: updated });
  } catch (err) {
    return handleError(res, err, "Failed to update student attendance");
  }
});

// GET /api/faculty/defaulters
router.get("/defaulters", async (req, res) => {
  try {
    if (!isValidObjectId(req.user.userId)) {
      return res.status(400).json({ message: "Invalid user id" });
    }
    const teacherObjectId = new mongoose.Types.ObjectId(req.user.userId);

    const defaulters = await AttendanceSession.aggregate([
      { $match: { teacherId: teacherObjectId, isDeleted: { $ne: true } } },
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

    return res.json({ defaulters });
  } catch (err) {
    return handleError(res, err, "Failed to load defaulters report");
  }
});

// GET /api/faculty/ica?allocationId=...&examType=...
router.get("/ica", async (req, res) => {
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
router.post("/ica/bulk", async (req, res) => {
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
    return res.json({ message: "ICA marks saved", count: ops.length });
  } catch (err) {
    return handleError(res, err, "Failed to save ICA marks");
  }
});

module.exports = router;
