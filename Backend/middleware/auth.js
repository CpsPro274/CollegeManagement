const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const { User } = require("../models");
const { logger } = require("../utils/logger");
const { resolvePermissionsForUser } = require("../utils/rbacCache");

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || !String(JWT_SECRET).trim()) {
  throw new Error(
    "JWT_SECRET is missing in environment (.env). Refusing to start without a signing secret."
  );
}
if (process.env.NODE_ENV === "production" && JWT_SECRET.trim().length < 32) {
  throw new Error("JWT_SECRET must be at least 32 characters in production.");
}
if (JWT_SECRET.trim().length < 32) {
  logger.warn("JWT_SECRET is shorter than 32 characters; use a stronger secret.");
}

async function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization || "";
  if (!authHeader.startsWith("Bearer ")) {
    logger.warn("Auth rejected: missing bearer token", {
      requestId: req.requestId,
      path: req.originalUrl,
    });
    return res.status(401).json({ message: "Missing or invalid authorization token" });
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    logger.warn("Auth rejected: empty bearer token", {
      requestId: req.requestId,
      path: req.originalUrl,
    });
    return res.status(401).json({ message: "Missing or invalid authorization token" });
  }

  let payload;
  try {
    payload = jwt.verify(token, JWT_SECRET);
  } catch {
    logger.warn("Auth rejected: invalid or expired JWT", {
      requestId: req.requestId,
      path: req.originalUrl,
    });
    return res.status(401).json({ message: "Invalid or expired token" });
  }

  if (!payload || !payload.userId || !mongoose.Types.ObjectId.isValid(payload.userId)) {
    logger.warn("Auth rejected: malformed JWT payload", {
      requestId: req.requestId,
      path: req.originalUrl,
    });
    return res.status(401).json({ message: "Invalid or expired token" });
  }

  try {
    const user = await User.findById(payload.userId)
      .select("sapId role adminType roleId organizationId institutionId collegeId programmeId isActive isDeleted +tokenVersion")
      .lean();

    if (!user || !user.isActive || user.isDeleted) {
      logger.warn("Auth rejected: user not found or inactive", {
        requestId: req.requestId,
        userId: payload.userId,
        path: req.originalUrl,
      });
      return res.status(401).json({ message: "User not found or inactive" });
    }

    if (user.role !== "admin") {
      logger.warn("Auth rejected: non-admin user blocked", {
        requestId: req.requestId,
        userId: String(user._id),
        sapId: user.sapId,
        role: user.role,
        path: req.originalUrl,
      });
      return res.status(403).json({ message: "Access denied. Admin access required." });
    }

    const tokenVersion = payload.tokenVersion ?? 0;
    const currentVersion = user.tokenVersion ?? 0;
    if (tokenVersion !== currentVersion) {
      logger.warn("Auth rejected: token version mismatch", {
        requestId: req.requestId,
        userId: String(user._id),
        sapId: user.sapId,
        path: req.originalUrl,
      });
      return res.status(401).json({ message: "Session expired. Please log in again." });
    }

    const { roleId, portalPermissions } = await resolvePermissionsForUser(user);
    const adminPermissions = new Set(portalPermissions?.admin || []);

    req.user = {
      ...payload,
      userId: String(user._id),
      sapId: user.sapId,
      role: user.role,
      adminType: user.adminType || "super_admin",
      roleId,
      portalPermissions: { admin: adminPermissions },
      portals: adminPermissions.size > 0 ? ["admin"] : [],
      permissions: adminPermissions,
      organizationId: user.organizationId ? String(user.organizationId) : null,
      institutionId: user.institutionId ? String(user.institutionId) : null,
      collegeId: user.collegeId ? String(user.collegeId) : null,
      programmeId: user.programmeId ? String(user.programmeId) : null,
    };
    return next();
  } catch (err) {
    logger.error("Auth verification error", { requestId: req.requestId, error: err });
    return res.status(500).json({ message: "Authentication check failed" });
  }
}

module.exports = {
  requireAuth,
  JWT_SECRET,
};
