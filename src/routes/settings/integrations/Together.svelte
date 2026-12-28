<script lang="ts">
  import { resolve } from "$app/paths";
  import { onMount } from "svelte";

  import Lead from "#lib/components/Lead.svelte";

  /** `GET api/together` の答え (`server/together.ts` の `TogetherView`) */
  interface View {
    name: string;
    connected: boolean;
    linked: boolean;
    peerName: string | null;
    peerOnline: boolean;
    expiresAt: number | null;
    commonCount: number | null;
    pendingCode: {
      code: string;
      expiresAt: number;
      roomTtlSec: number;
    } | null;
    notice: string;
  }

  let view = $state<View | null>(null);
  let name = $state("");
  let code = $state("");
  /** リンクの寿命 (時間)。発行のときに選ぶ */
  let ttlHours = $state(3);
  let busy = $state(false);
  let failed = $state("");
  let now = $state(Date.now());

  /** 残り時間の表示 (2時間13分 / 13分 / まもなく) */
  function remain(expiresAt: number | null): string {
    if (expiresAt === null) return "";
    const ms = expiresAt - now;
    if (ms <= 0) return "まもなく";
    const min = Math.floor(ms / 60_000);
    if (min < 60) return `${Math.max(1, min)}分`;
    return `${Math.floor(min / 60)}時間${min % 60}分`;
  }

  async function refresh(): Promise<void> {
    try {
      const res = await fetch(resolve("api/together"));
      if (!res.ok) return;
      view = (await res.json()) as View;
      // 名前の欄は、触っていない間だけサーバの値に合わせる
      if (document.activeElement?.id !== "together-name") name = view.name;
    } catch {
      // 読めなければ前のが残る。次の定期読みで追いつく
    }
  }

  async function post(
    url: string,
    body?: Record<string, unknown>,
  ): Promise<{ ok: boolean; data: Record<string, unknown> }> {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
    });
    const data = (await res.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    return { ok: res.ok, data };
  }

  /** API の失敗の文 (SvelteKit の error は message で返る) */
  function failure(data: Record<string, unknown>): string {
    return typeof data["message"] === "string"
      ? data["message"]
      : "失敗しました。もう一度試してください";
  }

  async function run(
    action: () => Promise<{ ok: boolean; data: Record<string, unknown> }>,
    after?: () => void,
  ): Promise<void> {
    busy = true;
    failed = "";
    try {
      const { ok, data } = await action();
      if (!ok) failed = failure(data);
      else after?.();
    } catch {
      failed = "サーバに届きませんでした";
    } finally {
      busy = false;
      await refresh();
    }
  }

  const issueCode = () =>
    run(() => post(resolve("api/together/host"), { ttlSec: ttlHours * 3600 }));
  const join = () =>
    run(
      () => post(resolve("api/together/join"), { code: code.trim() }),
      () => (code = ""),
    );
  const unlink = () => run(() => post(resolve("api/together/unlink")));
  const saveName = () =>
    run(() => post(resolve("api/together/name"), { name }));

  onMount(() => {
    void refresh();
    const poll = setInterval(() => void refresh(), 5000);
    const tick = setInterval(() => (now = Date.now()), 1000);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
    };
  });
</script>

<!--
  **いっしょに観る (選局連動)** (フォーク独自拡張17、`server/together.ts`)。
  ペアリングと解除は中継サーバとの往復が要るので、フォームではなく
  `api/together` を fetch して、その場で状態を取り直す
-->
<div class="sections readable">
  <section class="section">
    <div class="section-head">
      <h2>いっしょに観る</h2>
    </div>
    <Lead>
      もう 1 台の denpa
      とリンクすると、ライブの選局が両方で連動します。リンク中は、**両方の denpa
      で観られる局だけ**が選べます。リンクには期限があり、過ぎると
      自動で解除されます
      {#snippet more()}
        <p>
          ペアリングは中継サーバ (denpa-relay) が持ちます。片方が発行した 6
          桁のコードを、もう片方が入力するとリンクします。アドレスの
          入力は要りません。中継が受け渡すのは、ペアリングと「どの局を
          選んだか」だけで、映像は流れません。
        </p>
        <p>
          選局の停止は連動しません。片方が止めても、もう片方はそのまま
          観続けます。相手が選んだ局をこちらで選べないとき (チューナーが
          空いていないなど) は、画面に知らせるだけです。
        </p>
      {/snippet}
    </Lead>

    {#if view === null}
      <p>状態を読んでいます…</p>
    {:else}
      <div class="fields">
        <div>
          <label for="together-name">自分の表示名 (相手に出る名前)</label>
          <div>
            <input
              id="together-name"
              type="text"
              bind:value={name}
              maxlength="40"
              disabled={busy}
            />
            <button type="button" onclick={saveName} disabled={busy}
              >保存</button
            >
          </div>
        </div>

        {#if view.linked}
          <p data-testid="together-linked">
            <strong>{view.peerName ?? "相手"} とリンク中</strong>
            {#if view.expiresAt !== null}(あと {remain(view.expiresAt)} で解除されます){/if}
            <br />
            {#if view.peerOnline}相手は接続中{:else}相手は今は接続していません{/if}
            {#if view.commonCount !== null}・ 両方で観られる局は {view.commonCount}
              局{/if}
          </p>
          <div>
            <button
              type="button"
              class="secondary"
              onclick={unlink}
              disabled={busy}
              data-testid="together-unlink">リンクを解除</button
            >
          </div>
        {:else if view.pendingCode !== null}
          <p data-testid="together-code">
            コード: <strong class="together-code"
              >{view.pendingCode.code}</strong
            >
            <br />
            もう片方の denpa のこの節で、このコードを入力してください (あと {remain(
              view.pendingCode.expiresAt,
            )} 有効)。リンクの期限は
            {Math.round(view.pendingCode.roomTtlSec / 3600)} 時間です
          </p>
          <div>
            <button
              type="button"
              class="secondary"
              onclick={unlink}
              disabled={busy}>コードを取り下げる</button
            >
          </div>
        {:else}
          <div>
            <span>コードを発行する</span>
            <div>
              <label>
                リンクの期限
                <select bind:value={ttlHours} disabled={busy}>
                  <option value={1}>1時間</option>
                  <option value={3}>3時間</option>
                  <option value={6}>6時間</option>
                  <option value={12}>12時間</option>
                </select>
              </label>
              <button
                type="button"
                onclick={issueCode}
                disabled={busy}
                data-testid="together-host">コードを発行</button
              >
            </div>
          </div>
          <div>
            <label for="together-join-code">相手のコードでリンクする</label>
            <div>
              <input
                id="together-join-code"
                type="text"
                inputmode="numeric"
                autocomplete="off"
                placeholder="6桁のコード"
                bind:value={code}
                disabled={busy}
              />
              <button
                type="button"
                onclick={join}
                disabled={busy || code.trim().length !== 6}
                data-testid="together-join">リンクする</button
              >
            </div>
          </div>
        {/if}

        {#if view.notice !== ""}
          <p data-testid="together-notice">{view.notice}</p>
        {/if}
        {#if failed !== ""}
          <p role="alert">{failed}</p>
        {/if}
      </div>
    {/if}
  </section>
</div>

<style>
  .together-code {
    font-size: var(--dp-text-xl);
    letter-spacing: 0.2em;
  }
</style>
