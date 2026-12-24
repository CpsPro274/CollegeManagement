const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const { User } = require("../models");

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
  console.warn("[security] JWT_SECRET is shorter than 32 characters; use a stronger secret.");
}

async function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization || "";
  if (!authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ message: "Missing or invalid authorization token" });
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return res.status(401).json({ message: "Missing or invalid authorization token" });
  }

  let payload;
  try {
    payload = jwt.verify(token, JWT_SECRET);
  } catch {
    return res.status(401).json({ message: "Invalid or expired token" });
  }

  if (!payload || !payload.userId || !mongoose.Types.ObjectId.isValid(payload.userId)) {
    return res.status(401).json({ message: "Invalid or expired token" });
  }

  try {
    const user = await User.findById(payload.userId)
      .select("sapId role adminType organizationId institutionId collegeId programmeId isActive isDeleted +tokenVersion")
      .lean();

    if (!user || !user.isActive || user.isDeleted) {
      return res.status(401).json({ message: "User not found or inactive" });
    }

    const tokenVersion = payload.tokenVersion ?? 0;
    const currentVersion = user.tokenVersion ?? 0;
    if (tokenVersion !== currentVersion) {
      return res.status(401).json({ message: "Session expired. Please log in again." });
    }

    req.user = {
      ...payload,
      userId: String(user._id),
      sapId: user.sapId,
      role: user.role,
      adminType: user.adminType || (user.role === "admin" ? "super_admin" : null),
      organizationId: user.organizationId ? String(user.organizationId) : null,
      institutionId: user.institutionId ? String(user.institutionId) : null,
      collegeId: user.collegeId ? String(user.collegeId) : null,
      programmeId: user.programmeId ? String(user.programmeId) : null,
    };
    return next();
  } catch (err) {
    console.error("Auth verification error:", err);
    return res.status(500).json({ message: "Authentication check failed" });
  }
}

module.exports = {
  requireAuth,
  JWT_SECRET,
};
