/**
 * Subscribes to the backend SSE stream using fetch + Authorization header.
 * Returns an unsubscribe function.
 */
export function subscribeToEvents(token, handlers = {}) {
  if (!token) return () => {};

  const controller = new AbortController();
  let stopped = false;
  let retryTimer = null;

  async function connect() {
    if (stopped) return;
    try {
      const res = await fetch("/api/events/stream", {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "text/event-stream",
        },
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        if (res.status === 401 || res.status === 403) return;
        throw new Error(`SSE connection failed (${res.status})`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (!stopped) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split(/\r?\n\r?\n/);
        buffer = frames.pop() || "";

        for (const frame of frames) {
          if (!frame || frame.startsWith(":")) continue;
          let eventName = "message";
          const dataLines = [];
          for (const line of frame.split(/\r?\n/)) {
            if (line.startsWith("event:")) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith("data:")) {
              dataLines.push(line.slice(5).trim());
            }
          }
          const rawData = dataLines.join("\n");
          let parsed = rawData;
          if (rawData) {
            try {
              parsed = JSON.parse(rawData);
            } catch {
              // keep raw string
            }
          }
          const handler = handlers[eventName];
          if (typeof handler === "function") {
            handler(parsed);
          }
        }
      }
    } catch (err) {
      if (err?.name === "AbortError" || stopped) return;
    }

    if (!stopped) {
      retryTimer = setTimeout(connect, 3000);
    }
  }

  connect();

  return () => {
    stopped = true;
    if (retryTimer) clearTimeout(retryTimer);
    controller.abort();
  };
}
