// denpa-relay のプロトコル確認 (RELAY_KEY=<キー> node test-client.mjs [url])
// キー認証 (正しいキーで通る・間違ったキーは切られる) を見てから、
// host が短い寿命でコードを出し、guest が入り、双方向の素通し・再接続・期限切れまで見る
import WebSocket from "ws";

const URL = process.argv[2] || "ws://127.0.0.1:8792";
const KEY = process.env.RELAY_KEY || "";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function client(name, key = KEY) {
  const ws = new WebSocket(URL);
  const log = [];
  ws.on("message", (d) => {
    const m = JSON.parse(d.toString());
    log.push(m);
    console.log(`[${name}] <=`, JSON.stringify(m));
  });
  ws.on("open", () => ws.send(JSON.stringify({ t: "auth", key })));
  return { ws, log };
}
const open = (c) =>
  Promise.race([
    new Promise((r) => c.ws.on("open", r)),
    wait(10000).then(() => {
      throw new Error("open timeout");
    }),
  ]);
const send = (c, o) => c.ws.send(JSON.stringify(o));
async function until(c, pred, what, timeout = 5000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const hit = c.log.find(pred);
    if (hit) return hit;
    await wait(100);
  }
  throw new Error(`timeout waiting for ${what}`);
}

const host = client("host");
const guest = client("guest");
await open(host);
await open(guest);
await until(host, (m) => m.t === "authed", "authed (host)");
await until(guest, (m) => m.t === "authed", "authed (guest)");

// 0. 間違ったキーは auth_failed で切られる
const bad = client("bad", "wrong-key");
await open(bad);
await until(bad, (m) => m.t === "error" && m.error === "auth_failed", "auth_failed");
if (bad.ws.readyState !== WebSocket.CLOSED)
  await Promise.race([
    new Promise((r) => bad.ws.on("close", r)),
    wait(5000).then(() => {
      throw new Error("bad client was not closed");
    }),
  ]);
console.log("wrong key rejected OK");

// 1. コード発行 (寿命 3 秒のリンクにする)
send(host, { t: "host", name: "ホスト側", ttlSec: 3 });
const codeMsg = await until(host, (m) => m.t === "code", "code");
console.log("code:", codeMsg.code, "roomTtlSec:", codeMsg.roomTtlSec);

// 2. 間違ったコードは弾かれる
send(guest, { t: "join", code: "000000", name: "ゲスト側" });
await until(guest, (m) => m.t === "error" && m.error === "code_invalid", "code_invalid");

// 3. 正しいコードでペアリング
send(guest, { t: "join", code: codeMsg.code, name: "ゲスト側" });
const paired = await until(guest, (m) => m.t === "paired", "paired");
await until(host, (m) => m.t === "paired", "paired(host)");
console.log("expiresAt in:", Math.round((paired.expiresAt - Date.now()) / 1000), "sec");

// 4. 素通し (双方向)
send(host, { t: "tune", key: { networkId: 32736, serviceId: 1024 } });
await until(guest, (m) => m.t === "tune", "tune forward");
send(guest, { t: "tune", key: { networkId: 32738, serviceId: 1032 } });
await until(host, (m) => m.t === "tune" && m.key.serviceId === 1032, "tune back");

// 5. 再接続 (resume)
guest.ws.close();
await wait(300);
const guest2 = client("guest2");
await open(guest2);
send(guest2, { t: "resume", roomId: paired.roomId, token: paired.token });
await until(guest2, (m) => m.t === "resumed", "resumed");
await until(host, (m) => m.t === "peer_online", "peer_online");

// 6. 期限切れで自然に解ける
await until(host, (m) => m.t === "unlinked" && m.reason === "expired", "expired unlink", 25000);
await until(guest2, (m) => m.t === "unlinked" && m.reason === "expired", "expired unlink (guest)", 25000);

// 7. 切れた後の resume は room_expired / room_not_found
const guest3 = client("guest3");
await open(guest3);
send(guest3, { t: "resume", roomId: paired.roomId, token: paired.token });
await until(guest3, (m) => m.t === "error", "resume after expiry rejected");

console.log("ALL OK");
process.exit(0);
