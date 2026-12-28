import { error, json } from "@sveltejs/kit";

import { tokenRefusal } from "#lib/server/auth.js";
import { requestHost, TogetherError } from "#lib/server/together.js";

/** リンクの寿命の既定 (秒。3 時間) */
const DEFAULT_TTL_SEC = 3 * 60 * 60;
/** 寿命の上限 (秒。1 日。中継の上限と同じ) */
const MAX_TTL_SEC = 24 * 60 * 60;

/**
 * **ペアリングコードを発行する** (フォーク独自拡張17)。本文の `ttlSec` が
 * リンクの寿命 (秒。無ければ 3 時間)。中継からの返事を待って、コードと
 * コードの期限を返す。アクセストークン (テレビのアプリ) では使えない
 * (リンクは世帯どうしの資格になるので、ブラウザからの操作だけにする)
 */
export async function POST(event) {
  const refused = tokenRefusal(event.locals);
  if (refused !== null) error(403, refused);
  let ttlSec = DEFAULT_TTL_SEC;
  try {
    const body = (await event.request.json()) as { ttlSec?: unknown };
    if (typeof body?.ttlSec === "number" && Number.isFinite(body.ttlSec))
      ttlSec = Math.min(MAX_TTL_SEC, Math.max(60, Math.floor(body.ttlSec)));
  } catch {
    // 本文が無ければ既定の寿命で足りる
  }
  try {
    const issued = await requestHost(ttlSec);
    return json({
      code: issued.code,
      codeExpiresAt: issued.expiresAt,
      roomTtlSec: issued.roomTtlSec,
    });
  } catch (e) {
    if (e instanceof TogetherError)
      error(e.code === "relay" ? 502 : 409, e.message);
    throw e;
  }
}
