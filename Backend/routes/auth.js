const crypto = require("crypto");
const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { User, StudentAcademicRecord } = require("../models");
const { PORTAL_KEYS } = require("../models/constants");
const { requireAuth, JWT_SECRET } = require("../middleware/auth");
const { resolvePermissionsForUser } = require("../utils/rbacCache");
const mailer = require("../utils/mailer");
const { logger } = require("../utils/logger");

const { sendOtpEmail } = mailer;

function isDevOtpAllowed() {
  if (typeof mailer.isDevOtpAllowed === "function") {
    return mailer.isDevOtpAllowed();
  }
  return process.env.NODE_ENV === "development" && process.env.ALLOW_DEV_OTP === "true";
}

function isMailerAvailable() {
  if (typeof mailer.isMailerAvailable === "function") {
    return mailer.isMailerAvailable();
  }
  const hasSmtp = Boolean(
    process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS
  );
  return hasSmtp || isDevOtpAllowed();
}

const router = express.Router();

const OTP_TTL_MS = 30 * 1000; // 30 seconds
const MAX_OTP_ATTEMPTS = 5;
const RESET_TOKEN_TTL_MS = 5 * 60 * 1000; // 5 minutes
const CAPTCHA_TTL_MS = 5 * 60 * 1000;
const MAX_CONSUMED_CAPTCHAS = 10000;

const consumedCaptchas = new Map(); // jti -> expiresAtMs

function pruneConsumedCaptchas(now) {
  if (consumedCaptchas.size === 0) return;
  for (const [jti, expMs] of consumedCaptchas) {
    if (expMs <= now) consumedCaptchas.delete(jti);
  }
  if (consumedCaptchas.size > MAX_CONSUMED_CAPTCHAS) {
    const excess = consumedCaptchas.size - MAX_CONSUMED_CAPTCHAS;
    let removed = 0;
    for (const jti of consumedCaptchas.keys()) {
      consumedCaptchas.delete(jti);
      removed += 1;
      if (removed >= excess) break;
    }
  }
}

function sha256(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex");
}

function safeHashEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const bufA = Buffer.from(a, "hex");
  const bufB = Buffer.from(b, "hex");
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function serializePortalPermissions(portalPermissions) {
  const out = {};
  for (const portal of PORTAL_KEYS) {
    const value = portalPermissions?.[portal];
    out[portal] = value instanceof Set ? Array.from(value) : Array.isArray(value) ? [...value] : [];
  }
  return out;
}

function formatUser(user, rbac) {
  const isLegacyIterable = rbac instanceof Set || Array.isArray(rbac);
  const portalPermissions = isLegacyIterable
    ? serializePortalPermissions(null)
    : serializePortalPermissions(rbac?.portalPermissions);
  const portals = isLegacyIterable
    ? []
    : Array.isArray(rbac?.portals)
      ? [...rbac.portals]
      : PORTAL_KEYS.filter((p) => portalPermissions[p].length > 0);
  const permissions = isLegacyIterable
    ? Array.from(rbac)
    : Array.from(rbac?.permissions || []);

  return {
    id: user._id,
    sapId: user.sapId,
    email: user.email,
    role: user.role,
    roleId: user.roleId ? String(user.roleId) : rbac?.roleId || null,
    organizationId: user.organizationId || null,
    institutionId: user.institutionId || null,
    collegeId: user.collegeId || null,
    name: user.name,
    phone: user.phone,
    address: user.address,
    programmeId: user.programmeId,
    designation: user.designation,
    lastLoginAt: user.lastLoginAt,
    portals,
    portalPermissions,
    permissions,
  };
}

// GET /api/auth/captcha
router.get("/captcha", (_req, res) => {
  const a = crypto.randomInt(1, 13);
  const b = crypto.randomInt(1, 13);
  const answer = String(a + b);
  const jti = crypto.randomBytes(16).toString("hex");

  const captchaToken = jwt.sign(
    { purpose: "captcha", jti, answerHash: sha256(answer) },
    JWT_SECRET,
    { expiresIn: "5m" }
  );

  return res.json({
    captchaToken,
    question: `${a} + ${b} = ?`,
  });
});

