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
