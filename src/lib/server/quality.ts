import { desc, lt, notInArray } from "drizzle-orm";

import { orm } from "./db";
import { qualityEvents } from "./schema";

/**
 * **ライブ視聴で画質が下がった・保てなかった記録** (フォーク独自拡張6。`quality_events`)。
 *
 * 視聴マシン (再生する端末) が送ってきた報告を残す。報告は 2 種類:
 * - `step`: 段を下げた・保てなかった判断 (`adapt.ts` の `RungAdapter` が端末に覚えるものと同じ中身)
 * - `summary`: 選局ごとの区切り (捨てたコマ・出したコマ・詰まった回数・観ていた長さ)
 *
 * ライブの報告には、受け取ったときにサーバ側の様子 (その局のセッションが実際に使っている
 * エンコーダ・ハードウェアかソフトウェアか・エンコードの速さ・チューナーの C/N) を足す。
 * **視聴マシン側の指標 (受け取りの速さ・バッファ・コマ落ち・デコードの遅れ) と、サーバ側の
 * 指標 (エンコード・信号) と、その間の回線 (測った回線の速さ) を分けて残す** ので、
 * 設定の「その他」→「画質の低下」で、どこが要因か切り分けられる
 */

/** 残す行の上限。新しい順にこれを越えたぶんを消す */
export const QUALITY_KEEP = 1000;

/** 残す日数。これより古い行を消す */
export const QUALITY_DAYS = 90;

/** 段の判断の理由 (`adapt.ts` の `AdaptReason` から、上げた `restored` を除く) */
const REASONS = new Set(["slow", "decode", "encode", "pinned", "source"]);
const STEPS = new Set(["0", "1", "2", "3", "audio"]);
const SCREENS = new Set(["live", "chase", "watch"]);

/** 確かめたあとの報告 */
interface QualityReport {
  at: number;
  kind: "step" | "summary";
  device: string;
  screen: string | null;
  serviceId: number | null;
  reason: string | null;
  fromStep: string | null;
  toStep: string | null;
  note: string | null;
  codec: string | null;
  throughput: number | null;
  need: number | null;
  capacity: number | null;
  speed: number | null;
  ahead: number | null;
  manual: boolean | null;
  dropped: number | null;
  totalFrames: number | null;
  stalls: number | null;
  durationMs: number | null;
}

const numberOrNull = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

const intOrNull = (value: unknown): number | null => {
  const n = numberOrNull(value);
  return n === null || n < 0 ? null : Math.round(n);
};

const stepOrNull = (value: unknown): string | null => {
  if (typeof value === "number" && Number.isInteger(value))
    return STEPS.has(String(value)) ? String(value) : null;
  return typeof value === "string" && STEPS.has(value) ? value : null;
};

const shortText = (value: unknown, most: number): string | null =>
  typeof value === "string" ? value.slice(0, most) : null;

/** 形式を確かめて読む。違えば理由を返す */
function parse(data: unknown): QualityReport | string {
  if (typeof data !== "object" || data === null) return "中身がありません";
  const e = data as Record<string, unknown>;
  const kind = e["kind"];
  if (kind !== "step" && kind !== "summary") return "kind が違います";
  const at = numberOrNull(e["at"]);
  if (at === null) return "at が数ではありません";
  const base: QualityReport = {
    at,
    kind,
    device: shortText(e["device"], 200) ?? "",
    screen:
      typeof e["screen"] === "string" && SCREENS.has(e["screen"])
        ? e["screen"]
        : null,
    serviceId: intOrNull(e["serviceId"]),
    reason: null,
    fromStep: null,
    toStep: null,
    note: null,
    codec: null,
    throughput: null,
    need: null,
    capacity: null,
    speed: null,
    ahead: null,
    manual: null,
    dropped: null,
    totalFrames: null,
    stalls: null,
    durationMs: null,
  };
  if (kind === "step") {
    if (typeof e["reason"] !== "string" || !REASONS.has(e["reason"]))
      return "reason が違います";
    base.reason = e["reason"];
    base.fromStep = stepOrNull(e["from"]);
    base.toStep = stepOrNull(e["to"]);
    if (base.fromStep === null || base.toStep === null) return "段が違います";
    base.note = shortText(e["note"], 500);
    base.codec = shortText(e["codec"], 32);
    base.throughput = intOrNull(e["throughput"]);
    base.need = intOrNull(e["need"]);
    base.capacity = intOrNull(e["capacity"]);
    base.speed = numberOrNull(e["speed"]);
    base.ahead = numberOrNull(e["ahead"]);
    base.manual = typeof e["manual"] === "boolean" ? e["manual"] : null;
    return base;
  }
  base.dropped = intOrNull(e["dropped"]);
  base.totalFrames = intOrNull(e["totalFrames"]);
  base.stalls = intOrNull(e["stalls"]);
  base.durationMs = intOrNull(e["durationMs"]);
  return base;
}

/** サーバ側の様子 (受け取ったときに写す) */
interface ServerFacts {
  encoder: string | null;
  hardware: number | null;
  encodeSpeed: number | null;
  signalCn: number | null;
  signalUnit: string | null;
  signalLocked: number | null;
  strengthDbm: number | null;
}

