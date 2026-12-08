# denpa fork — Intel Mac (osx-x64) 対応

公式の denpa は macOS 向けに Apple Silicon (osx-arm64) 版しか配布していません。
このフォークは、エージェント (denpa-agent) を Intel Mac でも動かすための変更を加えたものです。

## 変更点 (v2.72.1 からの差分)

- `agent/Denpa.Agent/Denpa.Agent.csproj`: osx-x64 のリンク時に
  `-Wl,-platform_version,macos,13.0,27.2` を渡し、最低 macOS を 14.0 から
  **13.0 (Ventura)** に下げた。それ以外にソースの変更はない
  (エージェントのコードは元々アーキテクチャ非依存で、arm64 固有なのは表示文字列だけだった)。
- `build-osx-x64.sh`: ビルド再現スクリプト。

## ビルド

.NET 11 SDK が必要 (arm64 ホストからクロスコンパイル可)。

```
./build-osx-x64.sh        # out-x64/denpa-agent に x86_64 バイナリができる
```

## 動作確認 (Mac Studio / Rosetta 2 で実証)

- `denpa-agent --card`: PIX-DT295 のスロット内 B-CAS の ATR・カード番号の読み取り
- `--dt295-probe --channel T27` / `BS15`: 選局・受信・C/N 表示
- いずれも公式 arm64 版と同じ動作。Ventura 実機での起動確認は未了 (実機で `--card` を1回)。

## ライセンス

本家と同じ AGPL-3.0 (LICENSE を参照)。変更点は上記のとおり明示しています。

## 入れ方 (Intel Mac)

```
curl -fsSL https://raw.githubusercontent.com/MusiQ-DA/denpa-osx-x64/osx-x64-ventura/install.sh | sudo bash
```

- install.sh の取得先 (REPO) はこのフォークになっていて、リリース `v2.72.1-x64.1` から
  エージェントと本体の darwin-x64 tarball を取ります。本体は別マシンで動かし、
  エージェントだけ入れるなら末尾に `--agent-only` を付けます。
- 本体 (サーバ) の tarball は、app・フォント・mpeg2 デコーダは公式 arm64 版の流用で、
  bun (公式 1.4.5 の darwin-x64) と ffmpeg / ffprobe (evermeet.cx の 9.1 x86_64) だけを
  差し替えたものです。ffmpeg の AV1 エンコーダは libaom で、公式の SVT-AV1 とは異なります。
- トレイの「更新」は本家を見に行くので使わず、上の 1 行を流し直してください。
- ASICEN 系の子バイナリ (denpa-asicen) は tarball に含めていないので、ASICEN 系チューナーは対象外です。
