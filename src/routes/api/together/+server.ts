import { json } from "@sveltejs/kit";

import { togetherView } from "#lib/server/together.js";

/**
 * **いっしょに観る (選局連動) の状態** (フォーク独自拡張17。設定の「連携」の
 * 「いっしょに観る」が出す)。リンクの有無・相手・期限・共通の局の数・発行したコード
 */
export function GET() {
  return json(togetherView(), { headers: { "Cache-Control": "no-store" } });
}
