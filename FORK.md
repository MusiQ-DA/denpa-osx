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

本体 (サーバ) には Intel 版が無いので、エージェントだけを入れて、別マシンで動く denpa 本体と組にします。

```
curl -fsSL https://raw.githubusercontent.com/MusiQ-DA/denpa-osx-x64/osx-x64-ventura/install.sh | sudo bash -s -- --agent-only
```

- install.sh の取得先 (REPO) はこのフォークになっていて、リリース `v2.72.1-x64.1` の
  `denpa-agent-2.72.1-x64.1-darwin-x64.tar.gz` (denpa-agent / denpa-tray ともに x86_64・minos 13.0) を取ります。
- トレイの「更新」は本家を見に行くので使わず、上の 1 行を流し直してください。
- ASICEN 系の子バイナリ (denpa-asicen) は tarball に含めていないので、ASICEN 系チューナーは対象外です。
