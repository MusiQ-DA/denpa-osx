// wss 接続の最小プローブ (RELAY_KEY=<キー> node probe.mjs [url])
// auth が通ってコードが発行されるまでを見る (10秒で諦める)
import WebSocket from "ws";

const url = process.argv[2] || "ws://127.0.0.1:8792";
console.log("connecting:", url);
const t0 = Date.now();
const ws = new WebSocket(url);
const done = (msg) => {
  console.log(msg, `(${Date.now() - t0}ms)`);
  process.exit(0);
};
ws.on("open", () => {
  console.log(`open (${Date.now() - t0}ms)`);
  ws.send(JSON.stringify({ t: "auth", key: process.env.RELAY_KEY || "" }));
});
ws.on("message", (d) => {
  const m = JSON.parse(d.toString());
  if (m.t === "authed") {
    ws.send(JSON.stringify({ t: "host", name: "probe", ttlSec: 60 }));
    return;
  }
  done("message: " + d.toString());
});
ws.on("error", (e) => done("error: " + e.message));
ws.on("close", (c, r) => done(`close: ${c} ${r}`));
ws.on("unexpected-response", (req, res) => {
  let body = "";
  res.on("data", (c) => (body += c));
  res.on("end", () => done(`unexpected-response: HTTP ${res.statusCode} ${body.slice(0, 200)}`));
});
setTimeout(() => done("TIMEOUT"), 10000);
