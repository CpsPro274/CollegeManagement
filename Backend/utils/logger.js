const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const LOG_DIR = path.resolve(__dirname, "../logs");
const WRITE_TO_FILE = process.env.LOG_TO_FILE !== "false";
const REDACTED_KEYS = new Set([
  "password",
  "passwordhash",
  "newpassword",
  "confirmpassword",
  "token",
  "captchatoken",
  "resettoken",
  "resettokenhash",
  "authorization",
  "otp",
  "resetotphash",
  "secret",
  "cookie",
]);

function ensureLogDir() {
  if (!WRITE_TO_FILE) return;
  if (!fs.existsSync(LOG_DIR)) {
    fs.mkdirSync(LOG_DIR, { recursive: true });
  }
}

function getDateStamp() {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Recursively redacts sensitive fields and serializes Error objects for safe logging.
 */
function sanitizeValue(value, depth = 0, seen = new WeakSet()) {
  if (value === null || value === undefined) return value;
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      ...(value.code !== undefined ? { code: value.code } : {}),
      stack: value.stack,
    };
  }
  if (typeof value !== "object") return value;
  if (seen.has(value)) return "[Circular]";
  if (depth >= 5) return "[MaxDepth]";
  seen.add(value);

  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeValue(item, depth + 1, seen));
  }

  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (REDACTED_KEYS.has(k.toLowerCase())) {
      out[k] = "[REDACTED]";
    } else {
      out[k] = sanitizeValue(v, depth + 1, seen);
    }
  }
  return out;
}

function sanitizeMeta(meta) {
  if (!meta || typeof meta !== "object") return undefined;
  return sanitizeValue(meta, 0);
}

function writeLog(level, message, meta) {
  const ts = new Date().toISOString();
  const cleanMeta = sanitizeMeta(meta);
  const entry = {
    ts,
    level,
    message,
    ...(cleanMeta ? { meta: cleanMeta } : {}),
  };

  const consoleLine = `[${ts}] ${level.toUpperCase()} ${message}${
    cleanMeta ? " " + JSON.stringify(cleanMeta) : ""
  }`;

  if (level === "error") {
    console.error(consoleLine);
  } else if (level === "warn") {
    console.warn(consoleLine);
  } else {
    console.log(consoleLine);
  }

  if (!WRITE_TO_FILE) return;
  try {
    ensureLogDir();
    const line = JSON.stringify(entry) + "\n";
    fs.appendFile(path.join(LOG_DIR, `${getDateStamp()}.log`), line, () => {});
    if (level === "error") {
      fs.appendFile(path.join(LOG_DIR, "error.log"), line, () => {});
    }
  } catch {
    // Avoid crashing app if log directory is unwritable
  }
}

/**
 * Extracts standardized request/actor context for route and audit logs.
 */
function getRequestContext(req) {
  if (!req) return {};
  return {
    ...(req.requestId ? { requestId: req.requestId } : {}),
    ...(req.user
      ? {
          userId: req.user.userId || req.user.id || req.user._id,
          sapId: req.user.sapId,
          role: req.user.role,
          ...(req.user.adminType ? { adminType: req.user.adminType } : {}),
        }
      : {}),
  };
}

const logger = {
  info: (message, meta) => writeLog("info", message, meta),
  warn: (message, meta) => writeLog("warn", message, meta),
  error: (message, meta) => writeLog("error", message, meta),
  audit: (action, req, details = {}) =>
    writeLog("info", `AUDIT ${action}`, {
      ...getRequestContext(req),
      ...details,
    }),
};

function requestLogger(req, res, next) {
  const start = process.hrtime.bigint();
  const requestId = req.headers["x-request-id"] || crypto.randomUUID().slice(0, 8);
  req.requestId = requestId;
  res.setHeader("X-Request-Id", requestId);

  // Capture error message from JSON error responses for complete 4xx/5xx diagnostics
  const origJson = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode >= 400 && body && typeof body === "object" && body.message) {
      res.locals.errorMessage = body.message;
    }
    return origJson(body);
  };

  res.on("finish", () => {
    const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
    const status = res.statusCode;
    const level = status >= 500 ? "error" : status >= 400 ? "warn" : "info";

    writeLog(level, `${req.method} ${req.originalUrl}`, {
      requestId,
      status,
      durationMs: Number(durationMs.toFixed(1)),
      ip: req.ip || req.socket?.remoteAddress,
      userAgent: req.headers["user-agent"],
      ...getRequestContext(req),
      ...(res.locals.errorMessage ? { errorMessage: res.locals.errorMessage } : {}),
    });
  });

  res.on("close", () => {
    if (!res.writableFinished) {
      const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
      const isSse = req.originalUrl?.startsWith("/api/events/stream");
      writeLog(isSse ? "info" : "warn", `${req.method} ${req.originalUrl} [connection closed]`, {
        requestId,
        durationMs: Number(durationMs.toFixed(1)),
        ...getRequestContext(req),
      });
    }
  });

  next();
}

module.exports = { logger, requestLogger, getRequestContext };
