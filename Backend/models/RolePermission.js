const mongoose = require("mongoose");
const { PORTAL_KEYS } = require("./constants");

const rolePermissionSchema = new mongoose.Schema(
  {
    roleId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Role",
      required: true,
      index: true,
    },
    permissionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Permission",
      required: true,
      index: true,
    },
    portal: {
      type: String,
      enum: PORTAL_KEYS,
      required: true,
      index: true,
    },
    grantedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  {
    collection: "role_permissions",
    timestamps: true,
  }
);

rolePermissionSchema.index({ roleId: 1, permissionId: 1, portal: 1 }, { unique: true });

module.exports = mongoose.model("RolePermission", rolePermissionSchema);
