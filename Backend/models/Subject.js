const mongoose = require("mongoose");

const subjectSchema = new mongoose.Schema(
  {
    subjectCode: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
    },
    syllabusYear: {
      type: String,
      required: true,
      trim: true,
      match: [/^\d{4}$/, "syllabusYear must be a 4-digit year (e.g. 2023, 2026)"],
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    credits: {
      type: Number,
      required: true,
      min: 0,
    },
    isElective: {
      type: Boolean,
      default: false,
    },
    hasTheory: {
      type: Boolean,
      default: true,
    },
    hasLab: {
      type: Boolean,
      default: false,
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
    collection: "subjects",
    timestamps: true,
  }
);

subjectSchema.pre("validate", function () {
  if (!this.hasTheory && !this.hasLab) {
    this.invalidate("hasTheory", "Subject must have theory, lab, or both enabled");
  }
});

subjectSchema.index(
  { subjectCode: 1, syllabusYear: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } }
);

module.exports = mongoose.model("Subject", subjectSchema);
