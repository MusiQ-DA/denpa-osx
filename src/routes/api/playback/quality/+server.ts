import { recordQualityReport } from "#lib/server/quality.js";

/**
 * **画質が下がった・保てなかったことの報告を受ける** (フォーク独自拡張6。`quality.ts`)。
 *
 * 視聴マシン (再生する端末) が、段を下げた判断と選局ごとの区切り (コマ落ち・詰まり) を
 * 送ってくる。サーバ側の様子 (エンコーダ・信号) は受ける側が足す。再生の邪魔をしないよう、
 * 形式が違うものは 400 で返すだけで、再生側は成否を見ない
 */

/** 報告の本文の上限 (バイト)。これより大きいものは読まずに断る */
const REPORT_MOST = 8192;

export async function POST({ request }) {
  const length = Number(request.headers.get("content-length"));
  if (Number.isFinite(length) && length > REPORT_MOST)
    return new Response("報告が大きすぎます", { status: 413 });
  let data: unknown;
  try {
    data = await request.json();
  } catch {
    return new Response("JSON ではありません", { status: 400 });
  }
  const kept = await recordQualityReport(data);
  return new Response(null, { status: kept ? 204 : 400 });
}
