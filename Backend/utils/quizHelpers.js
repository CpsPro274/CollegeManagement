const {
  StudentAcademicRecord,
  StudentEnrollment,
  AttendanceSession,
  ScheduledTest,
  Notification,
  User,
} = require("../models");
const { sendTestNotificationEmail } = require("./mailer");
const { emitToUsers } = require("./sseBus");
const { logger } = require("./logger");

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

const QUIZ_END_LOOKBACK_MS = 24 * 60 * 60 * 1000;

/**
 * Finds online quizzes whose endTime has passed without notifying the teacher yet,
 * atomically marks them as notified, and creates a QUIZ_ENDED notification for each teacher.
 */
async function notifyEndedQuizzes({ teacherId = null } = {}) {
  const now = new Date();
  const lookbackStart = new Date(now.getTime() - QUIZ_END_LOOKBACK_MS);

  const filter = {
    isOnlineQuiz: true,
    isDeleted: { $ne: true },
    teacherEndNotifiedAt: null,
    endTime: { $lte: now, $gte: lookbackStart },
  };
  if (teacherId) {
    filter.teacherId = teacherId;
  }

  const candidates = await ScheduledTest.find(filter).select("_id").lean();
  if (candidates.length === 0) return 0;

  let notified = 0;
  for (const candidate of candidates) {
    const claimed = await ScheduledTest.findOneAndUpdate(
      { _id: candidate._id, teacherEndNotifiedAt: null, isDeleted: { $ne: true } },
      { $set: { teacherEndNotifiedAt: now } },
      { new: true }
    )
      .populate("subjectId", "subjectCode name")
      .lean();

    if (!claimed) continue;

    const subLabel = claimed.subjectId
      ? `${claimed.subjectId.subjectCode} (${claimed.subjectId.name})`
      : "Subject";
    const cohortLabel = claimed.batch
      ? `Div ${claimed.division}, Batch ${claimed.batch}`
      : `Div ${claimed.division}`;
    const title = `Quiz Ended: ${claimed.title}`;
    const message = `Your quiz "${claimed.title}" for ${subLabel} (${cohortLabel}) is now over. Open the Academic Calendar to review results and attendance.`;

    await Notification.create({
      recipientId: claimed.teacherId,
      senderId: null,
      type: "QUIZ_ENDED",
      title,
      message,
      scheduledTestId: claimed._id,
    });

    const teacherIdStr = claimed.teacherId.toString();
    emitToUsers([teacherIdStr], "notification_update", {
      type: "QUIZ_ENDED",
      testId: claimed._id.toString(),
    });
    emitToUsers([teacherIdStr], "calendar_update", {
      type: "QUIZ_ENDED",
      testId: claimed._id.toString(),
    });

    User.findOne({ _id: claimed.teacherId, isDeleted: { $ne: true } })
      .select("email")
      .lean()
      .then((teacher) => {
        if (teacher?.email) {
          return sendTestNotificationEmail([teacher.email], { subject: title, text: message });
        }
        return null;
      })
      .catch((err) => {
        logger.error("Failed to send quiz-ended email to teacher", {
          testId: claimed._id.toString(),
          teacherId: teacherIdStr,
          error: err,
        });
      });

    logger.info("Quiz-ended notification created", {
      testId: claimed._id.toString(),
      teacherId: teacherIdStr,
    });
    notified += 1;
  }

  return notified;
}

module.exports = {
  getCohortStudentIds,
  findMatchingAttendanceSession,
  reconcileStudentResult,
  notifyEndedQuizzes,
};
