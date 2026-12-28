const mongoose = require("mongoose");

const programmeSchema = new mongoose.Schema(
  {
    programmeCode: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    level: { type: String, trim: true, default: "Undergraduate" },
    deliveryMode: { type: String, trim: true, default: "On Campus" },
    credits: { type: Number, min: 1, default: 120 },
    hodId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    collegeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "College",
      required: true,
      index: true,
    },
    totalSemesters: { type: Number, min: 2, max: 10, default: 6 },
    activeSemesters: { type: [Number], default: [1, 3, 5] },
    currentAcademicYear: { type: String, trim: true, default: "2026-27" },
    semesterHistory: [
      {
        academicYear: { type: String, trim: true },
        semesters: { type: [Number], default: [] },
        action: { type: String, trim: true },
        changedAt: { type: Date, default: Date.now },
        changedBy: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User",
          default: null,
        },
      },
    ],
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
    collection: "programmes",
    timestamps: true,
  }
);

programmeSchema.index(
  { programmeCode: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } }
);

module.exports = mongoose.model("Programme", programmeSchema);
