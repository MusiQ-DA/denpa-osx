/**
 * **いっしょに観る (選局連動)** (フォーク独自拡張17)。
 *
 * 2 つの denpa を中継サーバ (denpa-relay、`config.togetherRelay`) 越しにリンクし、
 * ライブの選局を連動させる。相手の denpa にもこの拡張が要る。
 *
 * ## 仕組み
 *
 * - **ペアリングは中継が持つ。** 片側がコード発行 (`host`)、もう片側がコードで参加
 *   (`join`) すると、中継が両側へ再接続用のトークンを配る。トークンは設定の表に
 *   残し、再起動したら `resume` で繋ぎ直す。**リンクには寿命がある** (発行時に決める。
 *   既定 3 時間)。期限が来たら中継がリンクを消し、両側へ知らせる。こちらでも
 *   期限で同じように落とす (知らせを取りこぼしても残らない)
 * - **選べるのは共通の局だけ。** リンクしたら、観られる局の一覧 (放送識別子と
 *   復号できるか) を送り合い、**両方にあって両方で復号できる局**だけを共通の局にする。
 *   局の同一性は内部 ID ではなく放送識別子 (種別・`network_id`・`service_id`) で見る
 *   (インスタンスごとに内部 ID は違いうる)
 * - **選局は双方向に伝える。** 自分の画面の選局は `live.ts` の `attend` がここへ知らせ、
 *   共通の局なら中継へ送る。相手から届いた選局は、共通の局のときだけ SSE (`together`)
 *   で画面へ出し、画面が追随する。**相手由来の選局には印 (`via`) が付いていて、
 *   こちらからは送り返さない** (ループ防止)。共通でない局は、送る側でも受ける側でも止める
 * - **停止は伝えない** (片方が録画にチューナーを譲って止まっても、もう片方を巻き込まない)
 *
 * 中継との接続は、リンクがあるか、コードの発行・参加の途中だけ張る。どちらも
 * 無ければ切る (常時接続はしない)。切れたら、要る間は間隔を伸ばしながら繋ぎ直す
 */

import { hostname } from "node:os";

import { getTableColumns } from "drizzle-orm";

import { serviceChannel } from "./agent-channels";
import { config } from "./config";
import { orm } from "./db";
import { shownServices } from "./epg";
import { emit, subscribe } from "./events";
import { services } from "./schema";
import { store, stored } from "./settings";

/** 局の放送識別子。内部 ID (`services.id`) はインスタンスごとに違うので、リンク越しにはこれで名指しする */
export interface ServiceKey {
  type: string;
  networkId: number;
  serviceId: number;
}

/** 交換する局の 1 つ。放送識別子と名前と、復号できるか */
export interface TogetherService extends ServiceKey {
  name: string;
  decodable: boolean;
}

/** 放送識別子を 1 つの文字列にしたもの (集合の目印) */
export function serviceKeyOf(key: ServiceKey): string {
  return `${key.type}:${key.networkId}:${key.serviceId}`;
}

/**
 * **共通の局** (両方にあって、両方で復号できる局) の目印の集合。
 * 両側が同じ入力から同じ答えを出す (相手の一覧と自分の一覧の組は両側で同じ)
 */
export function commonKeys(
  mine: readonly TogetherService[],
  theirs: readonly TogetherService[],
): Set<string> {
  const byKey = new Map(theirs.map((s) => [serviceKeyOf(s), s]));
  const out = new Set<string>();
  for (const s of mine) {
    const other = byKey.get(serviceKeyOf(s));
    if (s.decodable && other !== undefined && other.decodable)
      out.add(serviceKeyOf(s));
  }
  return out;
}

/** 中継から来た値を局の一覧として読む。読めない行は捨てる (相手は信用しない) */
export function parseServiceList(value: unknown): TogetherService[] {
  if (!Array.isArray(value)) return [];
  const out: TogetherService[] = [];
  for (const row of value) {
    const key = parseServiceKey(row);
    if (key === null) continue;
    const name =
      typeof (row as { name?: unknown }).name === "string"
        ? ((row as { name: string }).name.slice(0, 100) as string)
        : "";
    out.push({
      ...key,
      name,
      decodable: (row as { decodable?: unknown }).decodable === true,
    });
  }
  return out;
}

