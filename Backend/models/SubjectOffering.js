const mongoose = require("mongoose");
const { academicYearField, semesterField } = require("./constants");

const subjectOfferingSchema = new mongoose.Schema(
  {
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
    semesterStartDate: {
      type: Date,
      required: true,
    },
    semesterEndDate: {
      type: Date,
      required: true,
    },
    isActive: {
      type: Boolean,
      default: true,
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
    collection: "subject_offerings",
    timestamps: true,
  }
);

subjectOfferingSchema.pre("validate", function () {
  if (
    this.semesterStartDate &&
    this.semesterEndDate &&
    this.semesterEndDate <= this.semesterStartDate
  ) {
    this.invalidate(
      "semesterEndDate",
      "semesterEndDate must be after semesterStartDate"
    );
  }
});

subjectOfferingSchema.index(
  { subjectId: 1, programmeId: 1, academicYear: 1, semester: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } }
);
subjectOfferingSchema.index({
  programmeId: 1,
  academicYear: 1,
  semester: 1,
  isActive: 1,
});

module.exports = mongoose.model("SubjectOffering", subjectOfferingSchema);
