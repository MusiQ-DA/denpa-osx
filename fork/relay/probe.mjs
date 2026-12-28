// wss 接続の最小プローブ (全イベントを出し、10秒で諦める)
import WebSocket from "ws";

const url = process.argv[2] || "wss://relay.example.com";
console.log("connecting:", url);
const t0 = Date.now();
const ws = new WebSocket(url);
const done = (msg) => {
  console.log(msg, `(${Date.now() - t0}ms)`);
  process.exit(0);
};
ws.on("open", () => {
  console.log(`open (${Date.now() - t0}ms)`);
  ws.send(JSON.stringify({ t: "host", name: "probe", ttlSec: 60 }));
});
ws.on("message", (d) => done("message: " + d.toString()));
ws.on("error", (e) => done("error: " + e.message));
ws.on("close", (c, r) => done(`close: ${c} ${r}`));
ws.on("unexpected-response", (req, res) => {
  let body = "";
  res.on("data", (c) => (body += c));
  res.on("end", () =>
    done(`unexpected-response: HTTP ${res.statusCode} ${body.slice(0, 200)}`),
  );
});
setTimeout(() => done("TIMEOUT"), 10000);
