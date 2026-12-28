import { describe, expect, test } from "bun:test";

import {
  commonKeys,
  parseLink,
  parseServiceKey,
  parseServiceList,
  serviceKeyOf,
  type TogetherService,
} from "./together";

const svc = (
  type: string,
  networkId: number,
  serviceId: number,
  decodable = true,
  name = "",
): TogetherService => ({ type, networkId, serviceId, decodable, name });

describe("serviceKeyOf", () => {
  test("放送識別子を種別・network_id・service_id で表す", () => {
    expect(
      serviceKeyOf({ type: "GR", networkId: 32736, serviceId: 1024 }),
    ).toBe("GR:32736:1024");
  });
});

describe("commonKeys", () => {
  test("両方にあって両方で復号できる局だけが残る", () => {
    const mine = [
      svc("GR", 32736, 1024, true, "NHK総合"),
      svc("GR", 32738, 1032, true, "日テレ"), // 相手に無い
      svc("BS", 4, 101, true, "NHK BS"),
      svc("CS", 6, 292, true, "時代劇"), // 相手は復号できない
    ];
    const theirs = [
      svc("GR", 32736, 1024, true),
      svc("BS", 4, 101, false), // こちらは復号できるが相手はできない
      svc("CS", 6, 292, false),
      svc("GR", 32740, 1040, true), // こちらに無い
    ];
    expect([...commonKeys(mine, theirs)]).toEqual(["GR:32736:1024"]);
  });

  test("内部 ID が違っても放送識別子が同じなら同じ局 (一覧は識別子だけ持つ)", () => {
    const mine = [svc("BS", 4, 151, true)];
    const theirs = [svc("BS", 4, 151, true)];
    expect(commonKeys(mine, theirs).size).toBe(1);
  });

  test("どちらかが空なら共通は無い", () => {
    expect(commonKeys([], [svc("GR", 1, 1)]).size).toBe(0);
    expect(commonKeys([svc("GR", 1, 1)], []).size).toBe(0);
  });
});

describe("parseServiceList", () => {
  test("形の違う行は捨て、復号の印は true のときだけ立てる", () => {
    const list = parseServiceList([
      {
        type: "GR",
        networkId: 32736,
        serviceId: 1024,
        name: "NHK総合",
        decodable: true,
      },
      { type: "GR", networkId: "32736", serviceId: 1024, decodable: true },
      { type: "", networkId: 1, serviceId: 2, decodable: true },
      { type: "BS", networkId: 4, serviceId: 101, name: "NHK BS" },
      null,
      "x",
    ]);
    expect(list).toEqual([
      {
        type: "GR",
        networkId: 32736,
        serviceId: 1024,
        name: "NHK総合",
        decodable: true,
      },
      {
        type: "BS",
        networkId: 4,
        serviceId: 101,
        name: "NHK BS",
        decodable: false,
      },
    ]);
  });

  test("配列でなければ空", () => {
    expect(parseServiceList(undefined)).toEqual([]);
    expect(parseServiceList({})).toEqual([]);
  });
});

describe("parseServiceKey", () => {
  test("識別子として読めるものだけ通す", () => {
    expect(parseServiceKey({ type: "GR", networkId: 1, serviceId: 2 })).toEqual(
      {
        type: "GR",
        networkId: 1,
        serviceId: 2,
      },
    );
    expect(
      parseServiceKey({ type: "GR", networkId: 1.5, serviceId: 2 }),
    ).toBeNull();
    expect(parseServiceKey(null)).toBeNull();
  });
});

describe("parseLink", () => {
  test("残したリンクを読み戻せる", () => {
    const link = {
      roomId: "ab12",
      token: "secret",
      peerName: "相手",
      expiresAt: 1_900_000_000_000,
    };
    expect(parseLink(JSON.stringify(link))).toEqual(link);
  });

  test("壊れた控えは null", () => {
    expect(parseLink(undefined)).toBeNull();
    expect(parseLink("")).toBeNull();
    expect(parseLink("{")).toBeNull();
    expect(parseLink(JSON.stringify({ roomId: "x" }))).toBeNull();
    expect(
      parseLink(JSON.stringify({ roomId: "x", token: "", expiresAt: 1 })),
    ).toBeNull();
  });
});
