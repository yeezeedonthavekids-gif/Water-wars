// Server-sent events: every boss step, brain write and plugin change is broadcast
// to the UI so you can watch the hive think live.
const clients = new Set();
const recent = [];

export function subscribe(res) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  for (const ev of recent) res.write(`data: ${JSON.stringify(ev)}\n\n`);
  clients.add(res);
  res.on("close", () => clients.delete(res));
}

export function emit(type, payload = {}) {
  const ev = { type, at: new Date().toISOString(), ...payload };
  recent.push(ev);
  if (recent.length > 200) recent.shift();
  const line = `data: ${JSON.stringify(ev)}\n\n`;
  for (const res of clients) res.write(line);
}