// POST /api/auth/login
router.post("/login", async (req, res) => {
  try {
    const { sapId, password, captchaToken, captchaAnswer } = req.body || {};

    if (
      typeof captchaToken !== "string" ||
      !captchaToken.trim() ||
      (typeof captchaAnswer !== "string" && typeof captchaAnswer !== "number") ||
      !String(captchaAnswer).trim()
    ) {
      return res.status(400).json({ message: "Please enter the captcha" });
    }

    const now = Date.now();
    pruneConsumedCaptchas(now);

    try {
      const captchaPayload = jwt.verify(captchaToken, JWT_SECRET);
      if (captchaPayload.purpose !== "captcha" || typeof captchaPayload.jti !== "string") {
        return res.status(400).json({ message: "Invalid captcha. Please try again." });
      }
      if (consumedCaptchas.has(captchaPayload.jti)) {
        logger.warn("Login blocked: captcha replay", { requestId: req.requestId, sapId });
        return res.status(400).json({ message: "Captcha already used. Please refresh and try again." });
      }
      // Consume nonce immediately on verification so one token allows only one attempt
      const expMs = captchaPayload.exp ? captchaPayload.exp * 1000 : now + CAPTCHA_TTL_MS;
      consumedCaptchas.set(captchaPayload.jti, expMs);

      const answerHash = sha256(String(captchaAnswer).trim().toUpperCase());
      if (!safeHashEqual(answerHash, captchaPayload.answerHash)) {
        logger.warn("Login failed: invalid captcha answer", { requestId: req.requestId, sapId });
        return res.status(400).json({ message: "Invalid captcha. Please try again." });
      }
    } catch {
      logger.warn("Login failed: expired or invalid captcha", { requestId: req.requestId, sapId });
      return res.status(400).json({ message: "Captcha expired. Please refresh and try again." });
    }

    if (
      (typeof sapId !== "string" && typeof sapId !== "number") ||
      !String(sapId).trim() ||
      typeof password !== "string" ||
      !password
    ) {
      return res.status(400).json({
        message: "sapId and password are required",
      });
    }

    const user = await User.findOne({
      role: { $in: PORTAL_KEYS },
      sapId: String(sapId).trim(),
      isDeleted: { $ne: true },
    })
      .select("+passwordHash +tokenVersion")
      .populate("programmeId", "programmeCode name")
      .populate("organizationId", "organizationCode name")
      .populate("institutionId", "institutionCode name")
      .populate("collegeId", "collegeCode name");

    if (!user) {
      logger.warn("Login failed: unknown SAP ID", { requestId: req.requestId, sapId: String(sapId).trim() });
      return res.status(401).json({ message: "Invalid SAP ID or password" });
    }

    if (!user.isActive) {
      logger.warn("Login blocked: deactivated account", {
        requestId: req.requestId,
        userId: String(user._id),
        sapId: user.sapId,
      });
      return res.status(403).json({ message: "Account is deactivated. Contact support." });
    }

    const isMatch = await bcrypt.compare(password, user.passwordHash);
    if (!isMatch) {
      logger.warn("Login failed: wrong password", {
        requestId: req.requestId,
        userId: String(user._id),
        sapId: user.sapId,
      });
      return res.status(401).json({ message: "Invalid SAP ID or password" });
    }

    user.lastLoginAt = new Date();
    await user.save();

    const authz = await resolvePermissionsForUser(user);

    const token = jwt.sign(
      {
        userId: user._id,
        sapId: user.sapId,
        role: user.role,
        tokenVersion: user.tokenVersion ?? 0,
      },
      JWT_SECRET,
      { expiresIn: "7d" }
    );

    logger.audit("auth.login", req, {
      userId: String(user._id),
      sapId: user.sapId,
      role: user.role,
    });
    return res.json({ token, user: formatUser(user, authz) });
  } catch (err) {
    logger.error("Login error", { requestId: req.requestId, error: err });
    return res.status(500).json({ message: "Internal server error" });
  }
});

