const mongoose = require("mongoose");

const organizationSchema = new mongoose.Schema(
  {
    organizationCode: {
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
    collection: "organizations",
    timestamps: true,
  }
);

organizationSchema.index(
  { organizationCode: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } }
);

module.exports = mongoose.model("Organization", organizationSchema);
