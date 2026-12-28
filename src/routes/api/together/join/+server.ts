import { error, json } from "@sveltejs/kit";

import { tokenRefusal } from "#lib/server/auth.js";
import { requestJoin, TogetherError } from "#lib/server/together.js";

/**
 * **コードでリンクに参加する** (フォーク独自拡張17)。本文の `code` (6 桁)。
 * ペアリングが成立するまで待って、リンクの状態を返す。コードが違う・
 * 期限切れは 400、続けて間違えたときは 429。アクセストークンでは使えない
 * (`host` と同じ)
 */
export async function POST(event) {
  const refused = tokenRefusal(event.locals);
  if (refused !== null) error(403, refused);
  let code: unknown;
  try {
    ({ code } = (await event.request.json()) as { code?: unknown });
  } catch {
    error(400, "リクエストの本文を読めませんでした");
  }
  if (typeof code !== "string" || !/^\d{6}$/.test(code.trim()))
    error(400, "コードは 6 桁の数字で入力してください");
  try {
    const view = await requestJoin(code.trim());
    return json(view);
  } catch (e) {
    if (e instanceof TogetherError)
      error(
        e.code === "relay"
          ? 502
          : e.code === "too_many_attempts"
            ? 429
            : e.code === "code_invalid"
              ? 400
              : 409,
        e.message,
      );
    throw e;
  }
}