/** 中継から来た値を放送識別子として読む。形が違えば null */
export function parseServiceKey(value: unknown): ServiceKey | null {
  if (typeof value !== "object" || value === null) return null;
  const { type, networkId, serviceId } = value as Record<string, unknown>;
  if (typeof type !== "string" || type === "") return null;
  if (!Number.isInteger(networkId) || !Number.isInteger(serviceId)) return null;
  return {
    type,
    networkId: Number(networkId),
    serviceId: Number(serviceId),
  };
}

/**
 * **自分の観られる局** (ライブの画面に出る局と同じ物差し: 出している局で、
 * 選局先のチャンネルが分かるもの)。復号できない局も、できない印つきで入れる
 * (相手に「あるが復号できない」と伝えるため。共通の判定では落ちる)
 */
export function localServices(): TogetherService[] {
  return orm()
    .select({ ...getTableColumns(services), channel: serviceChannel() })
    .from(services)
    .where(shownServices())
    .all()
    .filter((row) => row.channel !== null)
    .map((row) => ({
      type: row.type,
      networkId: row.network_id,
      serviceId: row.service_id,
      name: row.name,
      decodable: row.decodable,
    }));
}

/** 確立したリンク。再接続に使うトークンを含むので、設定の表に残す */
export interface TogetherLink {
  roomId: string;
  token: string;
  peerName: string;
  /** リンクの期限 (ms) */
  expiresAt: number;
}

const LINK_KEY = "together.link";
const NAME_KEY = "together.name";

/** 設定の表の控えをリンクとして読む。壊れていたら null */
export function parseLink(value: string | undefined): TogetherLink | null {
  if (value === undefined || value === "") return null;
  try {
    const raw = JSON.parse(value) as {
      roomId?: unknown;
      token?: unknown;
      peerName?: unknown;
      expiresAt?: unknown;
    };
    if (
      typeof raw.roomId !== "string" ||
      raw.roomId === "" ||
      typeof raw.token !== "string" ||
      raw.token === "" ||
      typeof raw.expiresAt !== "number"
    )
      return null;
    return {
      roomId: raw.roomId,
      token: raw.token,
      peerName: typeof raw.peerName === "string" ? raw.peerName : "",
      expiresAt: raw.expiresAt,
    };
  } catch {
    return null;
  }
}

/** API と画面へ出す失敗。`code` で HTTP の状態を決める */
export class TogetherError extends Error {
  constructor(
    readonly code:
      "linked" | "busy" | "code_invalid" | "too_many_attempts" | "relay",
    message: string,
  ) {
    super(message);
  }
}

/** 発行したコードの控え (中継が持つものと同じ期限) */
export interface PendingCode {
  code: string;
  /** コードの期限 (ms) */
  expiresAt: number;
  /** このコードでリンクしたときの寿命 (秒) */
  roomTtlSec: number;
}

/** 画面と API へ出す、いっしょに観るの状態 */
export interface TogetherView {
  /** 自分の表示名 (相手に出る名前) */
  name: string;
  /** 中継に繋がっているか */
  connected: boolean;
  linked: boolean;
  peerName: string | null;
  /** 相手の denpa がいま中継に繋がっているか */
  peerOnline: boolean;
  expiresAt: number | null;
  /** 共通の局の数。相手の一覧がまだ届いていなければ null */
  commonCount: number | null;
  pendingCode: PendingCode | null;
  /** 相手が最後に選んだ局と、追随したか */
  lastPeerTune: {
    key: ServiceKey;
    name: string | null;
    followed: boolean;
    at: number;
  } | null;
  /** 解除された理由などの知らせ (表示用) */
  notice: string;
}

let link: TogetherLink | null = null;
let linkLoaded = false;
let peerOnline = false;
let peerServices: TogetherService[] | null = null;
let common: Set<string> = new Set();
let pendingCode: PendingCode | null = null;
let codeTimer: ReturnType<typeof setTimeout> | null = null;
let expiryTimer: ReturnType<typeof setTimeout> | null = null;
let lastPeerTune: TogetherView["lastPeerTune"] = null;
let notice = "";
/** 最後に送った選局 (同じ局への連投を止める) */
let lastSentTune: { key: string; at: number } | null = null;

