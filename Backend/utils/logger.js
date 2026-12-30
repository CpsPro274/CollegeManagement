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

const USE_COLOR = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
const ANSI = {
  reset: "\x1b[0m",
  dim: "\x1b[2m",
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  cyan: "\x1b[36m",
  magenta: "\x1b[35m",
};

function paint(color, text) {
  return USE_COLOR ? `${ANSI[color]}${text}${ANSI.reset}` : text;
}

function formatTime(isoTs) {
  return isoTs.slice(11, 23);
}

function formatMetaValue(val) {
  if (val === null || val === undefined) return String(val);
  if (typeof val === "string") return /\s/.test(val) ? JSON.stringify(val) : val;
  if (typeof val === "number" || typeof val === "boolean") return String(val);
  return JSON.stringify(val);
}

function formatConsoleLine(ts, level, message, cleanMeta) {
  const levelUpper = level.toUpperCase().padEnd(5);
  const levelColor = level === "error" ? "red" : level === "warn" ? "yellow" : "cyan";
  const isAudit = message.startsWith("AUDIT ");
  const header = `${paint("dim", formatTime(ts))} ${paint(isAudit ? "magenta" : levelColor, levelUpper)} ${message}`;

  if (!cleanMeta) return header;

  const stacks = [];
  const parts = [];
  const { status, durationMs, requestId, sapId, role, adminType, userId, ip, userAgent, errorMessage, ...rest } =
    cleanMeta;

  if (status !== undefined) {
    const sColor = status >= 500 ? "red" : status >= 400 ? "yellow" : "green";
    parts.push(paint(sColor, String(status)));
  }
  if (durationMs !== undefined) parts.push(paint("dim", `${durationMs}ms`));
  if (sapId || role) {
    const actor = [sapId, adminType || role].filter(Boolean).join(":");
    parts.push(actor);
  } else if (userId) {
    parts.push(`user=${userId}`);
  }
  if (requestId) parts.push(paint("dim", `req=${requestId}`));
  if (errorMessage) parts.push(paint("red", `err=${JSON.stringify(errorMessage)}`));
  if (level !== "info" && ip) parts.push(`ip=${ip}`);
  // Keep userAgent in file logs only; it adds noise on every console line.
  void userAgent;

  for (const [k, v] of Object.entries(rest)) {
    if (v && typeof v === "object" && !Array.isArray(v) && v.stack) {
      parts.push(paint("red", `${k}=${JSON.stringify(v.message || v.name || "Error")}`));
      stacks.push(v.stack);
    } else {
      parts.push(`${k}=${formatMetaValue(v)}`);
    }
  }

  const summary = parts.length ? `${header} ${paint("dim", "|")} ${parts.join(" ")}` : header;
  return stacks.length ? `${summary}\n${stacks.join("\n")}` : summary;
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

  const consoleLine = formatConsoleLine(ts, level, message, cleanMeta);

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
