import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { config } from "./config";

const dir = mkdtempSync(join(tmpdir(), "denpa-quality-"));
const original = config.dbPath;
config.dbPath = join(dir, "denpa.db");

const { orm } = await import("./db");
const { qualityEvents } = await import("./schema");
const {
  pruneQualityEvents,
  QUALITY_DAYS,
  recentQualityEvents,
  recordQualityReport,
} = await import("./quality");

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 12, 0);

const step = (over: Record<string, unknown> = {}) => ({
  kind: "step",
  at: NOW - 5000,
  device: "Safari・iOS",
  screen: "live",
  serviceId: 12,
  reason: "slow",
  from: 0,
  to: 1,
  note: "回線が細いため、720p に下げました",
  codec: "h264",
  throughput: 3_200_000,
  need: 10_500_000,
  capacity: null,
  speed: 1,
  ahead: 0.4,
  manual: false,
  ...over,
});

function rows() {
  return orm().select().from(qualityEvents).orderBy(qualityEvents.at).all();
}

afterAll(() => {
  config.dbPath = original;
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  orm().delete(qualityEvents).run();
});

describe("画質の報告を残す", () => {
  test("段の判断を、視聴マシン側の指標と一緒に残す", async () => {
    expect(await recordQualityReport(step(), NOW)).toBe(true);
    const [row] = rows();
    expect(row?.kind).toBe("step");
    expect(row?.device).toBe("Safari・iOS");
    expect(row?.screen).toBe("live");
    expect(row?.service_id).toBe(12);
    expect(row?.reason).toBe("slow");
    expect(row?.from_step).toBe("0");
    expect(row?.to_step).toBe("1");
    expect(row?.throughput).toBe(3_200_000);
    expect(row?.need).toBe(10_500_000);
    expect(row?.manual).toBe(0);
    // ライブのセッションが無いので、サーバ側の様子は空のまま
    expect(row?.encoder).toBeNull();
    expect(row?.hardware).toBeNull();
    expect(row?.signal_cn).toBeNull();
  });

  test("選局の区切り (コマ落ち・詰まり) を残す", async () => {
    expect(
      await recordQualityReport(
        {
          kind: "summary",
          at: NOW - 1000,
          device: "Chrome・Windows",
          screen: "live",
          serviceId: 12,
          dropped: 34,
          totalFrames: 43_200,
          stalls: 2,
          durationMs: 720_000,
        },
        NOW,
      ),
    ).toBe(true);
    const [view] = recentQualityEvents();
    expect(view?.kind).toBe("summary");
    expect(view?.dropped).toBe(34);
    expect(view?.totalFrames).toBe(43_200);
    expect(view?.stalls).toBe(2);
    expect(view?.durationMs).toBe(720_000);
  });

  test("形式が違うものは残さない", async () => {
    expect(await recordQualityReport(null, NOW)).toBe(false);
    expect(await recordQualityReport({ kind: "step" }, NOW)).toBe(false);
    // 上げた判断 (restored) は報告の対象ではない
    expect(await recordQualityReport(step({ reason: "restored" }), NOW)).toBe(
      false,
    );
    expect(await recordQualityReport(step({ to: 9 }), NOW)).toBe(false);
    expect(await recordQualityReport(step({ at: "now" }), NOW)).toBe(false);
    expect(rows()).toHaveLength(0);
  });

  test("端末の時計が 1 日より離れていれば、受け取った時刻にする", async () => {
    expect(await recordQualityReport(step({ at: NOW - 2 * DAY }), NOW)).toBe(
      true,
    );
    expect(rows()[0]?.at).toBe(NOW);
  });

  test("古い行は消し、上限を越えたら新しい順に残す", () => {
    // 24 時間より離れた時刻は受け取り時刻に直されるので、古い行は直接入れて確かめる
    const put = (at: number) =>
      orm()
        .insert(qualityEvents)
        .values({ at, kind: "step", device: "" })
        .run();
    put(NOW - (QUALITY_DAYS + 1) * DAY);
    put(NOW - 4000);
    put(NOW - 3000);
    put(NOW - 2000);
    pruneQualityEvents(NOW);
    expect(rows().map((row) => row.at)).toEqual([
      NOW - 4000,
      NOW - 3000,
      NOW - 2000,
    ]);
    pruneQualityEvents(NOW, 2);
    expect(rows().map((row) => row.at)).toEqual([NOW - 3000, NOW - 2000]);
  });
});