let socket: WebSocket | null = null;
let connecting = false;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectDelay = 1_000;
const RECONNECT_MAX = 30_000;
/** 中継の応答を待つ上限 (ms) */
const RELAY_WAIT = 10_000;
/** 同じ局の選局を送り直さない間 (ms)。同じ家の複数の画面が同じ局に合わせても 1 回だけ送る */
const TUNE_DEDUPE = 3_000;

interface HostWaiter {
  ttlSec: number;
  sent: boolean;
  resolve: (code: PendingCode) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}
interface JoinWaiter {
  code: string;
  sent: boolean;
  resolve: (view: TogetherView) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}
let hostWaiter: HostWaiter | null = null;
let joinWaiter: JoinWaiter | null = null;

/** いまのリンク。期限が過ぎていれば落として null (中継からの知らせを取りこぼしても残らない) */
function currentLink(): TogetherLink | null {
  if (!linkLoaded) {
    link = parseLink(stored(LINK_KEY));
    linkLoaded = true;
  }
  if (link !== null && link.expiresAt <= Date.now()) {
    finishLink("リンクの期限が切れたため、解除されました");
  }
  return link;
}

function saveLink(next: TogetherLink | null): void {
  link = next;
  linkLoaded = true;
  store(LINK_KEY, next === null ? "" : JSON.stringify(next));
}

/** リンクを落とす。理由は状態表示に出す */
function finishLink(why: string): void {
  if (expiryTimer !== null) clearTimeout(expiryTimer);
  expiryTimer = null;
  saveLink(null);
  peerOnline = false;
  peerServices = null;
  common = new Set();
  notice = why;
}

/** 状態が変わったことを画面へ知らせる (画面は読み直す) */
function emitState(): void {
  emit("together", { kind: "state" });
}

/** 自分の表示名。設定が無ければ機械の名前 */
export function togetherName(): string {
  const saved = stored(NAME_KEY);
  if (saved !== undefined && saved.trim() !== "") return saved.trim();
  return hostname().replace(/\..*$/, "") || "denpa";
}

/** 自分の表示名を残す (40 字まで。`agent-name` の上限と同じ) */
export function setTogetherName(name: string): string {
  store(NAME_KEY, name.trim().slice(0, 40));
  return togetherName();
}

export function togetherView(): TogetherView {
  const current = currentLink();
  return {
    name: togetherName(),
    connected: socket !== null && socket.readyState === WebSocket.OPEN,
    linked: current !== null,
    peerName: current?.peerName || null,
    peerOnline: current !== null && peerOnline,
    expiresAt: current?.expiresAt ?? null,
    commonCount:
      current === null ? null : peerServices === null ? null : common.size,
    pendingCode,
    lastPeerTune,
    notice,
  };
}

/** ライブの画面が最初に描くのに要る分 (共通の局の目印つき) */
export function togetherPageState(): {
  linked: boolean;
  peerName: string | null;
  expiresAt: number | null;
  common: string[];
} {
  const current = currentLink();
  return {
    linked: current !== null,
    peerName: current?.peerName || null,
    expiresAt: current?.expiresAt ?? null,
    common: current === null ? [] : [...common],
  };
}

// ---- 中継との接続 ----

