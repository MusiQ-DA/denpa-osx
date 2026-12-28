import { error, json } from "@sveltejs/kit";

import { tokenRefusal } from "#lib/server/auth.js";
import { requestUnlink, togetherView } from "#lib/server/together.js";

/**
 * **いっしょに観るのリンクを解除する** (フォーク独自拡張17)。中継へ知らせ、
 * 再接続のトークンも捨てる。発行しただけのコードも取り下げる。
 * アクセストークンでは使えない (`host` と同じ)
 */
export function POST(event) {
  const refused = tokenRefusal(event.locals);
  if (refused !== null) error(403, refused);
  requestUnlink();
  return json(togetherView());
}