// POST /api/auth/forgot-password
router.post("/forgot-password", async (req, res) => {
  try {
    const { email } = req.body || {};
    if (typeof email !== "string" || !email.trim()) {
      return res.status(400).json({ message: "Email is required" });
    }

    if (!isMailerAvailable()) {
      return res.status(503).json({ message: "Email service is temporarily unavailable" });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const user = await User.findOne({
      role: { $in: PORTAL_KEYS },
      email: normalizedEmail,
      isActive: true,
      isDeleted: { $ne: true },
    });

    const genericResponse = {
      message: "If an active account matches that email, an OTP has been sent. It expires in 30 seconds.",
      expiresInSeconds: 30,
    };

    if (!user) {
      return res.json(genericResponse);
    }

    const otp = String(crypto.randomInt(100000, 1000000));
    user.resetOtpHash = sha256(otp);
    user.resetOtpExpiresAt = new Date(Date.now() + OTP_TTL_MS);
    user.resetOtpAttempts = 0;
    user.resetOtpVerified = false;
    user.resetTokenHash = null;
    user.resetTokenExpiresAt = null;
    await user.save();

    const mailResult = await sendOtpEmail(normalizedEmail, otp);
    logger.audit("auth.forgot_password_otp_sent", req, {
      userId: String(user._id),
      sapId: user.sapId,
      sentVia: mailResult.sentVia,
    });

    return res.json({
      ...genericResponse,
      ...(isDevOtpAllowed() && mailResult.devOtp ? { devOtp: mailResult.devOtp } : {}),
    });
  } catch (err) {
    logger.error("Forgot password error", { requestId: req.requestId, error: err });
    const status = err?.statusCode === 503 ? 503 : 500;
    return res.status(status).json({
      message: status === 503 ? "Email service is temporarily unavailable" : "Failed to send OTP",
    });
  }
});

// POST /api/auth/verify-otp
router.post("/verify-otp", async (req, res) => {
  try {
    const { email, otp } = req.body || {};
    if (typeof email !== "string" || !email.trim() || !otp || typeof otp !== "string") {
      return res.status(400).json({ message: "Email and OTP are required" });
    }

    const user = await User.findOne({
      role: { $in: PORTAL_KEYS },
      email: email.trim().toLowerCase(),
      isActive: true,
      isDeleted: { $ne: true },
    }).select(
      "+resetOtpHash +resetOtpExpiresAt +resetOtpVerified +resetOtpAttempts +resetTokenHash +resetTokenExpiresAt"
    );

    if (!user || !user.resetOtpHash || !user.resetOtpExpiresAt) {
      return res.status(400).json({ message: "No active OTP request found. Please send OTP again." });
    }

    if (user.resetOtpExpiresAt.getTime() < Date.now()) {
      user.resetOtpHash = null;
      user.resetOtpExpiresAt = null;
      user.resetOtpAttempts = 0;
      await user.save();
      return res.status(400).json({ message: "OTP has expired (30s limit). Please resend OTP." });
    }

    if ((user.resetOtpAttempts || 0) >= MAX_OTP_ATTEMPTS) {
      user.resetOtpHash = null;
      user.resetOtpExpiresAt = null;
      user.resetOtpAttempts = 0;
      user.resetOtpVerified = false;
      await user.save();
      return res.status(429).json({ message: "Too many invalid OTP attempts. Please request a new OTP." });
    }

    if (!safeHashEqual(sha256(otp.trim()), user.resetOtpHash)) {
      user.resetOtpAttempts = (user.resetOtpAttempts || 0) + 1;
      if (user.resetOtpAttempts >= MAX_OTP_ATTEMPTS) {
        user.resetOtpHash = null;
        user.resetOtpExpiresAt = null;
        user.resetOtpAttempts = 0;
        user.resetOtpVerified = false;
        await user.save();
        logger.warn("OTP verification locked out (max attempts)", {
          requestId: req.requestId,
          userId: String(user._id),
        });
        return res.status(429).json({ message: "Too many invalid OTP attempts. Please request a new OTP." });
      }
      await user.save();
      logger.warn("OTP verification failed", {
        requestId: req.requestId,
        userId: String(user._id),
        attempts: user.resetOtpAttempts,
      });
      return res.status(400).json({ message: "Invalid OTP. Please try again." });
    }

    const resetToken = crypto.randomBytes(32).toString("hex");
    user.resetOtpHash = null;
    user.resetOtpExpiresAt = null;
    user.resetOtpAttempts = 0;
    user.resetOtpVerified = true;
    user.resetTokenHash = sha256(resetToken);
    user.resetTokenExpiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);
    await user.save();

    logger.audit("auth.otp_verified", req, { userId: String(user._id), sapId: user.sapId });
    return res.json({
      message: "OTP verified successfully",
      resetToken,
      expiresInSeconds: Math.floor(RESET_TOKEN_TTL_MS / 1000),
    });
  } catch (err) {
    logger.error("Verify OTP error", { requestId: req.requestId, error: err });
    return res.status(500).json({ message: "Internal server error" });
  }
});

