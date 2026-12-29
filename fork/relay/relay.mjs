// denpa-relay — denpa「いっしょに観る」の中継サーバ
//
// 役割は3つだけ:
//   1. ペアリングコードの発行と突き合わせ (10分・1回限り)
//   2. リンク済みペア (room) の再接続の認証 (roomId + token)
//   3. ペア間のメッセージの素通し (中身は見ない・解釈しない)
//
// 使い方: node relay.mjs  (環境変数 RELAY_PORT, RELAY_STORE, RELAY_KEY)
//   RELAY_KEY は必須。接続直後の auth で提示されたキーと照合し、合わない
//   接続は切る。未設定なら全ての接続を拒否する (フェイルクローズド)。
// 状態: room の台帳だけを RELAY_STORE の JSON に残す。コードはメモリのみ。

import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

const PORT = Number(process.env.RELAY_PORT || 8792);
const STORE = process.env.RELAY_STORE || new URL("./rooms.json", import.meta.url).pathname;
const RELAY_KEY = process.env.RELAY_KEY || "";
const AUTH_WAIT_MS = 10 * 1000; // 接続から auth を待ち、来なければ切る
const CODE_TTL_MS = 10 * 60 * 1000;
const ROOM_TTL_DEFAULT_SEC = 3 * 60 * 60; // リンクの既定の寿命 (3時間)
const ROOM_TTL_MIN_SEC = 5;
const ROOM_TTL_MAX_SEC = 24 * 60 * 60;
const FAIL_WINDOW_MS = 10 * 60 * 1000;
const FAIL_LIMIT = 8;

const sha256 = (s) => createHash("sha256").update(s).digest("hex");

// ---- room 台帳 (永続) ----
let rooms = {};
if (existsSync(STORE)) {
  try {
    rooms = JSON.parse(readFileSync(STORE, "utf8")).rooms || {};
  } catch {
    rooms = {};
  }
}
function saveRooms() {
  const tmp = `${STORE}.tmp`;
  writeFileSync(tmp, JSON.stringify({ rooms }, null, 1));
  renameSync(tmp, STORE);
}

// ---- 一時状態 ----
const pending = new Map(); // code -> { ws, name, expiresAt }
const members = new Map(); // roomId -> Set<ws>
const failures = new Map(); // ip -> { count, firstAt }

function send(ws, obj) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj));
}

function attach(ws, roomId) {
  ws.roomId = roomId;
  if (!members.has(roomId)) members.set(roomId, new Set());
  members.get(roomId).add(ws);
}
function detach(ws) {
  if (ws.pendingCode) {
    const p = pending.get(ws.pendingCode);
    if (p && p.ws === ws) pending.delete(ws.pendingCode);
    ws.pendingCode = null;
  }
  if (ws.roomId) {
    const set = members.get(ws.roomId);
    if (set) {
      set.delete(ws);
      for (const peer of set) send(peer, { t: "peer_offline" });
      if (set.size === 0) members.delete(ws.roomId);
    }
    ws.roomId = null;
  }
}
function peerOf(ws) {
  const set = ws.roomId ? members.get(ws.roomId) : null;
  if (!set) return null;
  for (const p of set) if (p !== ws) return p;
  return null;
}

function joinBlocked(ip) {
  const f = failures.get(ip);
  if (!f) return false;
  if (Date.now() - f.firstAt > FAIL_WINDOW_MS) {
    failures.delete(ip);
    return false;
  }
  return f.count >= FAIL_LIMIT;
}
function joinFailed(ip) {
  const f = failures.get(ip) || { count: 0, firstAt: Date.now() };
  f.count += 1;
  failures.set(ip, f);
}

const http = createServer((req, res) => {
  if (req.url === "/healthz") {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("ok");
  } else {
    res.writeHead(426, { "content-type": "text/plain" });
    res.end("websocket only");
  }
});

const wss = new WebSocketServer({ server: http, maxPayload: 64 * 1024 });

