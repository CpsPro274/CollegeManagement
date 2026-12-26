const { logger } = require("./logger");

const clients = new Map();

/**
 * Registers an SSE response stream for a userId and cleans up on disconnect.
 */
function addClient(userId, res) {
  const key = String(userId);
  if (!clients.has(key)) {
    clients.set(key, new Set());
  }
  const userStreams = clients.get(key);
  userStreams.add(res);
  logger.info("SSE client connected", { userId: key, activeStreamsForUser: userStreams.size });

  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);

  const heartbeat = setInterval(() => {
    try {
      res.write(": ping\n\n");
    } catch {
      clearInterval(heartbeat);
    }
  }, 25000);

  const cleanup = () => {
    clearInterval(heartbeat);
    userStreams.delete(res);
    if (userStreams.size === 0) {
      clients.delete(key);
    }
    logger.info("SSE client disconnected", { userId: key, remainingStreamsForUser: userStreams.size });
  };

  res.on("close", cleanup);
  res.on("error", cleanup);
}

/**
 * Sends a named SSE event to all active streams for the given user IDs.
 */
function emitToUsers(userIds, eventName, payload = {}) {
  if (!Array.isArray(userIds) || userIds.length === 0) return;
  const serialized = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  const uniqueIds = new Set(userIds.map((id) => String(id)));
  let deliveredStreams = 0;

  for (const uid of uniqueIds) {
    const userStreams = clients.get(uid);
    if (!userStreams) continue;
    for (const res of userStreams) {
      try {
        res.write(serialized);
        deliveredStreams += 1;
      } catch {
        // Ignore broken stream; close/error handler cleans it up
      }
    }
  }

  logger.info("SSE event emitted", {
    eventName,
    targetUsers: uniqueIds.size,
    deliveredStreams,
  });
}

module.exports = {
  addClient,
  emitToUsers,
};
