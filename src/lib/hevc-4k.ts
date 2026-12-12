/**
 * **放送の HEVC (4K・8K の局) を、この端末で再生できるか** (ライブの「放送のまま」。`#lib/live-choice.ts` の `BroadcastCodec`)。
 *
 * MSE が受け取れるか (`isTypeSupported`) に加えて、`mediaCapabilities.decodingInfo` に放送の値 (解像度・59.94 コマ・
 * 10 ビット・HLG・BT.2020) を渡して決める。HEVC を受け取れると答えても、その解像度の 10 ビットをデコードできない端末があるため (推定)。
 * `mediaCapabilities` が無い端末は、受け取れるかだけで決める。画面は 1 回だけ調べて覚える (`player/core.svelte.ts`)。
 * テレビのアプリの `?playable=` の `hevc` も、放送の局では同じ値で確かめたものを送る (docs/api.md「形式をサーバに選ばせる」)
 */

import { BROADCAST_HEVC } from "./live";

/** `decodingInfo` に渡す放送の映像の値 */
export interface BroadcastHevcVideo {
  contentType: string;
  width: number;
  height: number;
  framerate: number;
  bitrate: number;
  transferFunction: "hlg";
  colorGamut: "rec2020";
}

/** 放送の 4K の映像 (実機のケーブルの BS4K の MPT。docs/stream.md「4K の局のライブ」)。型は映像だけのもの (`videoType`) */
export const BROADCAST_HEVC_VIDEO: BroadcastHevcVideo = {
  contentType: videoType(BROADCAST_HEVC),
  width: 3840,
  height: 2160,
  framerate: 60000 / 1001,
  // 1 局で約 33 Mbit/s (推定)
  bitrate: 33_000_000,
  transferFunction: "hlg",
  colorGamut: "rec2020",
};

/**
 * 放送の HEVC の型 (サーバが名乗ったもの) から、`decodingInfo` に渡す値を起こす。
 * 解像度とビットレートは映像の codec の level で決める。放送の HEVC は 4K (Level 5.1) と 8K (Level 6.1) だけで、
 * それ以外 (level が読めないものを含む) は 4K の値にする
 */
export function broadcastHevcVideo(codecs: string): BroadcastHevcVideo {
  if (codecs === BROADCAST_HEVC) return BROADCAST_HEVC_VIDEO;
  const level = /hvc1\.\d+(?:\.\d+)?\.[LH](\d+)/.exec(codecs)?.[1];
  if (level !== undefined && Number(level) >= 183)
    return {
      contentType: videoType(codecs),
      width: 7680,
      height: 4320,
      framerate: 60000 / 1001,
      // 1 局で約 85 Mbit/s (実測の平均は約 70 Mbit/s。ピーク寄りに見積もる)
      bitrate: 85_000_000,
      transferFunction: "hlg",
      colorGamut: "rec2020",
    };
  return { ...BROADCAST_HEVC_VIDEO, contentType: videoType(codecs) };
}

/**
 * **名乗った型から、映像だけの型を起こす** (`decodingInfo` の `video` に渡すもの)。
 *
 * 放送の型は音声 (AAC) と組だが、`video` の `contentType` に音声の codec まで入っていると、Chrome は
 * 映像の構成として違うとみなし、デコードできる端末でも `supported` を返さない (実機の Chrome 159 で実測:
 * 組のままでは false、映像だけにすると true で `smooth`・`powerEfficient` も true)。MSE の
 * `isTypeSupported` は組のまま確かめる (そちらは組で通る) ので、変えるのは `decodingInfo` に渡す値だけ
 */
function videoType(codecs: string): string {
  const list = /codecs="([^"]*)"/.exec(codecs)?.[1] ?? codecs;
  const video = list
    .split(",")
    .map((item) => item.trim())
    .find((item) => item.startsWith("hvc1") || item.startsWith("hev1"));
  return video === undefined ? codecs : `video/mp4; codecs="${video}"`;
}

/** 調べるのに使うもの。ブラウザでは `MediaSource.isTypeSupported` と `navigator.mediaCapabilities.decodingInfo` */
interface HevcProbe {
  isTypeSupported: (type: string) => boolean;
  decodingInfo?: (config: {
    type: "media-source";
    video: BroadcastHevcVideo;
  }) => Promise<{ supported: boolean }>;
}

/**
 * ブラウザで調べるもの。MSE は `pickMediaSource` の `Source` で調べ、`Source` が無ければ `isTypeSupported` はいつも false を返す。`decodingInfo` は `navigator.mediaCapabilities` にあるときだけ渡す。
 * ライブ (`player/core.svelte.ts`) と観る画面 (放送の局の録画を、放送の HEVC のまま流すとき) で同じものを使う
 */
export function browserHevcProbe(
  source: { isTypeSupported(type: string): boolean } | undefined,
): HevcProbe {
  return {
    isTypeSupported: (type) => source?.isTypeSupported(type) ?? false,
    ...(typeof navigator.mediaCapabilities?.decodingInfo === "function"
      ? {
          decodingInfo: (config) =>
            navigator.mediaCapabilities.decodingInfo(config),
        }
      : {}),
  };
}

/**
 * 放送の HEVC を再生できるか。`codecs` はサーバが名乗った型 (実物の level を含む)。省けば 4K の局の値で調べる。
 * `decodingInfo` が失敗したときは、再生できないとみなす
 */
export async function broadcastHevcPlayable(
  probe: HevcProbe,
  codecs: string = BROADCAST_HEVC,
): Promise<boolean> {
  if (!probe.isTypeSupported(codecs)) return false;
  if (probe.decodingInfo === undefined) return true;
  try {
    const info = await probe.decodingInfo({
      type: "media-source",
      video: broadcastHevcVideo(codecs),
    });
    return info.supported;
  } catch {
    return false;
  }
}