function sendJson(value: Record<string, unknown>): boolean {
  if (socket === null || socket.readyState !== WebSocket.OPEN) return false;
  try {
    socket.send(JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/** 接続が要る状態か (リンクがある・コードの発行や参加の途中) */
function wantsConnection(): boolean {
  return (
    currentLink() !== null ||
    pendingCode !== null ||
    hostWaiter !== null ||
    joinWaiter !== null
  );
}

function ensureSocket(): void {
  if (socket !== null || connecting) return;
  connecting = true;
  let ws: WebSocket;
  try {
    ws = new WebSocket(config.togetherRelay);
  } catch {
    connecting = false;
    scheduleReconnect();
    return;
  }
  socket = ws;
  ws.onopen = () => {
    connecting = false;
    reconnectDelay = 1_000;
    const current = currentLink();
    if (current !== null)
      sendJson({ t: "resume", roomId: current.roomId, token: current.token });
    if (hostWaiter !== null && !hostWaiter.sent) {
      hostWaiter.sent = true;
      sendJson({ t: "host", name: togetherName(), ttlSec: hostWaiter.ttlSec });
    }
    if (joinWaiter !== null && !joinWaiter.sent) {
      joinWaiter.sent = true;
      sendJson({ t: "join", code: joinWaiter.code, name: togetherName() });
    }
    emitState();
  };
  ws.onmessage = (event) => onRelayMessage(event.data);
  ws.onclose = () => {
    if (socket === ws) socket = null;
    connecting = false;
    if (peerOnline) peerOnline = false;
    emitState();
    scheduleReconnect();
  };
  ws.onerror = () => {
    try {
      ws.close();
    } catch {
      // 閉じるのに失敗しても、onclose 側で片付く
    }
  };
}

function scheduleReconnect(): void {
  if (reconnectTimer !== null || !wantsConnection()) return;
  const delay = reconnectDelay;
  reconnectDelay = Math.min(RECONNECT_MAX, reconnectDelay * 2);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    ensureSocket();
  }, delay);
  reconnectTimer.unref?.();
}

/** 要らなくなったら切る (リンクもコードも無ければ常時接続しない) */
function closeSocketIfIdle(): void {
  if (wantsConnection() || socket === null) return;
  const ws = socket;
  socket = null;
  try {
    ws.close();
  } catch {
    // 既に閉じている
  }
}

/** 自分の局の一覧を相手へ送る (リンク中だけ) */
function sendServices(): void {
  if (currentLink() === null) return;
  sendJson({ t: "services", services: localServices() });
}

function recomputeCommon(): void {
  common =
    peerServices === null
      ? new Set()
      : commonKeys(localServices(), peerServices);
}

/** リンクの期限が来たら落とす目覚まし (中継も同じ頃に消すが、知らせを取りこぼす場合の保険) */
function armExpiry(): void {
  if (expiryTimer !== null) clearTimeout(expiryTimer);
  expiryTimer = null;
  const current = link;
  if (current === null) return;
  const wait = Math.max(0, current.expiresAt - Date.now()) + 500;
  expiryTimer = setTimeout(() => {
    expiryTimer = null;
    if (link !== null && link.roomId === current.roomId) {
      finishLink("リンクの期限が切れたため、解除されました");
      emitState();
      closeSocketIfIdle();
    }
  }, wait);
  expiryTimer.unref?.();
}

/** コードの期限が来たら発行を取り下げる */
function armCodeExpiry(code: PendingCode): void {
  if (codeTimer !== null) clearTimeout(codeTimer);
  codeTimer = setTimeout(
    () => {
      codeTimer = null;
      if (pendingCode?.code === code.code) {
        pendingCode = null;
        emitState();
        closeSocketIfIdle();
      }
    },
    Math.max(0, code.expiresAt - Date.now()) + 500,
  );
  codeTimer.unref?.();
}

function nameOf(
  list: readonly TogetherService[] | null,
  key: ServiceKey,
): string | null {
  if (list === null) return null;
  const found = list.find((s) => serviceKeyOf(s) === serviceKeyOf(key));
  return found === undefined || found.name === "" ? null : found.name;
}

/** 相手の選局を受けた。共通の局なら画面へ出して追随させ、そうでなければ表示だけ */
function onPeerTune(key: ServiceKey): void {
  const name = nameOf(peerServices, key) ?? nameOf(localServices(), key);
  if (common.has(serviceKeyOf(key))) {
    lastPeerTune = { key, name, followed: true, at: Date.now() };
    emit("together", { kind: "tune", key, name });
  } else {
    lastPeerTune = { key, name, followed: false, at: Date.now() };
    emit("together", { kind: "peer-tune", key, name, followed: false });
  }
}

/** 中継から来る知らせ (中身は信用しないので、欄ごとに確かめてから使う) */
interface RelayMessage {
  t?: unknown;
  code?: unknown;
  ttlSec?: unknown;
  roomTtlSec?: unknown;
  roomId?: unknown;
  token?: unknown;
  peerName?: unknown;
  expiresAt?: unknown;
  peerOnline?: unknown;
  reason?: unknown;
  error?: unknown;
  services?: unknown;
  key?: unknown;
}

function onRelayMessage(data: unknown): void {
  let m: RelayMessage;
  try {
    const parsed: unknown = JSON.parse(String(data));
    if (typeof parsed !== "object" || parsed === null) return;
    m = parsed as RelayMessage;
  } catch {
    return;
  }
  switch (m.t) {
    case "code": {
      const issued: PendingCode = {
        code: String(m.code ?? ""),
        expiresAt: Date.now() + Number(m.ttlSec ?? 600) * 1000,
        roomTtlSec: Number(m.roomTtlSec ?? 10_800),
      };
      if (issued.code === "") return;
      pendingCode = issued;
      armCodeExpiry(issued);
      if (hostWaiter !== null) {
        const waiter = hostWaiter;
        hostWaiter = null;
        clearTimeout(waiter.timer);
        waiter.resolve(issued);
      }
      emitState();
      return;
    }
    case "paired": {
      const next: TogetherLink = {
        roomId: String(m.roomId ?? ""),
        token: String(m.token ?? ""),
        peerName: String(m.peerName ?? ""),
        expiresAt: Number(m.expiresAt ?? 0),
      };
      if (next.roomId === "" || next.token === "") return;
      saveLink(next);
      pendingCode = null;
      if (codeTimer !== null) clearTimeout(codeTimer);
      codeTimer = null;
      peerOnline = true;
      peerServices = null;
      common = new Set();
      notice = "";
      armExpiry();
      if (joinWaiter !== null) {
        const waiter = joinWaiter;
        joinWaiter = null;
        clearTimeout(waiter.timer);
        waiter.resolve(togetherView());
      }
      sendServices();
      emitState();
      return;
    }
    case "resumed": {
      peerOnline = m.peerOnline === true;
      if (typeof m.expiresAt === "number" && link !== null) {
        saveLink({ ...link, expiresAt: m.expiresAt });
        armExpiry();
      }
      // 相手は再接続のたびに一覧を取り直す。こちらも送り直す (相手が落ちていた間に変わっているかもしれない)
      sendServices();
      emitState();
      return;
    }
    case "peer_online": {
      peerOnline = true;
      sendServices();
      emitState();
      return;
    }
    case "peer_offline": {
      peerOnline = false;
      emitState();
      return;
    }
    case "unlinked": {
      // 自分で解除したときは finishLink 済みで、リンクはもう無い (その場合は何もしない)
      if (currentLink() === null && pendingCode === null) return;
      finishLink(
        m.reason === "expired"
          ? "リンクの期限が切れたため、解除されました"
          : "相手がリンクを解除しました",
      );
      emitState();
      closeSocketIfIdle();
      return;
    }
    case "error": {
      const code = String(m.error ?? "");
      if (
        joinWaiter !== null &&
        (code === "code_invalid" ||
          code === "too_many_attempts" ||
          code === "already_paired")
      ) {
        const waiter = joinWaiter;
        joinWaiter = null;
        clearTimeout(waiter.timer);
        waiter.reject(
          code === "too_many_attempts"
            ? new TogetherError(
                "too_many_attempts",
                "コードの入力が続けて間違ったため、しばらく参加できません",
              )
            : new TogetherError(
                "code_invalid",
                "コードが違うか、期限が切れています",
              ),
        );
        closeSocketIfIdle();
        return;
      }
      if (hostWaiter !== null) {
        const waiter = hostWaiter;
        hostWaiter = null;
        clearTimeout(waiter.timer);
        waiter.reject(
          new TogetherError(
            "relay",
            "中継サーバがコードを発行できませんでした",
          ),
        );
        closeSocketIfIdle();
        return;
      }
      // 再接続を断られた = リンクは中継に無い。手元の控えも落とす
      if (
        currentLink() !== null &&
        (code === "room_not_found" ||
          code === "room_expired" ||
          code === "token_invalid")
      ) {
        finishLink("中継のリンクが失われたため、解除されました");
        emitState();
        closeSocketIfIdle();
      }
      return;
    }
    case "services": {
      peerServices = parseServiceList(m.services);
      recomputeCommon();
      emitState();
      return;
    }
    case "tune": {
      const key = parseServiceKey(m.key);
      if (key !== null && currentLink() !== null) onPeerTune(key);
      return;
    }
    default:
      return;
  }
}

// ---- 画面と API からの操作 ----

/**
 * **コードを発行する。** 中継からの返事を待って返す。既にリンクしていたら断る。
 * 発行したコードは相手が参加するまで (10 分) 接続を保つ
 */
export function requestHost(ttlSec: number): Promise<PendingCode> {
  if (currentLink() !== null)
    return Promise.reject(
      new TogetherError("linked", "既にリンクしています。先に解除してください"),
    );
  if (hostWaiter !== null)
    return Promise.reject(
      new TogetherError("busy", "コードの発行が進んでいます"),
    );
  return new Promise<PendingCode>((resolve, reject) => {
    const waiter: HostWaiter = {
      ttlSec,
      sent: false,
      resolve,
      reject,
      timer: setTimeout(() => {
        if (hostWaiter === waiter) hostWaiter = null;
        reject(
          new TogetherError("relay", "中継サーバから応答がありませんでした"),
        );
        closeSocketIfIdle();
      }, RELAY_WAIT),
    };
    waiter.timer.unref?.();
    hostWaiter = waiter;
    ensureSocket();
    if (socket !== null && socket.readyState === WebSocket.OPEN) {
      waiter.sent = true;
      sendJson({ t: "host", name: togetherName(), ttlSec });
    }
  });
}

/** **コードで参加する。** ペアリングが成立するまで待って、状態を返す */
export function requestJoin(code: string): Promise<TogetherView> {
  if (currentLink() !== null)
    return Promise.reject(
      new TogetherError("linked", "既にリンクしています。先に解除してください"),
    );
  if (joinWaiter !== null)
    return Promise.reject(
      new TogetherError("busy", "参加の処理が進んでいます"),
    );
  return new Promise<TogetherView>((resolve, reject) => {
    const waiter: JoinWaiter = {
      code,
      sent: false,
      resolve,
      reject,
      timer: setTimeout(() => {
        if (joinWaiter === waiter) joinWaiter = null;
        reject(
          new TogetherError("relay", "中継サーバから応答がありませんでした"),
        );
        closeSocketIfIdle();
      }, RELAY_WAIT),
    };
    waiter.timer.unref?.();
    joinWaiter = waiter;
    ensureSocket();
    if (socket !== null && socket.readyState === WebSocket.OPEN) {
      waiter.sent = true;
      sendJson({ t: "join", code, name: togetherName() });
    }
  });
}

/** **リンクを解除する。** 中継へ知らせ、手元もその場で落とす (返事を待たない) */
export function requestUnlink(): void {
  const had = currentLink() !== null || pendingCode !== null;
  if (currentLink() !== null) sendJson({ t: "unlink" });
  if (pendingCode !== null) {
    // 発行したコードも取り下げる (接続を切れば中継側の控えも消える)
    pendingCode = null;
    if (codeTimer !== null) clearTimeout(codeTimer);
    codeTimer = null;
  }
  if (had) {
    finishLink("リンクを解除しました");
    emitState();
  }
  closeSocketIfIdle();
}

/**
 * **自分の画面の選局を知らせる** (`live.ts` の `attend` が選局のたびに呼ぶ)。
 *
 * - 相手由来の選局 (`via` が付いている) は送り返さない (ループ防止)
 * - 共通でない局は送らない (リンク中は選べない局。画面側の無効化と合わせて二重に止める)
 * - 停止は知らせない (呼ぶのは選局のときだけ)
 */
export function noteLocalTune(key: ServiceKey, via?: string): void {
  if (via === "together") return;
  if (currentLink() === null || !peerOnline) return;
  const mark = serviceKeyOf(key);
  if (!common.has(mark)) return;
  const at = Date.now();
  if (
    lastSentTune !== null &&
    lastSentTune.key === mark &&
    at - lastSentTune.at < TUNE_DEDUPE
  )
    return;
  lastSentTune = { key: mark, at };
  sendJson({ t: "tune", key });
}

/**
 * 起動時に呼ぶ (`runtime.start`)。残っているリンクがあれば繋ぎ直し、
 * 局の一覧が変わるたびに相手へ送り直すよう購読する
 */
export function startTogether(): void {
  subscribe((event) => {
    if (event !== "services") return;
    // 自分の局の一覧が変わった。共通の組み直しと、相手への送り直し
    recomputeCommon();
    sendServices();
  });
  if (currentLink() !== null) {
    armExpiry();
    ensureSocket();
  }
}
