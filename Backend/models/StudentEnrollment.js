const mongoose = require("mongoose");
const { academicYearField, semesterField } = require("./constants");

const studentEnrollmentSchema = new mongoose.Schema(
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
      default: null,
      trim: true,
      uppercase: true,
    },
    enrollmentType: {
      type: String,
      enum: ["REGULAR", "ELECTIVE", "BACKLOG"],
      required: true,
    },
    enrolledAt: {
      type: Date,
      default: Date.now,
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
    collection: "student_enrollments",
    timestamps: true,
  }
);

studentEnrollmentSchema.index(
  { studentId: 1, subjectId: 1, academicYear: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } }
);
studentEnrollmentSchema.index({
  subjectId: 1,
  academicYear: 1,
  division: 1,
  batch: 1,
});

module.exports = mongoose.model("StudentEnrollment", studentEnrollmentSchema);
