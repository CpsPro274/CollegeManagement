const mongoose = require("mongoose");
const { academicYearField, semesterField } = require("./constants");

const icaSchema = new mongoose.Schema(
  {
    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    subjectId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Subject",
      required: true,
    },
    programmeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Programme",
      required: true,
    },
    teacherId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    examType: {
      type: String,
      enum: ["Test1", "Test1_Retest", "Test2", "Assignment1", "Lab", "Quiz"],
      required: true,
    },
    academicYear: academicYearField,
    semester: semesterField,
    maxMarks: {
      type: Number,
      required: true,
      min: 1,
    },
    marksAwarded: {
      type: Number,
      default: null,
      min: 0,
      validate: {
        validator: function (val) {
          return val === null || val === undefined || Number.isInteger(val * 2);
        },
        message: "marksAwarded must be a whole or half mark (e.g. 15 or 15.5)",
      },
    },
    status: {
      type: String,
      enum: ["PRESENT", "ABSENT"],
      required: true,
    },
    lastModifiedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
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
    collection: "ica",
    timestamps: true,
  }
);

icaSchema.pre("validate", function () {
  if (this.status === "ABSENT") {
    this.marksAwarded = null;
    return;
  }

  if (this.marksAwarded === null || this.marksAwarded === undefined) {
    this.invalidate("marksAwarded", "marksAwarded is required when status is PRESENT");
    return;
  }

  if (this.marksAwarded > this.maxMarks) {
    this.invalidate("marksAwarded", "marksAwarded cannot exceed maxMarks");
  }
});

icaSchema.index(
  { studentId: 1, subjectId: 1, examType: 1, academicYear: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } }
);
icaSchema.index({ programmeId: 1, subjectId: 1, examType: 1, academicYear: 1 });

module.exports = mongoose.model("Ica", icaSchema);
