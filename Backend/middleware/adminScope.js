const { Institution, College, Programme } = require("../models");
const { hasPortalAccess } = require("./rbac");
const { logger } = require("../utils/logger");

async function buildOrgScope(organizationId) {
  const orgId = String(organizationId);
  const insts = await Institution.find({
    organizationId: orgId,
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

  return {
    type: "org_admin",
    isSuper: false,
    organizationId: orgId,
    institutionIds: institutionIds.map(String),
    collegeIds: collegeIds.map(String),
    programmeIds: programmeIds.map(String),
  };
}

async function buildInstituteScope(institutionId) {
  const instId = String(institutionId);
  const inst = await Institution.findById(instId)
    .select("_id organizationId")
    .lean();
  const cols = await College.find({
    institutionId: instId,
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

  return {
    type: "institute_admin",
    isSuper: false,
    organizationId: inst?.organizationId ? String(inst.organizationId) : null,
    institutionId: instId,
    institutionIds: [instId],
    collegeIds: collegeIds.map(String),
    programmeIds: programmeIds.map(String),
  };
}

async function buildCollegeScope(collegeId) {
  const colId = String(collegeId);
  const col = await College.findById(colId)
    .select("_id institutionId")
    .lean();
  const inst = col?.institutionId
    ? await Institution.findById(col.institutionId).select("_id organizationId").lean()
    : null;
  const progs = await Programme.find({
    collegeId: colId,
    isDeleted: { $ne: true },
  })
    .select("_id")
    .lean();
  const programmeIds = progs.map((p) => p._id);

  return {
    type: "college_admin",
    isSuper: false,
    organizationId: inst?.organizationId ? String(inst.organizationId) : null,
    institutionId: col?.institutionId ? String(col.institutionId) : null,
    institutionIds: col?.institutionId ? [String(col.institutionId)] : [],
    collegeId: colId,
    collegeIds: [colId],
    programmeIds: programmeIds.map(String),
  };
}

async function resolveAdminScope(req, res, next) {
  try {
    if (!req.user || !hasPortalAccess(req.user, "admin")) {
      logger.warn("Admin access denied", {
        requestId: req.requestId,
        userId: req.user?.userId,
        role: req.user?.role,
        path: req.originalUrl,
      });
      return res.status(403).json({ message: "Admin access required" });
    }

    if (req.user.role === "admin") {
      const adminType = req.user.adminType || "super_admin";
      if (adminType === "super_admin") {
        req.adminScope = { type: "super_admin", isSuper: true };
        return next();
      }

      if (adminType === "org_admin") {
        if (!req.user.organizationId) {
          return res.status(403).json({ message: "Organization scope not configured for this admin" });
        }
        req.adminScope = await buildOrgScope(req.user.organizationId);
        return next();
      }

      if (adminType === "institute_admin") {
        if (!req.user.institutionId) {
          return res.status(403).json({ message: "Institute scope not configured for this admin" });
        }
        req.adminScope = await buildInstituteScope(req.user.institutionId);
        return next();
      }

      if (adminType === "college_admin") {
        if (!req.user.collegeId) {
          return res.status(403).json({ message: "College scope not configured for this admin" });
        }
        req.adminScope = await buildCollegeScope(req.user.collegeId);
        return next();
      }

      logger.warn("Unknown adminType blocked", {
        requestId: req.requestId,
        userId: req.user?.userId,
        adminType,
      });
      return res.status(403).json({ message: "Unknown admin type" });
    }

    // Non-admin users granted Admin Portal access are never super_admin; scope via assigned org/institute/college.
    if (req.user.organizationId) {
      req.adminScope = await buildOrgScope(req.user.organizationId);
      return next();
    }
    if (req.user.institutionId) {
      req.adminScope = await buildInstituteScope(req.user.institutionId);
      return next();
    }
    if (req.user.collegeId) {
      req.adminScope = await buildCollegeScope(req.user.collegeId);
      return next();
    }
    if (req.user.programmeId) {
      const prog = await Programme.findOne({
        _id: req.user.programmeId,
        isDeleted: { $ne: true },
      })
        .select("_id collegeId")
        .lean();
      if (prog?.collegeId) {
        req.adminScope = await buildCollegeScope(prog.collegeId);
        return next();
      }
      req.adminScope = {
        type: "scoped_user",
        isSuper: false,
        organizationId: null,
        institutionIds: [],
        collegeIds: [],
        programmeIds: prog ? [String(prog._id)] : [],
      };
      return next();
    }

    req.adminScope = {
      type: "scoped_user",
      isSuper: false,
      organizationId: null,
      institutionIds: [],
      collegeIds: [],
      programmeIds: [],
    };
    return next();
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
