import { describe, expect, test } from "bun:test";

import {
  BROADCAST_HEVC_VIDEO,
  broadcastHevcPlayable,
  broadcastHevcVideo,
} from "./hevc-4k";
import { BROADCAST_HEVC } from "./live";

/** 8K の局が名乗る型 (実物の SPS は Main 10・Level 6.1) */
const BROADCAST_HEVC_8K = 'video/mp4; codecs="hvc1.2.4.L183.B0,mp4a.40.2"';

/** **4K の局の放送の HEVC を再生できるか** (`broadcastHevcPlayable`)。MSE と、放送の値を渡した `decodingInfo` の両方で決める */
describe("4K の HEVC を再生できるか", () => {
  const asked: unknown[] = [];
  const probe = (mse: boolean, decode?: boolean | "throw") => ({
    isTypeSupported: (type: string) => mse && type === BROADCAST_HEVC,
    ...(decode === undefined
      ? {}
      : {
          decodingInfo: async (config: unknown) => {
            asked.push(config);
            if (decode === "throw") throw new Error("decodingInfo が失敗した");
            return { supported: decode };
          },
        }),
  });

  test("MSE が受け取れなければ再生できない (decodingInfo は呼ばない)", async () => {
    asked.length = 0;
    expect(await broadcastHevcPlayable(probe(false, true))).toBe(false);
    expect(asked).toHaveLength(0);
  });

  test("受け取れても、放送の値 (2160p・59.94 コマ・HLG・BT.2020) でデコードできなければ再生できない", async () => {
    asked.length = 0;
    expect(await broadcastHevcPlayable(probe(true, false))).toBe(false);
    expect(asked).toEqual([
      { type: "media-source", video: BROADCAST_HEVC_VIDEO },
    ]);
    expect(BROADCAST_HEVC_VIDEO).toMatchObject({
      width: 3840,
      height: 2160,
      transferFunction: "hlg",
      colorGamut: "rec2020",
    });
    expect(await broadcastHevcPlayable(probe(true, true))).toBe(true);
  });

  test("decodingInfo が無ければ MSE だけで決め、例外を投げたら再生できないとみなす", async () => {
    expect(await broadcastHevcPlayable(probe(true))).toBe(true);
    expect(await broadcastHevcPlayable(probe(true, "throw"))).toBe(false);
  });

  test("8K の局は、8K の値 (4320p・59.94 コマ・85 Mbit/s) で調べる", async () => {
    asked.length = 0;
    const probe8k = {
      isTypeSupported: (type: string) => type === BROADCAST_HEVC_8K,
      decodingInfo: async (config: unknown) => {
        asked.push(config);
        return { supported: true };
      },
    };
    expect(await broadcastHevcPlayable(probe8k, BROADCAST_HEVC_8K)).toBe(true);
    expect(asked).toEqual([
      {
        type: "media-source",
        video: {
          contentType: 'video/mp4; codecs="hvc1.2.4.L183.B0"',
          width: 7680,
          height: 4320,
          framerate: 60000 / 1001,
          bitrate: 85_000_000,
          transferFunction: "hlg",
          colorGamut: "rec2020",
        },
      },
    ]);
    // 4K の局の値は今までどおり
    expect(broadcastHevcVideo(BROADCAST_HEVC)).toEqual(BROADCAST_HEVC_VIDEO);
    expect(broadcastHevcVideo(BROADCAST_HEVC_8K)).toMatchObject({
      width: 7680,
      height: 4320,
    });
  });

  test("decodingInfo には映像だけの型を渡す (音声の codec が入っていると、Chrome はデコードできても違うと答える)", async () => {
    // 実機の Chrome の答え方を真似た相手: video の contentType に音声 (mp4a) が入っていると supported を返さない
    const chromeLike = {
      isTypeSupported: (type: string) =>
        type === BROADCAST_HEVC || type === BROADCAST_HEVC_8K,
      decodingInfo: async (config: { video: { contentType: string } }) => ({
        supported: !config.video.contentType.includes("mp4a"),
      }),
    };
    expect(await broadcastHevcPlayable(chromeLike)).toBe(true);
    expect(await broadcastHevcPlayable(chromeLike, BROADCAST_HEVC_8K)).toBe(
      true,
    );
    expect(broadcastHevcVideo(BROADCAST_HEVC).contentType).toBe(
      'video/mp4; codecs="hvc1.2.4.L153.B0"',
    );
    expect(broadcastHevcVideo(BROADCAST_HEVC_8K).contentType).toBe(
      'video/mp4; codecs="hvc1.2.4.L183.B0"',
    );
  });
});
