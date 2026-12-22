const mongoose = require("mongoose");
const { academicYearField, semesterField } = require("./constants");

const subjectAllocationSchema = new mongoose.Schema(
  {
    teacherId: {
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
    type: {
      type: String,
      enum: ["Theory", "Lab"],
      required: true,
    },
    academicYear: academicYearField,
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
    collection: "subject_allocations",
    timestamps: true,
  }
);

subjectAllocationSchema.pre("validate", function () {
  if (this.type === "Theory") {
    if (this.batch === "" || this.batch === undefined) {
      this.batch = null;
    } else if (this.batch !== null) {
      this.invalidate("batch", "batch must be null for Theory allocations");
    }
  } else if (this.type === "Lab" && (!this.batch || !String(this.batch).trim())) {
    this.invalidate("batch", "batch is required for Lab allocations");
  }
});

subjectAllocationSchema.index(
  {
    subjectId: 1,
    programmeId: 1,
    semester: 1,
    division: 1,
    batch: 1,
    type: 1,
    academicYear: 1,
  },
  { unique: true, partialFilterExpression: { isDeleted: false } }
);
subjectAllocationSchema.index({ teacherId: 1, academicYear: 1 });

module.exports = mongoose.model("SubjectAllocation", subjectAllocationSchema);
