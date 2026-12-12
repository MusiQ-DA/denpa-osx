import { eq } from "drizzle-orm";

import { recordedTransport, tsPathOf } from "../source";
import { now, orm } from "./db";
import { fileSize } from "./fsx";
import { recordings } from "./schema";
import { inspectTsFile } from "./ts-drops";

/**
 * **保存済みの TS のドロップをあとから数える** (フォークの独自拡張)。
 *
 * 拡張前に録った録画と、取り込んだ TS は録画中の数を持っていない。
 * 元の TS が残っている録画は、録画の詳細から検査を始めて、結果を録画中の
 * 数と同じ列 (`recordings.drop_stats`) に書く。数え方は `ts-drops.ts` の
 * 1 つだけを使う
 *
 * ファイルが大きいと読み終わるまで時間がかかるので、その場で待たせずに
 * 裏で読む。動いている間はこのプロセスの中に印を持つ (サーバが落ちたら
 * 印も消える。そのときは結果が書かれていないので、もう一度始められる)
 */

const running = new Set<number>();

/** 検査が動いているか (録画の詳細が出す) */
export function dropCheckRunning(id: number): boolean {
  return running.has(id);
}

/**
 * 検査できるか。できるなら TS のパス、できないならその理由を返す。
 * 理由は画面にそのまま出す
 */
export function dropCheckTarget(recording: {
  id: number;
  ts_path: string | null;
  library_path: string | null;
  finished_at: number | null;
}): { path: string } | { reason: string } {
  if (recording.finished_at === null)
    return { reason: "録画中は検査できません" };
  const path = tsPathOf(recording);
  if (path === null)
    return {
      reason:
        "元の TS が残っていないため、ドロップを検査できません (エンコードのあとに消えています)",
    };
  if (recordedTransport(path) !== "ts")
    return { reason: "TLV の録画はドロップを検査できません" };
  if (fileSize(path) === null)
    return { reason: "元の TS が見つからないため、ドロップを検査できません" };
  return { path };
}

/** 検査を始める。既に動いている・検査できないときは理由を返す */
export function startDropCheck(id: number): string | null {
  if (running.has(id)) return "ドロップを検査しています";
  const recording = orm()
    .select()
    .from(recordings)
    .where(eq(recordings.id, id))
    .get();
  if (recording === undefined) return "録画が見つかりません";
  const target = dropCheckTarget(recording);
  if ("reason" in target) return target.reason;
  running.add(id);
  void (async () => {
    try {
      const stats = await inspectTsFile(target.path);
      orm()
        .update(recordings)
        .set({ drop_stats: stats, updated_at: now() })
        .where(eq(recordings.id, id))
        .run();
    } catch (error) {
      console.warn(
        `[ts-drops] 録画 ${id} のドロップを検査できませんでした: ${error}`,
      );
    } finally {
      running.delete(id);
    }
  })();
  return null;
}
