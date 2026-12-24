const express = require("express");
const { requireAuth } = require("../middleware/auth");
const { addClient } = require("../utils/sseBus");

const router = express.Router();

// GET /api/events/stream
router.get("/stream", requireAuth, (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");

  if (typeof res.flushHeaders === "function") {
    res.flushHeaders();
  }

  addClient(req.user.userId, res);
});

module.exports = router;
