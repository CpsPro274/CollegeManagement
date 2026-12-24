const {
  StudentAcademicRecord,
  StudentEnrollment,
  AttendanceSession,
} = require("../models");

/**
 * Returns active student ObjectId strings enrolled in the ScheduledTest's Target Cohort.
 */
async function getCohortStudentIds(test) {
  const recFilter = {
    programmeId: test.programmeId,
    academicYear: test.academicYear,
    semester: test.semester,
    division: test.division,
    status: "ACTIVE",
    isDeleted: { $ne: true },
  };
  if (test.batch) {
    recFilter.batch = test.batch;
  }

  const [records, enrollments] = await Promise.all([
    StudentAcademicRecord.find(recFilter).select("studentId").lean(),
    StudentEnrollment.find({
      programmeId: test.programmeId,
      subjectId: test.subjectId,
      academicYear: test.academicYear,
      semester: test.semester,
      division: test.division,
      isDeleted: { $ne: true },
    })
      .select("studentId batch")
      .lean(),
  ]);

  const activeCohortIds = new Set(records.map((r) => r.studentId.toString()));
  return Array.from(
    new Set(
      enrollments
        .filter((e) => {
          if (!activeCohortIds.has(e.studentId.toString())) return false;
          if (!test.batch) return true;
          return !e.batch || e.batch === test.batch;
        })
        .map((e) => e.studentId.toString())
    )
  );
}

/**
 * Finds the AttendanceSession used for Attendance Reconciliation for a ScheduledTest.
 */
async function findMatchingAttendanceSession(test) {
  const testDate = new Date(test.startTime);
  const startOfDay = new Date(testDate);
  startOfDay.setHours(0, 0, 0, 0);
  const endOfDay = new Date(testDate);
  endOfDay.setHours(23, 59, 59, 999);

  const cohortFilter = {
    programmeId: test.programmeId,
    subjectId: test.subjectId,
    academicYear: test.academicYear,
    semester: test.semester,
    division: test.division,
    isDeleted: { $ne: true },
    startTime: { $gte: startOfDay, $lte: endOfDay },
  };
  if (test.batch) {
    cohortFilter.$or = [{ batch: test.batch }, { batch: null }];
  }

  const availableSessions = await AttendanceSession.find(cohortFilter)
    .sort({ createdAt: -1 })
    .lean();

  let matchedSession = null;
  if (test.attendanceSessionId) {
    matchedSession = await AttendanceSession.findOne({
      _id: test.attendanceSessionId,
      isDeleted: { $ne: true },
    }).lean();
  }
  if (!matchedSession && availableSessions.length > 0) {
    matchedSession = availableSessions[0];
  }

  return { matchedSession, availableSessions };
}

/**
 * Applies Attendance Reconciliation for a single student against an AttendanceSession.
 */
function reconcileStudentResult(studentIdStr, attempt, attendanceSession) {
  if (!attendanceSession) {
    return {
      effectiveStatus: "Pending",
      effectiveScore: null,
    };
  }
  const rec = (attendanceSession.records || []).find(
    (r) => r.studentId.toString() === studentIdStr
  );
  const isPresent = Boolean(rec && rec.isPresent);
  if (!isPresent) {
    return {
      effectiveStatus: "AB",
      effectiveScore: 0,
    };
  }
  return {
    effectiveStatus: "Present",
    effectiveScore: attempt ? attempt.rawScore : 0,
  };
}

module.exports = {
  getCohortStudentIds,
  findMatchingAttendanceSession,
  reconcileStudentResult,
};
