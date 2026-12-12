import { afterEach, describe, expect, spyOn, test } from "bun:test";

import { config } from "./config";
import { checkForUpdate, newer, parseVersion, updateAvailable } from "./update";

const original = { version: config.version, githubApi: config.githubApi };
afterEach(() => {
  Object.assign(config, original);
});

/** GitHub の代わり。最新のリリースを決めて渡す。null なら「1 つも無い」(404) */
function github(release: Record<string, unknown> | null) {
  const asked: string[] = [];
  const fetcher = async (url: string) => {
    asked.push(url);
    return release === null
      ? new Response("", { status: 404 })
      : Response.json(release);
  };
  return Object.assign(fetcher, { asked });
}

const release = (tag: string, extra: Record<string, unknown> = {}) => ({
  tag_name: tag,
  html_url: `https://github.com/danything/denpa/releases/tag/${tag}`,
  ...extra,
});

describe("バージョンのタグ", () => {
  test("v 付きでも無しでも読む。プレリリースと dev は読めない", () => {
    expect(parseVersion("v1.7.1")).toEqual([1, 7, 1, 0]);
    expect(parseVersion("1.10.0")).toEqual([1, 10, 0, 0]);
    expect(parseVersion("v2.0.0-rc1")).toBeNull();
    expect(parseVersion("dev")).toBeNull();
  });

  test("数で比べる (文字の並びではない)", () => {
    expect(newer([1, 10, 0, 0], [1, 9, 9, 0])).toBe(true);
    expect(newer([1, 7, 1, 0], [1, 7, 1, 0])).toBe(false);
    expect(newer([1, 7, 0, 0], [1, 7, 1, 0])).toBe(false);
  });

  // フォークの版は核が同じまま改訂番号 (-osx.N) だけが増える。改訂番号を
  // 読まないと新版と分からず、通知が出ない
  test("フォークの改訂番号も読んで比べる", () => {
    expect(parseVersion("v2.76.1-osx.5")).toEqual([2, 76, 1, 5]);
    expect(parseVersion("v2.76.0-x64.2")).toEqual([2, 76, 0, 2]);
    expect(newer([2, 76, 1, 5], [2, 76, 1, 4])).toBe(true);
    expect(newer([2, 76, 1, 5], [2, 76, 1, 0])).toBe(true);
    expect(newer([2, 76, 1, 5], [2, 76, 1, 5])).toBe(false);
    // 核の版が優先する (改訂番号が大きくても核が古ければ古い)
    expect(newer([2, 76, 2, 0], [2, 76, 1, 9])).toBe(true);
    expect(newer([2, 76, 1, 9], [2, 76, 2, 0])).toBe(false);
  });
});

describe("新しいバージョンの通知", () => {
  test("フォークの改訂が増えれば出る。同じ・古ければ出ない", async () => {
    config.version = "v2.76.1-osx.4";
    expect(await checkForUpdate(github(release("v2.76.1-osx.5")))).toEqual({
      version: "v2.76.1-osx.5",
      url: "https://github.com/danything/denpa/releases/tag/v2.76.1-osx.5",
    });
    config.version = "v2.76.1-osx.5";
    expect(await checkForUpdate(github(release("v2.76.1-osx.5")))).toBeNull();
    expect(await checkForUpdate(github(release("v2.76.1-osx.4")))).toBeNull();
    expect(await checkForUpdate(github(release("v2.76.1")))).toBeNull();
  });

  test("向こうが新しければ出る。同じ・古ければ出ない", async () => {
    config.version = "v1.7.1";
    const gh = github(release("v1.8.0"));
    expect(await checkForUpdate(gh)).toEqual({
      version: "v1.8.0",
      url: "https://github.com/danything/denpa/releases/tag/v1.8.0",
    });
    expect(updateAvailable()?.version).toBe("v1.8.0");
    expect(gh.asked[0]).toBe(`${config.githubApi}/releases/latest`);
    expect(await checkForUpdate(github(release("v1.7.1")))).toBeNull();
    expect(await checkForUpdate(github(release("v1.7.0")))).toBeNull();
  });

  // リリースを消すと「最新」は 1 つ前になる。そこで通知が引っ込む
  test("リリースが消えれば引っ込む。1 つも無ければ (404) も同じ", async () => {
    config.version = "v1.7.1";
    await checkForUpdate(github(release("v1.8.0")));
    expect(updateAvailable()).not.toBeNull();
    expect(await checkForUpdate(github(release("v1.7.1")))).toBeNull();

    await checkForUpdate(github(release("v1.8.0")));
    expect(await checkForUpdate(github(null))).toBeNull();
  });

  test("dev では見に行かない。プレリリース・下書きは数えない", async () => {
    config.version = "dev";
    const gh = github(release("v9.9.9"));
    expect(await checkForUpdate(gh)).toBeNull();
    expect(gh.asked).toHaveLength(0);

    config.version = "v1.7.1";
    expect(
      await checkForUpdate(github(release("v2.0.0", { prerelease: true }))),
    ).toBeNull();
    expect(
      await checkForUpdate(github(release("v2.0.0", { draft: true }))),
    ).toBeNull();
    expect(await checkForUpdate(github(release("v2.0.0-rc1")))).toBeNull();
  });

  test("繋がらないことは 1 回だけ言い、いちど繋がれば (404 でも) また言う", async () => {
    config.version = "v1.7.1";
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      const failing = async () => {
        throw new Error("繋がらない");
      };
      await checkForUpdate(failing);
      await checkForUpdate(failing);
      expect(warn).toHaveBeenCalledTimes(1);
      await checkForUpdate(github(null));
      await checkForUpdate(failing);
      expect(warn).toHaveBeenCalledTimes(2);
    } finally {
      warn.mockRestore();
    }
  });

  test("繋がらない・形式が違うときは、前に分かっていたことを持つ", async () => {
    config.version = "v1.7.1";
    await checkForUpdate(github(release("v1.8.0")));
    const failing = async () => {
      throw new Error("繋がらない");
    };
    expect((await checkForUpdate(failing))?.version).toBe("v1.8.0");
    expect((await checkForUpdate(github({ tag: "v1.9.0" })))?.version).toBe(
      "v1.8.0",
    );
    const odd = async () => new Response("", { status: 500 });
    expect((await checkForUpdate(odd))?.version).toBe("v1.8.0");
  });
});