/** ライブの報告に、サーバ側の様子 (エンコーダ・速さ・信号) を足す。取れなければ空のまま */
async function enrich(report: QualityReport): Promise<ServerFacts> {
  const empty: ServerFacts = {
    encoder: null,
    hardware: null,
    encodeSpeed: null,
    signalCn: null,
    signalUnit: null,
    signalLocked: null,
    strengthDbm: null,
  };
  if (report.screen !== "live" || report.serviceId === null) return empty;
  try {
    // ライブの様子とチューナーは、要るときだけ読む (このモジュールの単体テストに
    // ライブの大きなモジュールを引き込まないため)
    const { liveEncodeFacts } = await import("./live");
    const { getTuners } = await import("./tuner");
    const rung =
      report.toStep !== null && report.toStep !== "audio"
        ? Number(report.toStep)
        : null;
    const facts = liveEncodeFacts(report.serviceId, rung, report.at);
    if (facts === null) return empty;
    const out: ServerFacts = {
      ...empty,
      encoder: facts.encoder,
      hardware: facts.hardware === null ? null : facts.hardware ? 1 : 0,
      encodeSpeed: facts.speed,
    };
    if (facts.agent !== null && facts.tunerIndex !== null) {
      const tuner = (await getTuners()).find(
        (t) => t.agent === facts.agent && t.index === facts.tunerIndex,
      );
      if (tuner?.signal) {
        out.signalCn = tuner.signal.cn;
        out.signalUnit = tuner.signal.unit;
        out.signalLocked = tuner.signal.locked ? 1 : 0;
        out.strengthDbm = tuner.signal.strengthDbm ?? null;
      }
    }
    return out;
  } catch {
    return empty;
  }
}

/**
 * 1 件残す。残せたら true。形式が違う・書けないときは記録に出して false (再生は止めない)。
 * 端末の時計は信じすぎない。1 日より離れていれば受け取った時刻にする (`clips` と同じ)
 */
export async function recordQualityReport(
  data: unknown,
  now = Date.now(),
): Promise<boolean> {
  const report = parse(data);
  if (typeof report === "string") {
    console.warn(`[quality] 画質の報告の形式が違います (${report})`);
    return false;
  }
  if (Math.abs(report.at - now) > 24 * 60 * 60_000) report.at = now;
  const server = await enrich(report);
  try {
    orm()
      .insert(qualityEvents)
      .values({
        at: report.at,
        kind: report.kind,
        device: report.device,
        screen: report.screen,
        service_id: report.serviceId,
        reason: report.reason,
        from_step: report.fromStep,
        to_step: report.toStep,
        note: report.note,
        codec: report.codec,
        throughput: report.throughput,
        need: report.need,
        capacity: report.capacity,
        speed: report.speed,
        ahead: report.ahead,
        manual: report.manual === null ? null : report.manual ? 1 : 0,
        dropped: report.dropped,
        total_frames: report.totalFrames,
        stalls: report.stalls,
        duration_ms: report.durationMs,
        encoder: server.encoder,
        hardware: server.hardware,
        encode_speed: server.encodeSpeed,
        signal_cn: server.signalCn,
        signal_unit: server.signalUnit,
        signal_locked: server.signalLocked,
        strength_dbm: server.strengthDbm,
      })
      .run();
    pruneQualityEvents(now);
    return true;
  } catch (error) {
    console.warn(
      `[quality] 画質の報告を DB に残せませんでした: ${String(error)}`,
    );
    return false;
  }
}

/** 古い行と、上限を越えた行を消す */
export function pruneQualityEvents(now: number, keep = QUALITY_KEEP): void {
  const db = orm();
  db.delete(qualityEvents)
    .where(lt(qualityEvents.at, now - QUALITY_DAYS * 86_400_000))
    .run();
  const ids = db
    .select({ id: qualityEvents.id })
    .from(qualityEvents)
    .orderBy(desc(qualityEvents.at), desc(qualityEvents.id))
    .limit(keep)
    .all()
    .map((row) => row.id);
  if (ids.length < keep) return;
  db.delete(qualityEvents).where(notInArray(qualityEvents.id, ids)).run();
}

/** 設定の「画質の低下」に出す 1 件 */
export interface QualityEventView {
  id: number;
  at: number;
  kind: string;
  device: string;
  screen: string | null;
  serviceId: number | null;
  reason: string | null;
  fromStep: string | null;
  toStep: string | null;
  note: string | null;
  codec: string | null;
  throughput: number | null;
  need: number | null;
  capacity: number | null;
  speed: number | null;
  ahead: number | null;
  manual: boolean | null;
  dropped: number | null;
  totalFrames: number | null;
  stalls: number | null;
  durationMs: number | null;
  encoder: string | null;
  hardware: boolean | null;
  encodeSpeed: number | null;
  signalCn: number | null;
  signalUnit: string | null;
  signalLocked: boolean | null;
  strengthDbm: number | null;
}

/** 新しいほうから `limit` 件 (画面の並びそのまま) */
export function recentQualityEvents(limit = 50): QualityEventView[] {
  try {
    return orm()
      .select()
      .from(qualityEvents)
      .orderBy(desc(qualityEvents.at), desc(qualityEvents.id))
      .limit(limit)
      .all()
      .map((row) => ({
        id: row.id,
        at: row.at,
        kind: row.kind,
        device: row.device,
        screen: row.screen,
        serviceId: row.service_id,
        reason: row.reason,
        fromStep: row.from_step,
        toStep: row.to_step,
        note: row.note,
        codec: row.codec,
        throughput: row.throughput,
        need: row.need,
        capacity: row.capacity,
        speed: row.speed,
        ahead: row.ahead,
        manual: row.manual === null ? null : row.manual === 1,
        dropped: row.dropped,
        totalFrames: row.total_frames,
        stalls: row.stalls,
        durationMs: row.duration_ms,
        encoder: row.encoder,
        hardware: row.hardware === null ? null : row.hardware === 1,
        encodeSpeed: row.encode_speed,
        signalCn: row.signal_cn,
        signalUnit: row.signal_unit,
        signalLocked:
          row.signal_locked === null ? null : row.signal_locked === 1,
        strengthDbm: row.strength_dbm,
      }));
  } catch {
    return [];
  }
}
