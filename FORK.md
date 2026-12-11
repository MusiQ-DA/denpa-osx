# denpa fork — Intel Mac (osx-x64) の Ventura 対応

本家 denpa は v2.73 あたりから Intel Mac (darwin-x64) 向けの tarball も配るように
なりましたが、エージェントは .NET 11 で組まれていて最低 macOS が 14 (Sonoma) の
ため、macOS 13 (Ventura) では動きません。このフォークは、エージェントを Ventura
でも動くように組み直し、Ventura 用の入れ方を用意するものです。本体 (サーバ) は本家の darwin-x64 版に、バージョン通知のための
小さなパッチ1点だけを当てて配ります。

## 変更点 (v2.76.0 からの差分)

- `agent/Denpa.Agent/Denpa.Agent.csproj` / `tray/Denpa.Tray/Denpa.Tray.csproj`:
  対象フレームワークを net11.0 から **net9.0** に下げた。.NET 9 は macOS 12 以降を
  正式にサポートするので、出来上がるバイナリの最低 macOS は **12.0** になる。
  ソースコードの変更は不要だった。
- `install.sh`:
  - 取得先 (REPO) をこのフォークにした。
  - macOS の門を 14 から **13 (Ventura)** に下げた (bun と同梱 ffmpeg の下限に合わせた)。
  - 本体の起動スクリプトに `DENPA_GITHUB_API` を足し、新しいバージョンの
    通知が本家ではなく**このフォークのリリース**を見に行くようにした
    (本家を見に行くと、本家の新版通知が出ても Intel/Ventura では入れられないため)。
- 本体 (サーバ) の tarball: 本家の darwin-x64 版に、`app/build/server/chunks/update.js`
  の版番号の読み方へ1点だけパッチを当てた (フォークの版番号 `v2.76.0-x64.1` のような
  後ろ付き形式も読めるようにする。これが無いと版番号の比較が無効になり、通知が
  永遠に出ない)。パッチの実体は `fork/apply_patches.py` の server モード。
- `fork/apply_patches.py` / `.github/workflows/follow-upstream.yml`: 本家の新版への
  自動追従。毎日、本家の最新リリースを見て、新しい版が出ていたらパッチ適用 →
  ビルド → フォークのリリース公開までを自動で行う。
- `build-osx-x64.sh`: ビルド再現スクリプト (.NET 9 SDK でエージェントとトレイを組む)。

## ビルド

.NET 9 SDK が必要 (arm64 ホストからクロスコンパイル可)。

```
./build-osx-x64.sh        # out-x64-net9/ と out-x64-net9-tray/ に x86_64 バイナリができる
```

## 動作確認 (Mac Studio / Rosetta 2)

- エージェント・トレイ: x86_64 で起動し、最低 macOS は 12.0。
  本家の darwin-x64 バイナリは最低 macOS が 14.0 であることも実物で確認した。
- 本体: 本家の darwin-x64 tarball が Rosetta で起動し、/api/health が ok を返す。
- バージョン通知: パッチ済みの本体を DENPA_VERSION=v2.72.0-x64.9 で起動し、
  health の update にフォークの最新版 (v2.72.1-x64.2) とそのリリース URL が
  出ることを確認した。
- Ventura 実機での確認は未了 (実機で `denpa-agent --card` を1回)。

## ライセンス

本家と同じ AGPL-3.0 (LICENSE を参照)。変更点は上記のとおり明示しています。

## 入れ方 (Intel Mac / Ventura)

```
curl -fsSL https://raw.githubusercontent.com/MusiQ-DA/denpa-osx-x64/osx-x64-ventura/install.sh | sudo bash
```

- install.sh の取得先 (REPO) はこのフォークになっていて、最新リリースから
  エージェントと本体の darwin-x64 tarball を取ります。本体は別マシンで動かし、
  エージェントだけ入れるなら末尾に `--agent-only` を付けます。
- 本体 (サーバ) の tarball は本家の darwin-x64 版に、バージョン通知のための
  パッチ1点 (update.js の版番号の読み方) だけを当てたものです。
- 新しいバージョンの通知はこのフォークのリリースを見ます。フォークが追従版を
  出したときだけ通知が出るので、出たら上の 1 行を流し直してください。
  トレイの「更新」は使わないでください (通知の向き先だけフォークに変えていて、
  更新の実行は従来どおり本家側の手順になるため)。
- ASICEN 系の子バイナリ (denpa-asicen) はエージェントの tarball に含めていないので、
  ASICEN 系チューナーは対象外です。
