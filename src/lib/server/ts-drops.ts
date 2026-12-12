import { createReadStream } from "node:fs";

import type { DropStats } from "../types";

/**
 * **TS のドロップを数える** (フォークの独自拡張)。
 *
 * 録画中に書くそばから数える経路 (`recorder.ts`) と、保存済みの TS をあとから
 * 検査する経路 (`ts-drop-check.ts`) の両方が、この 1 つの実装を使う。
 * 数え方が 2 つあると、同じ録画で違う数が出るため
 *
 * 数え方:
 * - PID ごとに直前の連続性カウンタ (CC) を持ち、次に来るはずの値と比べる。
 *   飛んでいれば不連続 1 回として、その幅を欠けたパケットの推定数に足す
 * - null パケット (PID 0x1FFF) は数えない。放送局が帯域を埋めるためのもので、
 *   CC が飛んでも受信の欠けではない
 * - ペイロードの無いパケット (adaptation field だけ) は CC が進まないので数えない
 * - discontinuity_indicator が立ったパケットは、送り側が不連続を宣言している
 *   (局の切り替えなど) ので欠けに数えず、そこから数え直す
 * - 同じ CC がもう一度来たものは重複なので欠けに数えない
 */

const PACKET = 188;
const SYNC = 0x47;
const NULL_PID = 0x1fff;

export class TsDropTracker {
  /** PID ごとの直前の CC。まだ見ていない PID は入らない */
  #prev = new Map<number, number>();
  #events = 0;
  #lost = 0;
  #packets = 0;
  /** パケットの途中で切れた入力の残り。次の `feed` の先頭に足す */
  #rest: Uint8Array = new Uint8Array(0);

  feed(chunk: Uint8Array): void {
    let data = chunk;
    if (this.#rest.length > 0) {
      data = new Uint8Array(this.#rest.length + chunk.length);
      data.set(this.#rest);
      data.set(chunk, this.#rest.length);
      this.#rest = new Uint8Array(0);
    }
    let at = 0;
    // 同期バイトに合わない位置は 1 バイトずつずらして探す (途中で切れた入力の続き)
    while (at + PACKET <= data.length) {
      if (data[at] !== SYNC) {
        at++;
        continue;
      }
      this.#packet(data, at);
      at += PACKET;
    }
    // 余りは次の入力と合わせて 1 パケットにする
    if (at < data.length) this.#rest = data.slice(at);
  }

  #packet(data: Uint8Array, at: number): void {
    const pid = ((data[at + 1]! & 0x1f) << 8) | data[at + 2]!;
    if (pid === NULL_PID) return;
    const afc = (data[at + 3]! >> 4) & 0x3;
    // ペイロードが無い (adaptation field だけ・予約値) ものは CC が進まない
    if (afc !== 1 && afc !== 3) return;
    const cc = data[at + 3]! & 0x0f;
    // adaptation field があり、不連続の印が立っていれば欠けに数えず数え直す
    if (afc === 3) {
      const length = data[at + 4]!;
      if (length >= 1 && (data[at + 5]! & 0x80) !== 0) {
        this.#prev.set(pid, cc);
        this.#packets++;
        return;
      }
    }
    const prev = this.#prev.get(pid);
    this.#packets++;
    this.#prev.set(pid, cc);
    if (prev === undefined) return;
    const expected = (prev + 1) & 0x0f;
    if (cc === expected || cc === prev) return;
    this.#events++;
    this.#lost += (cc - expected + 16) & 0x0f;
  }

  /** ここまでの数。録画の途中でも読める */
  result(): DropStats {
    return { events: this.#events, lost: this.#lost, packets: this.#packets };
  }
}

/** 保存済みの TS を先頭から読んで数える。大きいファイルでも少しずつ読む */
export async function inspectTsFile(path: string): Promise<DropStats> {
  const tracker = new TsDropTracker();
  for await (const chunk of createReadStream(path)) {
    tracker.feed(chunk as Uint8Array);
  }
  return tracker.result();
}

/** 2 つの結果を足す (録画が再開をまたいだとき、区間ごとの数を合計する) */
export function addDropStats(a: DropStats, b: DropStats): DropStats {
  return {
    events: a.events + b.events,
    lost: a.lost + b.lost,
    packets: a.packets + b.packets,
  };
}
