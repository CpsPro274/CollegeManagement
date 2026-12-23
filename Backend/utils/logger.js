const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const LOG_DIR = path.resolve(__dirname, "../logs");
const WRITE_TO_FILE = process.env.LOG_TO_FILE !== "false";

function ensureLogDir() {
  if (!WRITE_TO_FILE) return;
  if (!fs.existsSync(LOG_DIR)) {
    fs.mkdirSync(LOG_DIR, { recursive: true });
  }
}

function getDateStamp() {
  return new Date().toISOString().slice(0, 10);
}

function sanitizeMeta(meta) {
  if (!meta || typeof meta !== "object") return undefined;
  const redactedKeys = new Set(["password", "token", "authorization", "otp", "secret"]);
  const out = {};
  for (const [k, v] of Object.entries(meta)) {
    if (redactedKeys.has(k.toLowerCase())) {
      out[k] = "[REDACTED]";
    } else if (v instanceof Error) {
      out[k] = { message: v.message, stack: v.stack };
    } else {
      out[k] = v;
    }
  }
  return out;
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

const logger = {
  info: (message, meta) => writeLog("info", message, meta),
  warn: (message, meta) => writeLog("warn", message, meta),
  error: (message, meta) => writeLog("error", message, meta),
};

function requestLogger(req, res, next) {
  const start = process.hrtime.bigint();
  const requestId = req.headers["x-request-id"] || crypto.randomUUID().slice(0, 8);
  req.requestId = requestId;
  res.setHeader("X-Request-Id", requestId);

  res.on("finish", () => {
    const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
    const status = res.statusCode;
    const level = status >= 500 ? "error" : status >= 400 ? "warn" : "info";

    writeLog(level, `${req.method} ${req.originalUrl}`, {
      requestId,
      status,
      durationMs: Number(durationMs.toFixed(1)),
      ip: req.ip || req.socket?.remoteAddress,
      ...(req.user
        ? { userId: req.user.id || req.user._id, role: req.user.role, sapId: req.user.sapId }
        : {}),
    });
  });

  next();
}

module.exports = { logger, requestLogger };
