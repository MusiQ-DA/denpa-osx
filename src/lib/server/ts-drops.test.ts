import { describe, expect, test } from "bun:test";

import { addDropStats, TsDropTracker } from "./ts-drops";

/** 1 パケットを作る。af は adaptation field control (1 = ペイロードだけ、2 = adaptation だけ、3 = 両方) */
function packet(
  pid: number,
  cc: number,
  af = 1,
  discontinuity = false,
): Uint8Array {
  const out = new Uint8Array(188);
  out[0] = 0x47;
  out[1] = (pid >> 8) & 0x1f;
  out[2] = pid & 0xff;
  out[3] = (af << 4) | cc;
  if (af === 3) {
    out[4] = 1;
    out[5] = discontinuity ? 0x80 : 0;
  }
  return out;
}

function feedAll(tracker: TsDropTracker, packets: Uint8Array[]): void {
  const all = new Uint8Array(packets.length * 188);
  packets.forEach((p, i) => all.set(p, i * 188));
  tracker.feed(all);
}

describe("TsDropTracker", () => {
  test("連続していればドロップは無い", () => {
    const t = new TsDropTracker();
    feedAll(t, [packet(100, 0), packet(100, 1), packet(100, 2)]);
    expect(t.result()).toEqual({ events: 0, lost: 0, packets: 3 });
  });

  test("飛んだ幅を欠けたパケットに数える", () => {
    const t = new TsDropTracker();
    feedAll(t, [packet(100, 0), packet(100, 3), packet(100, 4)]);
    expect(t.result()).toEqual({ events: 1, lost: 2, packets: 3 });
  });

  test("PID ごとに数える", () => {
    const t = new TsDropTracker();
    feedAll(t, [
      packet(100, 0),
      packet(200, 0),
      packet(100, 1),
      packet(200, 5),
    ]);
    expect(t.result()).toEqual({ events: 1, lost: 4, packets: 4 });
  });

  test("null パケットとペイロードの無いパケットは数えない", () => {
    const t = new TsDropTracker();
    feedAll(t, [
      packet(0x1fff, 0),
      packet(0x1fff, 7),
      packet(100, 0, 2),
      packet(100, 0),
      packet(100, 1),
    ]);
    expect(t.result()).toEqual({ events: 0, lost: 0, packets: 2 });
  });

  test("重複は欠けに数えない", () => {
    const t = new TsDropTracker();
    feedAll(t, [packet(100, 0), packet(100, 0), packet(100, 1)]);
    expect(t.result()).toEqual({ events: 0, lost: 0, packets: 3 });
  });

  test("不連続の印が立ったパケットは欠けに数えず、そこから数え直す", () => {
    const t = new TsDropTracker();
    feedAll(t, [packet(100, 0), packet(100, 9, 3, true), packet(100, 10)]);
    expect(t.result()).toEqual({ events: 0, lost: 0, packets: 3 });
  });

  test("パケットの途中で切れた入力を次の入力と合わせる", () => {
    const t = new TsDropTracker();
    const all = new Uint8Array(188 * 2);
    all.set(packet(100, 0), 0);
    all.set(packet(100, 2), 188);
    t.feed(all.slice(0, 100));
    t.feed(all.slice(100));
    expect(t.result()).toEqual({ events: 1, lost: 1, packets: 2 });
  });

  test("CC が 15 から 0 へ回るのは連続", () => {
    const t = new TsDropTracker();
    feedAll(t, [packet(100, 15), packet(100, 0), packet(100, 1)]);
    expect(t.result()).toEqual({ events: 0, lost: 0, packets: 3 });
  });
});

describe("addDropStats", () => {
  test("区間ごとの数を足す", () => {
    expect(
      addDropStats(
        { events: 1, lost: 2, packets: 10 },
        { events: 3, lost: 4, packets: 20 },
      ),
    ).toEqual({ events: 4, lost: 6, packets: 30 });
  });
});