wss.on("connection", (ws, req) => {
  ws.isAlive = true;
  ws.authed = false;
  ws.roomId = null;
  ws.pendingCode = null;
  const ip = (req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.socket.remoteAddress || "?";
  ws.ip = ip;
  const authTimer = setTimeout(() => {
    if (!ws.authed) ws.close();
  }, AUTH_WAIT_MS);
  authTimer.unref?.();

  ws.on("pong", () => (ws.isAlive = true));
  ws.on("message", (raw) => {
    let m;
    try {
      m = JSON.parse(raw.toString());
    } catch {
      return send(ws, { t: "error", error: "bad_json" });
    }
    if (!m || typeof m.t !== "string") return send(ws, { t: "error", error: "bad_message" });

    // 最初のメッセージは必ず auth。キーが合わなければ切る
    // (RELAY_KEY 未設定なら何を提示されても通さない)
    if (!ws.authed) {
      if (m.t !== "auth") {
        send(ws, { t: "error", error: "auth_required" });
        return ws.close();
      }
      const given = Buffer.from(sha256(String(m.key || "")), "hex");
      const known = Buffer.from(sha256(RELAY_KEY), "hex");
      if (RELAY_KEY === "" || !timingSafeEqual(given, known)) {
        send(ws, { t: "error", error: "auth_failed" });
        return ws.close();
      }
      ws.authed = true;
      clearTimeout(authTimer);
      return send(ws, { t: "authed" });
    }
    if (m.t === "auth") return send(ws, { t: "authed" });

    if (m.t === "host") {
      if (ws.roomId) return send(ws, { t: "error", error: "already_paired" });
      detach(ws); // 既存の pending があれば捨てる
      let code;
      do {
        code = String(randomInt(0, 1000000)).padStart(6, "0");
      } while (pending.has(code));
      const roomTtlSec = Math.min(
        ROOM_TTL_MAX_SEC,
        Math.max(ROOM_TTL_MIN_SEC, Number(m.ttlSec) || ROOM_TTL_DEFAULT_SEC),
      );
      pending.set(code, {
        ws,
        name: String(m.name || ""),
        expiresAt: Date.now() + CODE_TTL_MS,
        roomTtlSec,
      });
      ws.pendingCode = code;
      return send(ws, { t: "code", code, ttlSec: CODE_TTL_MS / 1000, roomTtlSec });
    }

    if (m.t === "join") {
      if (ws.roomId) return send(ws, { t: "error", error: "already_paired" });
      if (joinBlocked(ws.ip)) return send(ws, { t: "error", error: "too_many_attempts" });
      const code = String(m.code || "");
      const p = pending.get(code);
      if (!p || p.expiresAt < Date.now() || p.ws.readyState !== p.ws.OPEN) {
        if (p) pending.delete(code);
        joinFailed(ws.ip);
        return send(ws, { t: "error", error: "code_invalid" });
      }
      pending.delete(code);
      p.ws.pendingCode = null;
      const roomId = randomBytes(16).toString("hex");
      const token = randomBytes(32).toString("hex");
      const expiresAt = Date.now() + p.roomTtlSec * 1000;
      rooms[roomId] = { tokenHash: sha256(token), createdAt: Date.now(), expiresAt };
      saveRooms();
      attach(p.ws, roomId);
      attach(ws, roomId);
      send(p.ws, { t: "paired", roomId, token, peerName: String(m.name || ""), expiresAt });
      return send(ws, { t: "paired", roomId, token, peerName: p.name, expiresAt });
    }

    if (m.t === "resume") {
      const room = rooms[String(m.roomId || "")];
      if (!room) return send(ws, { t: "error", error: "room_not_found" });
      if (room.expiresAt && room.expiresAt < Date.now()) {
        delete rooms[String(m.roomId)];
        saveRooms();
        return send(ws, { t: "error", error: "room_expired" });
      }
      const given = Buffer.from(sha256(String(m.token || "")), "hex");
      const known = Buffer.from(room.tokenHash, "hex");
      if (given.length !== known.length || !timingSafeEqual(given, known))
        return send(ws, { t: "error", error: "token_invalid" });
      detach(ws);
      attach(ws, String(m.roomId));
      const peer = peerOf(ws);
      if (peer) send(peer, { t: "peer_online" });
      return send(ws, { t: "resumed", peerOnline: !!peer, expiresAt: room.expiresAt || null });
    }

    if (m.t === "unlink") {
      const roomId = ws.roomId;
      if (!roomId) return send(ws, { t: "error", error: "not_paired" });
      const peer = peerOf(ws);
      detach(ws);
      if (peer) {
        detach(peer);
        send(peer, { t: "unlinked" });
      }
      delete rooms[roomId];
      saveRooms();
      return send(ws, { t: "unlinked" });
    }

    // それ以外はペアへの素通し
    const peer = peerOf(ws);
    if (!peer) return send(ws, { t: "error", error: "not_paired" });
    return send(peer, m);
  });

  ws.on("close", () => detach(ws));
  ws.on("error", () => detach(ws));
});

// 死活監視: 30 秒ごとに ping、応答が無ければ切る
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000);
wss.on("close", () => clearInterval(heartbeat));

// 期限切れコードと期限切れリンクの掃除 (リンクは寿命が来たら自然に解ける)
setInterval(() => {
  const now = Date.now();
  for (const [code, p] of pending) if (p.expiresAt < now) pending.delete(code);
  let changed = false;
  for (const [roomId, room] of Object.entries(rooms)) {
    if (room.expiresAt && room.expiresAt < now) {
      const set = members.get(roomId);
      if (set) {
        for (const ws of [...set]) {
          send(ws, { t: "unlinked", reason: "expired" });
          ws.roomId = null;
        }
        members.delete(roomId);
      }
      delete rooms[roomId];
      changed = true;
    }
  }
  if (changed) saveRooms();
}, 10000);

http.listen(PORT, "127.0.0.1", () => {
  console.log(`denpa-relay listening on 127.0.0.1:${PORT}`);
  if (RELAY_KEY === "")
    console.warn("RELAY_KEY is not set: all connections will be rejected");
});
