const { Institution, College, Programme } = require("../models");
const { logger } = require("../utils/logger");

async function resolveAdminScope(req, res, next) {
  try {
    if (!req.user || req.user.role !== "admin") {
      logger.warn("Admin access denied", {
        requestId: req.requestId,
        userId: req.user?.userId,
        role: req.user?.role,
        path: req.originalUrl,
      });
      return res.status(403).json({ message: "Admin access required" });
    }

    const adminType = req.user.adminType || "super_admin";
    if (adminType === "super_admin") {
      req.adminScope = { type: "super_admin", isSuper: true };
      return next();
    }

    if (adminType === "org_admin") {
      if (!req.user.organizationId) {
        return res.status(403).json({ message: "Organization scope not configured for this admin" });
      }
      const insts = await Institution.find({
        organizationId: req.user.organizationId,
        isDeleted: { $ne: true },
      })
        .select("_id")
        .lean();
      const institutionIds = insts.map((i) => i._id);
      const cols = await College.find({
        institutionId: { $in: institutionIds },
        isDeleted: { $ne: true },
      })
        .select("_id")
        .lean();
      const collegeIds = cols.map((c) => c._id);
      const progs = await Programme.find({
        collegeId: { $in: collegeIds },
        isDeleted: { $ne: true },
      })
        .select("_id")
        .lean();
      const programmeIds = progs.map((p) => p._id);

      req.adminScope = {
        type: "org_admin",
        isSuper: false,
        organizationId: req.user.organizationId,
        institutionIds: institutionIds.map(String),
        collegeIds: collegeIds.map(String),
        programmeIds: programmeIds.map(String),
      };
      return next();
    }

    if (adminType === "institute_admin") {
      if (!req.user.institutionId) {
        return res.status(403).json({ message: "Institute scope not configured for this admin" });
      }
      const inst = await Institution.findById(req.user.institutionId)
        .select("_id organizationId")
        .lean();
      const cols = await College.find({
        institutionId: req.user.institutionId,
        isDeleted: { $ne: true },
      })
        .select("_id")
        .lean();
      const collegeIds = cols.map((c) => c._id);
      const progs = await Programme.find({
        collegeId: { $in: collegeIds },
        isDeleted: { $ne: true },
      })
        .select("_id")
        .lean();
      const programmeIds = progs.map((p) => p._id);

      req.adminScope = {
        type: "institute_admin",
        isSuper: false,
        organizationId: inst?.organizationId ? String(inst.organizationId) : null,
        institutionId: req.user.institutionId,
        institutionIds: [req.user.institutionId],
        collegeIds: collegeIds.map(String),
        programmeIds: programmeIds.map(String),
      };
      return next();
    }

    if (adminType === "college_admin") {
      if (!req.user.collegeId) {
        return res.status(403).json({ message: "College scope not configured for this admin" });
      }
      const col = await College.findById(req.user.collegeId)
        .select("_id institutionId")
        .lean();
      const inst = col?.institutionId
        ? await Institution.findById(col.institutionId).select("_id organizationId").lean()
        : null;
      const progs = await Programme.find({
        collegeId: req.user.collegeId,
        isDeleted: { $ne: true },
      })
        .select("_id")
        .lean();
      const programmeIds = progs.map((p) => p._id);

      req.adminScope = {
        type: "college_admin",
        isSuper: false,
        organizationId: inst?.organizationId ? String(inst.organizationId) : null,
        institutionId: col?.institutionId ? String(col.institutionId) : null,
        institutionIds: col?.institutionId ? [String(col.institutionId)] : [],
        collegeId: req.user.collegeId,
        collegeIds: [req.user.collegeId],
        programmeIds: programmeIds.map(String),
      };
      return next();
    }

    logger.warn("Unknown adminType blocked", {
      requestId: req.requestId,
      userId: req.user?.userId,
      adminType,
    });
    return res.status(403).json({ message: "Unknown admin type" });
  } catch (err) {
    logger.error("Admin scope resolution error", {
      requestId: req.requestId,
      userId: req.user?.userId,
      error: err,
    });
    return res.status(500).json({ message: "Failed to resolve admin scope" });
  }
}

module.exports = { resolveAdminScope };
