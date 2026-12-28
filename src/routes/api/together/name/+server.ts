import { error, json } from "@sveltejs/kit";

import { tokenRefusal } from "#lib/server/auth.js";
import { setTogetherName } from "#lib/server/together.js";

/**
 * **いっしょに観るでの自分の表示名を決める** (フォーク独自拡張17)。
 * ペアリングのときに相手へ渡る名前。本文の `name` (40 字まで)。
 * アクセストークンでは使えない (`host` と同じ)
 */
export async function POST(event) {
  const refused = tokenRefusal(event.locals);
  if (refused !== null) error(403, refused);
  let name: unknown;
  try {
    ({ name } = (await event.request.json()) as { name?: unknown });
  } catch {
    error(400, "リクエストの本文を読めませんでした");
  }
  if (typeof name !== "string") error(400, "名前が不正です");
  return json({ name: setTogetherName(name) });
}
