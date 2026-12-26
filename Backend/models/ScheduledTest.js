const mongoose = require("mongoose");
const { academicYearField, semesterField } = require("./constants");

const quizQuestionSnapshotSchema = new mongoose.Schema(
  {
    questionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Question",
      required: true,
    },
    questionText: {
      type: String,
      required: true,
    },
    options: {
      type: [String],
      required: true,
    },
    correctOptionIndex: {
      type: Number,
      required: true,
      min: 0,
      max: 3,
    },
    marks: {
      type: Number,
      default: 1,
    },
  },
  { _id: false }
);

const scheduledTestSchema = new mongoose.Schema(
  {
    programmeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Programme",
      required: true,
    },
    subjectId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Subject",
      required: true,
    },
    teacherId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    academicYear: academicYearField,
    semester: semesterField,
    division: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
    },
    batch: {
      type: String,
      trim: true,
      uppercase: true,
      default: null,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    examType: {
      type: String,
      enum: ["Online", "Offline", "Test1", "Test1_Retest", "Test2", "Assignment1", "Lab", "Quiz", "Other"],
      default: "Offline",
    },
    startTime: {
      type: Date,
      required: true,
    },
    endTime: {
      type: Date,
      required: true,
      validate: {
        validator: function (val) {
          return !this.startTime || val > this.startTime;
        },
        message: "endTime must be after startTime",
      },
    },
    room: {
      type: String,
      trim: true,
      maxlength: 80,
      default: null,
    },
    maxMarks: {
      type: Number,
      min: 1,
      max: 500,
      default: null,
    },
    instructions: {
      type: String,
      trim: true,
      maxlength: 500,
      default: null,
    },
    isOnlineQuiz: {
      type: Boolean,
      default: false,
    },
    quizStatus: {
      type: String,
      enum: ["scheduled", "published"],
      default: "scheduled",
    },
    publishedAt: {
      type: Date,
      default: null,
    },
    teacherEndNotifiedAt: {
      type: Date,
      default: null,
    },
    durationMinutes: {
      type: Number,
      min: 1,
      max: 180,
      default: null,
    },
    questionCount: {
      type: Number,
      min: 1,
      max: 200,
      default: null,
    },
    quizQuestions: {
      type: [quizQuestionSnapshotSchema],
      default: [],
    },
    attendanceSessionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AttendanceSession",
      default: null,
    },
    isDeleted: {
      type: Boolean,
      default: false,
      index: true,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
  },
  {
    collection: "scheduled_tests",
    timestamps: true,
  }
);

scheduledTestSchema.index({ programmeId: 1, division: 1, startTime: 1 });
scheduledTestSchema.index({ teacherId: 1, startTime: 1 });
scheduledTestSchema.index({ subjectId: 1, academicYear: 1, semester: 1 });
scheduledTestSchema.index({ isOnlineQuiz: 1, teacherEndNotifiedAt: 1, endTime: 1 });

module.exports = mongoose.model("ScheduledTest", scheduledTestSchema);
