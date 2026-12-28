const mongoose = require("mongoose");

const userSchema = new mongoose.Schema(
  {
    sapId: {
      type: String,
      required: true,
      trim: true,
      match: [/^[A-Za-z0-9_-]{4,20}$/, "sapId must be 4-20 alphanumeric characters"],
    },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Please provide a valid email address"],
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    role: {
      type: String,
      enum: ["student", "faculty", "admin"],
      required: true,
    },
    adminType: {
      type: String,
      enum: ["super_admin", "org_admin", "institute_admin", "college_admin"],
      default: null,
    },
    roleId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Role",
      default: null,
      index: true,
    },
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Organization",
      default: null,
    },
    institutionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Institution",
      default: null,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    phone: {
      type: String,
      trim: true,
      default: null,
    },
    address: {
      type: String,
      trim: true,
      default: null,
    },
    programmeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Programme",
      default: null,
    },
    collegeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "College",
      default: null,
    },
    designation: {
      type: String,
      trim: true,
      default: null,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    lastLoginAt: {
      type: Date,
      default: null,
    },
    resetOtpHash: {
      type: String,
      select: false,
      default: null,
    },
    resetOtpExpiresAt: {
      type: Date,
      select: false,
      default: null,
    },
    resetOtpVerified: {
      type: Boolean,
      select: false,
      default: false,
    },
    resetOtpAttempts: {
      type: Number,
      select: false,
      default: 0,
    },
    resetTokenHash: {
      type: String,
      select: false,
      default: null,
    },
    resetTokenExpiresAt: {
      type: Date,
      select: false,
      default: null,
    },
    tokenVersion: {
      type: Number,
      select: false,
      default: 0,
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
    collection: "users",
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        delete ret.passwordHash;
        delete ret.resetOtpHash;
        delete ret.resetOtpExpiresAt;
        delete ret.resetOtpVerified;
        delete ret.resetOtpAttempts;
        delete ret.resetTokenHash;
        delete ret.resetTokenExpiresAt;
        delete ret.tokenVersion;
        return ret;
      },
    },
    toObject: {
      transform(_doc, ret) {
        delete ret.passwordHash;
        delete ret.resetOtpHash;
        delete ret.resetOtpExpiresAt;
        delete ret.resetOtpVerified;
        delete ret.resetOtpAttempts;
        delete ret.resetTokenHash;
        delete ret.resetTokenExpiresAt;
        delete ret.tokenVersion;
        return ret;
      },
    },
  }
);

userSchema.index(
  { sapId: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } }
);
userSchema.index(
  { email: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } }
);

userSchema.pre("validate", async function () {
  if (this.role !== "admin" && !this.programmeId) {
    this.invalidate("programmeId", "programmeId is required for students and faculty");
  }
  if (this.role === "faculty" && !this.designation) {
    this.invalidate("designation", "designation is required for faculty");
  }
  if (this.role !== "faculty") {
    this.designation = null;
  }

  if (
    this.programmeId &&
    (this.isNew || this.isModified("programmeId") || this.isModified("collegeId")) &&
    mongoose.connection.readyState === 1
  ) {
    const Programme = mongoose.models.Programme;
    if (Programme) {
      const prog = await Programme.findById(this.programmeId).select("collegeId").lean();
      if (prog && prog.collegeId) {
        if (!this.collegeId) {
          this.collegeId = prog.collegeId;
        } else if (String(this.collegeId) !== String(prog.collegeId)) {
          this.invalidate("collegeId", "collegeId must match the selected programme's college");
        }
      }
    }
  }
});

module.exports = mongoose.model("User", userSchema);
