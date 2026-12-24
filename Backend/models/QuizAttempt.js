const mongoose = require("mongoose");

const answerSchema = new mongoose.Schema(
  {
    questionId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
    },
    selectedOptionIndex: {
      type: Number,
      min: 0,
      max: 3,
      default: null,
    },
  },
  { _id: false }
);

const quizAttemptSchema = new mongoose.Schema(
  {
    scheduledTestId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ScheduledTest",
      required: true,
    },
    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    answers: {
      type: [answerSchema],
      default: [],
    },
    status: {
      type: String,
      enum: ["in_progress", "submitted", "auto_submitted"],
      default: "in_progress",
    },
    violationReason: {
      type: String,
      enum: ["tab_switch", "window_blur", "fullscreen_exit", "time_expired", null],
      default: null,
    },
    startedAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    submittedAt: {
      type: Date,
      default: null,
    },
    rawScore: {
      type: Number,
      default: 0,
    },
    maxScore: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true }
);

quizAttemptSchema.index({ scheduledTestId: 1, studentId: 1 }, { unique: true });

module.exports = mongoose.model("QuizAttempt", quizAttemptSchema);
