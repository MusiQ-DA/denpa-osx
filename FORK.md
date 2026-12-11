# denpa fork — Intel Mac (osx-x64) 対応

公式の denpa は macOS 向けに Apple Silicon (osx-arm64) 版しか配布していません。
このフォークは、エージェント (denpa-agent) を Intel Mac でも動かすための変更を加えたものです。

## 変更点 (v2.72.1 からの差分)

- `agent/Denpa.Agent/Denpa.Agent.csproj` / `tray/Denpa.Tray/Denpa.Tray.csproj`:
  対象フレームワークを net11.0 から **net9.0** に下げた。.NET 11 は macOS 13
  (Ventura) がサポート対象外だが、.NET 9 は macOS 12 以降を正式にサポートする
  ため、出来上がるバイナリの最低 macOS は **12.0** になり、Ventura でそのまま動く。
  ソースコードの変更は不要だった (エージェントのコードは元々アーキテクチャ非依存で、
  arm64 固有なのは表示文字列だけ)。
  - v2.72.1-x64.1 ではリンク時に platform_version を 13.0 に下げる方法を採ったが、
    刻印だけ下げても .NET 11 ランタイム自体が Ventura 非対応であることに変わりは
    ないため、この方法は x64.2 で廃止した。
- `install.sh`: 取得先 (REPO) をこのフォークにし、Intel Mac (x86_64) でも
  通るようにした。取る tarball の名前はアーキテクチャで切り替える。
- `build-osx-x64.sh`: ビルド再現スクリプト (.NET 9 SDK でエージェントと
  トレイを組む)。

## ビルド

.NET 9 SDK が必要 (arm64 ホストからクロスコンパイル可)。

```
./build-osx-x64.sh        # out-x64-net9/ と out-x64-net9-tray/ に x86_64 バイナリができる
```

## 動作確認 (Mac Studio / Rosetta 2)

- x86_64 バイナリの起動を確認 (最低 macOS は 12.0)。
- `--card` は、確認時に PIX-DT295 が未接続だったため「ポートに見当たらない」の
  正常なエラーまで。カード読み取りと選局の実証は v2.72.1-x64.1 (.NET 11 版) で
  済んでいて、コードは同一。Ventura 実機での起動確認は未了 (実機で `--card` を1回)。
- バイナリは約 38 MB で、.NET 11 で組んだ x64.1 (約 17 MB) より大きい
  (.NET 9 の Native AOT は ASP.NET Core の切り捨てが進んでいないため)。

## ライセンス

本家と同じ AGPL-3.0 (LICENSE を参照)。変更点は上記のとおり明示しています。

## 入れ方 (Intel Mac)

```
curl -fsSL https://raw.githubusercontent.com/MusiQ-DA/denpa-osx-x64/osx-x64-ventura/install.sh | sudo bash
```

- install.sh の取得先 (REPO) はこのフォークになっていて、最新リリース
  (v2.72.1-x64.2) からエージェントと本体の darwin-x64 tarball を取ります。
  本体は別マシンで動かし、エージェントだけ入れるなら末尾に `--agent-only` を付けます。
- 本体 (サーバ) の tarball は x64.1 と同一内容で、app・フォント・mpeg2 デコーダは
  公式 arm64 版の流用、bun (公式 1.4.5 の darwin-x64) と ffmpeg / ffprobe
  (evermeet.cx の 9.1 x86_64) だけを差し替えたものです。ffmpeg の AV1
  エンコーダは libaom で、公式の SVT-AV1 とは異なります。
- トレイの「更新」は本家を見に行くので使わず、上の 1 行を流し直してください。
- ASICEN 系の子バイナリ (denpa-asicen) は tarball に含めていないので、ASICEN 系チューナーは対象外です。