// POST /api/auth/reset-password
router.post("/reset-password", async (req, res) => {
  try {
    const { email, resetToken, newPassword, confirmPassword } = req.body || {};
    if (
      typeof email !== "string" ||
      !email.trim() ||
      typeof newPassword !== "string" ||
      typeof confirmPassword !== "string" ||
      !newPassword ||
      !confirmPassword
    ) {
      return res.status(400).json({ message: "All fields are required" });
    }

    if (typeof resetToken !== "string" || !resetToken.trim()) {
      return res.status(400).json({ message: "Reset token is required. Please verify your OTP again." });
    }

    if (newPassword.trim().length < 6) {
      return res.status(400).json({ message: "Password must be at least 6 non-whitespace characters" });
    }

    if (newPassword !== confirmPassword) {
      return res.status(400).json({ message: "Passwords do not match" });
    }

    const user = await User.findOne({
      role: { $in: PORTAL_KEYS },
      email: email.trim().toLowerCase(),
      isActive: true,
      isDeleted: { $ne: true },
    }).select("+resetOtpVerified +resetTokenHash +resetTokenExpiresAt +tokenVersion");

    if (!user || !user.resetOtpVerified || !user.resetTokenHash || !user.resetTokenExpiresAt) {
      return res.status(400).json({ message: "Please verify your OTP before resetting password" });
    }

    if (user.resetTokenExpiresAt.getTime() < Date.now()) {
      user.resetOtpHash = null;
      user.resetOtpExpiresAt = null;
      user.resetOtpAttempts = 0;
      user.resetOtpVerified = false;
      user.resetTokenHash = null;
      user.resetTokenExpiresAt = null;
      await user.save();
      return res.status(400).json({ message: "Reset session expired. Please verify your OTP again." });
    }

    if (!safeHashEqual(sha256(resetToken.trim()), user.resetTokenHash)) {
      return res.status(400).json({ message: "Invalid reset token. Please verify your OTP again." });
    }

    user.passwordHash = await bcrypt.hash(newPassword, 10);
    user.resetOtpHash = null;
    user.resetOtpExpiresAt = null;
    user.resetOtpAttempts = 0;
    user.resetOtpVerified = false;
    user.resetTokenHash = null;
    user.resetTokenExpiresAt = null;
    user.tokenVersion = (user.tokenVersion || 0) + 1;
    await user.save();

    logger.audit("auth.password_reset", req, { userId: String(user._id), sapId: user.sapId });
    return res.json({ message: "Password updated successfully. You can now log in." });
  } catch (err) {
    logger.error("Reset password error", { requestId: req.requestId, error: err });
    return res.status(500).json({ message: "Internal server error" });
  }
});

// GET /api/auth/me
router.get("/me", requireAuth, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId)
      .populate("programmeId", "programmeCode name")
      .populate("organizationId", "organizationCode name")
      .populate("institutionId", "institutionCode name")
      .populate("collegeId", "collegeCode name");

    if (!user || !user.isActive || user.isDeleted) {
      return res.status(401).json({ message: "User not found or inactive" });
    }

    return res.json({ user: formatUser(user, req.user) });
  } catch (err) {
    logger.error("Auth check error", { requestId: req.requestId, error: err });
    return res.status(500).json({ message: "Internal server error" });
  }
});

// GET /api/auth/profile
router.get("/profile", requireAuth, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId)
      .populate("programmeId", "programmeCode name")
      .populate("organizationId", "organizationCode name")
      .populate("institutionId", "institutionCode name")
      .populate("collegeId", "collegeCode name");

    if (!user || !user.isActive || user.isDeleted) {
      return res.status(401).json({ message: "User not found or inactive" });
    }

    let academicRecord = null;
    if (user.role === "student") {
      academicRecord = await StudentAcademicRecord.findOne({
        studentId: user._id,
        status: "ACTIVE",
        isDeleted: { $ne: true },
      })
        .sort({ academicYear: -1, semester: -1 })
        .lean();
    }

    return res.json({
      user: formatUser(user, req.user),
      academicRecord: academicRecord
        ? {
            academicYear: academicRecord.academicYear,
            semester: academicRecord.semester,
            division: academicRecord.division,
            batch: academicRecord.batch,
            status: academicRecord.status,
          }
        : null,
    });
  } catch (err) {
    logger.error("Profile fetch error", { requestId: req.requestId, error: err });
    return res.status(500).json({ message: "Failed to load profile" });
  }
});

module.exports = router;
