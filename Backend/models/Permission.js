const mongoose = require("mongoose");

const permissionSchema = new mongoose.Schema(
  {
    resource: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    action: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    key: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    description: {
      type: String,
      trim: true,
      default: "",
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  {
    collection: "permissions",
    timestamps: true,
  }
);

permissionSchema.index({ resource: 1, action: 1 }, { unique: true });

permissionSchema.pre("validate", function () {
  if (this.resource && this.action) {
    this.key = `${this.resource.trim().toLowerCase()}:${this.action.trim().toLowerCase()}`;
  }
});

module.exports = mongoose.model("Permission", permissionSchema);
