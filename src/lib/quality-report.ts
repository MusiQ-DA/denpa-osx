import { resolve } from "$app/paths";

import { browserAndOs } from "./issue-report";
import { onPlaybackRecorded } from "./playback-log";

/**
 * **画質が下がった・保てなかったことをサーバへ送る** (フォーク独自拡張6)。
 *
 * 端末に覚える再生の記録 (`playback-log.ts`) は、その端末でしか読めない。視聴マシンと
 * サーバが別の機械の構成では、サーバ側の様子 (エンコーダ・信号) と並べて見るために
 * サーバにも残す。送るのは、段を下げた・保てなかった判断 (上げた `restored` は送らない) と、
 * 選局ごとの区切り (`sendQualitySummary`。ライブの画面が数えたコマ落ち・詰まり)。
 * **視聴マシン側の指標だけを送る** (受け取りの速さ・バッファ・コマ落ち・デコードの遅れ)。
 * エンコーダや信号はサーバが受け取るときに足す (`server/quality.ts`)。
 * 送れなくても再生には何も影響しない (成否は見ない)
 */

/** 視聴マシンの名前 (ブラウザと OS。報告の「端末」の表し方に合わせる) */
function deviceLabel(): string {
  if (typeof navigator === "undefined") return "";
  const { browser, os } = browserAndOs(navigator.userAgent);
  return [browser, os].filter((part) => part !== null).join("・");
}

function post(body: Record<string, unknown>): void {
  try {
    void fetch(resolve("api/playback/quality"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // 送れなければ諦める (再生は止めない)
  }
}

/**
 * 段の判断の送信を差す。`context` は送る時点の局 (ライブだけ。録画は null)。
 * プレイヤーが作られるときに 1 回呼ぶ
 */
export function installQualityReporter(
  context: () => { serviceId: number | null },
): void {
  onPlaybackRecorded((event) => {
    if (event.reason === "restored") return;
    post({
      kind: "step",
      at: event.at,
      device: deviceLabel(),
      screen: event.screen,
      serviceId: context().serviceId,
      reason: event.reason,
      from: event.from,
      to: event.to,
      note: event.note,
      codec: event.codec,
      throughput: event.throughput,
      need: event.need,
      capacity: event.capacity,
      speed: event.speed,
      ahead: event.ahead,
      manual: event.manual,
    });
  });
}

/** 選局ごとの区切り (ライブの画面が数える。捨てたコマ・出したコマ・詰まった回数) */
export interface QualitySummary {
  at: number;
  screen: "live" | "chase" | "watch";
  serviceId: number | null;
  /** 捨てたコマ (`getVideoPlaybackQuality`)。数えられなければ null */
  dropped: number | null;
  /** 出したコマ。数えられなければ null */
  totalFrames: number | null;
  /** 詰まった (バッファが空になった) 回数 */
  stalls: number | null;
  /** 観ていた長さ (ms) */
  durationMs: number;
}

/** 区切りを 1 件送る */
export function sendQualitySummary(summary: QualitySummary): void {
  post({ kind: "summary", device: deviceLabel(), ...summary });
}
