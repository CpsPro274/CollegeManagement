const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });
const express = require("express");
const cors = require("cors");
const mongoose = require("mongoose");
const { logger, requestLogger } = require("./utils/logger");
const { notifyEndedQuizzes } = require("./utils/quizHelpers");
const authRoutes = require("./routes/auth");
const facultyRoutes = require("./routes/faculty");
const studentRoutes = require("./routes/student");
const adminRoutes = require("./routes/admin");
const eventsRoutes = require("./routes/events");

const app = express();
const PORT = process.env.PORT || 5000;

app.disable("x-powered-by");

// Basic security headers (no extra dependency)
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-DNS-Prefetch-Control", "off");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  next();
});

// Restricted CORS allowlist
const configuredOrigins = (
  process.env.CORS_ORIGINS ||
  process.env.CORS_ORIGIN ||
  process.env.CLIENT_URL ||
  ""
)
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

const defaultDevOrigins =
  process.env.NODE_ENV === "production"
    ? []
    : ["http://localhost:5173", "http://10.200.128.79:5173","http://10.200.128.195:5173/ ","http://10.200.128.195:5173","http://10.200.128.69:5173", "http://127.0.0.1:5173", "http://10.200.129.87:5173" ,"http://10.200.129.132:5173"];


logger.info("Configured CORS origins", { count: configuredOrigins.length });
const allowedOrigins = new Set(
  defaultDevOrigins
);

app.use(
  cors({
    origin(origin, callback) {
      // Allow non-browser / same-origin requests without an Origin header
      if (!origin) return callback(null, true);
      if (allowedOrigins.has(origin)) return callback(null, true);
      return callback(new Error("CORS origin not allowed"));
    },
    credentials: true,
  })
);

app.use(express.json({ limit: "100kb" }));
app.use(requestLogger);

// Lightweight in-memory rate limiter for auth endpoints
function createRateLimiter({ windowMs, max }) {
  const buckets = new Map();
  return (req, res, next) => {
    const now = Date.now();
    if (buckets.size > 5000) {
      for (const [k, v] of buckets) {
        if (v.resetAt <= now) buckets.delete(k);
      }
    }
    const key = req.ip || req.socket?.remoteAddress || "unknown";
    let entry = buckets.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      buckets.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > max) {
      const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader("Retry-After", String(retryAfterSec));
      logger.warn("Rate limit exceeded", {
        requestId: req.requestId,
        method: req.method,
        path: req.originalUrl,
        ip: key,
        retryAfterSec,
      });
      return res.status(429).json({ message: "Too many requests. Please try again later." });
    }
    return next();
  };
}

app.use("/api/auth/captcha", createRateLimiter({ windowMs: 60 * 1000, max: 120 }));
app.use(
  ["/api/auth/login", "/api/auth/forgot-password", "/api/auth/verify-otp", "/api/auth/reset-password"],
  createRateLimiter({ windowMs: 60 * 1000, max: 30 })
);

app.get("/api/health", (_req, res) => {
  const connected = mongoose.connection.readyState === 1;
  return res.status(connected ? 200 : 503).json({
    status: connected ? "ok" : "degraded",
    db: connected ? "connected" : "disconnected",
  });
});

app.use("/api/auth", authRoutes);
app.use("/api/faculty", facultyRoutes);
app.use("/api/student", studentRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/events", eventsRoutes);
app.use("/api/rbac", require("./routes/rbac"));

// JSON 404 catch-all for unknown /api routes (Express 5 safe)
app.use("/api", (req, res) => {
  logger.warn("API route not found", {
    requestId: req.requestId,
    method: req.method,
    path: req.originalUrl,
  });
  return res.status(404).json({ message: "API route not found" });
});

// Centralized JSON error handler (handles malformed JSON, payload limits, CORS, etc.)
app.use((err, req, res, _next) => {
  if (err && err.type === "entity.parse.failed") {
    logger.warn("Malformed JSON in request body", {
      requestId: req?.requestId,
      method: req?.method,
      path: req?.originalUrl,
    });
    return res.status(400).json({ message: "Malformed JSON in request body" });
  }
  if (err && err.type === "entity.too.large") {
    logger.warn("Request payload too large", {
      requestId: req?.requestId,
      method: req?.method,
      path: req?.originalUrl,
    });
    return res.status(413).json({ message: "Request payload too large" });
  }
  if (err && err.message === "CORS origin not allowed") {
    logger.warn("Blocked request from disallowed CORS origin", {
      requestId: req?.requestId,
      origin: req?.headers?.origin,
      path: req?.originalUrl,
    });
    return res.status(403).json({ message: "Origin not allowed by CORS" });
  }
  logger.error("Unhandled server error", {
    requestId: req?.requestId,
    method: req?.method,
    path: req?.originalUrl,
    error: err,
  });
  return res.status(err?.statusCode || 500).json({ message: "Internal server error" });
});

mongoose.connection.on("disconnected", () => {
  logger.warn("Disconnected from SVKM MongoDB");
});
mongoose.connection.on("reconnected", () => {
  logger.info("Reconnected to SVKM MongoDB");
});
mongoose.connection.on("error", (err) => {
  logger.error("MongoDB connection error", { error: err });
});

process.on("unhandledRejection", (reason) => {
  logger.error("Unhandled promise rejection", {
    error: reason instanceof Error ? reason : { message: String(reason) },
  });
});
process.on("uncaughtException", (err) => {
  logger.error("Uncaught exception", { error: err });
  process.exit(1);
});

async function start() {
  if (!process.env.MONGO_URI) {
    throw new Error("MONGO_URI is missing in .env");
  }
  if (!process.env.JWT_SECRET || !String(process.env.JWT_SECRET).trim()) {
    throw new Error("JWT_SECRET is missing in .env");
  }

  await mongoose.connect(process.env.MONGO_URI, { dbName: "SVKM" });
  logger.info("Connected to SVKM MongoDB");

  const runQuizEndCheck = () => {
    notifyEndedQuizzes()
      .then((count) => {
        if (count > 0) {
          logger.info("Processed ended quiz notifications", { notifiedCount: count });
        }
      })
      .catch((err) => {
        logger.error("Failed to process ended quiz notifications", { error: err });
      });
  };
  runQuizEndCheck();
  setInterval(runQuizEndCheck, 30 * 1000).unref();

  const server = app.listen(PORT, () => {
    logger.info(`Server running on http://localhost:${PORT}`);
  });

  const shutdown = (signal) => {
    logger.info(`Received ${signal}, shutting down server`);
    server.close(() => {
      mongoose.connection.close(false).finally(() => process.exit(0));
    });
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

start().catch((err) => {
  logger.error("Failed to start server", { error: err });
  process.exit(1);
});
