const mongoose = require("mongoose");
const { academicYearField, semesterField } = require("./constants");

const studentAcademicRecordSchema = new mongoose.Schema(
  {
    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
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
      required: true,
      trim: true,
      uppercase: true,
    },
    status: {
      type: String,
      enum: ["ACTIVE", "PASSED_OUT", "DETAINED", "DROPPED"],
      default: "ACTIVE",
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
    collection: "student_academic_records",
    timestamps: true,
  }
);

studentAcademicRecordSchema.index(
  { studentId: 1, academicYear: 1, semester: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } }
);
studentAcademicRecordSchema.index(
  { studentId: 1 },
  { unique: true, partialFilterExpression: { status: "ACTIVE", isDeleted: false } }
);
studentAcademicRecordSchema.index({
  programmeId: 1,
  academicYear: 1,
  semester: 1,
  division: 1,
  batch: 1,
});

module.exports = mongoose.model("StudentAcademicRecord", studentAcademicRecordSchema);
