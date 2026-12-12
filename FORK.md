# denpa fork — Ventura 対応 + 独自拡張 (Intel / Apple Silicon 両対応)

本家 denpa のエージェントは .NET 11 で組まれていて最低 macOS が 14 (Sonoma) の
ため、macOS 13 (Ventura) では動きません。このフォークは、エージェントを Ventura
でも動くように組み直し、Ventura 用の入れ方を用意します。あわせて、本家に無い
独自拡張をサーバ側 (TypeScript) に入れています。独自拡張はアーキテクチャに
依らないので、本体 (サーバ) の tarball は darwin-x64 と darwin-arm64 の両方を
用意します。エージェントの組み直しは x64 だけで、arm64 は本家のエージェントが
そのまま動くため、本家のものをそのまま配ります。

## 変更点 (v2.76.0 からの差分)

### Ventura 対応

- `agent/Denpa.Agent/Denpa.Agent.csproj` / `tray/Denpa.Tray/Denpa.Tray.csproj`:
  対象フレームワークを net11.0 から **net9.0** に下げた。.NET 9 は macOS 12 以降を
  正式にサポートするので、出来上がるバイナリの最低 macOS は **12.0** になる。
  ソースコードの変更は不要だった。
- `install.sh`:
  - 取得先 (REPO) をこのフォークにした。
  - macOS の門を 14 から **13 (Ventura)** に下げた (bun と同梱 ffmpeg の下限に合わせた)。
  - 本体の起動スクリプトに `DENPA_GITHUB_API` を足し、新しいバージョンの
    通知が本家ではなく**このフォークのリリース**を見に行くようにした。
- 版番号の読み方 (`src/lib/server/update.ts`): フォークの版番号
  (`v2.76.0-x64.1` のような後ろ付き) も読めるようにした。これが無いと版番号の
  比較が無効になり、通知が永遠に出ない。パッチの実体は `fork/apply_patches.py`。

### 独自拡張 (サーバ側・アーキテクチャ非依存)

実体は `fork/extensions/` のパッチで、本家の素のツリーに `git apply` で当てる。
自動追従 (下記) でも同じパッチを当てるので、本家の新版でも拡張は消えない。

1. **元の TS を残すかを録画ごとに選べる** (`01-keep-original.patch`)
   全体設定に加えて、ルールと手動予約で「全体設定に従う・残す・残さない」を
   選べる。指定は予約から録画へ写し、エンコードのときに録画の指定を見る。
2. **録画のドロップを数える** (`02-drop-stats.patch`)
   録画中にサーバが TS の連続性カウンタを数え (共通実装 `src/lib/server/ts-drops.ts`)、
   録画の詳細に出す。元の TS が残っている録画は、詳細から後追いで検査できる。
3. **BS の衛星スキャンで TLV の局を登録する** (`03-bs-tlv-scan.patch`)
   種別は新設せず BS + transport="tlv" で表し、BS4K・BS8K の局をスキャンで
   登録できるようにする (SMB400 を Mirakurun 経由で使う場合)。
   隔離テストで BS4K 8 局 + BS8K 1 局の登録と .mmts 録画の作成まで実証済み。
   MMT の再生可否は送り側の復号状態に依る。
4. **MMTP のスクランブル制御ビットの読み位置を直す** (`04-mmtp-scramble-bits.patch`)
   本家は bits[7:6] で読んでいたが、正しくは bits[4:3]。復号済みの BS4K を
   「スクランブルされたまま」と誤判定し、ライブが 0 バイトになっていた。
   読み取り (`packages/arib/src/mmtp.ts`) と合成側 (`synth-mmt.ts`) を揃えた。
5. **バージョンの一致判定を核のバージョンで比べる** (`05-version-core-compare.patch`)
   サーバとエージェントの一致判定 (`sameVersion`) が接尾辞まで含めた完全一致だったため、
   フォークのサーバ (`v2.76.1-osx.1`) と本家のエージェント (`v2.76.1`) で恒常的に
   「バージョンが違います」になっていた。接尾辞を落として核だけで比べる。

### 自動追従

- `fork/apply_patches.py` / `.github/workflows/follow-upstream.yml`: 本家の新版への
  自動追従。毎日、本家の最新リリースを見て、新しい版が出ていたら
  パッチ適用 (tree → extensions) → エージェントと本体のビルド →
  フォークのリリース公開までを自動で行う。本体は独自拡張を含むので、
  tarball の使い回しではなくソースから組む (`fork/build-release.sh`)。

## ビルド

```
./build-osx-x64.sh        # エージェントとトレイ (x64。.NET 9 SDK が必要)
fork/build-release.sh v2.76.0-x64.2 v2.76.0 <出力先>   # 本体 (両アーキ。bun 1.4.5 と gh が必要)
```

`fork/build-release.sh` は、ソースから組んだ app/ (アーキテクチャ非依存) を
1 つ作り、本家の darwin-x64 / darwin-arm64 の tarball (bun と ffmpeg だけが
アーキに依る) と組み合わせて両アーキの資産にする。エージェントの arm64 は
本家の tarball をそのまま使う。

## 動作確認

- エージェント・トレイ (x64): Rosetta 2 で起動し、最低 macOS は 12.0。
- 本体: ソースから組んだものが隔離インスタンスで起動し、/api/health が ok を返す
  (v2.76.0-x64.2 で確認)。
- バージョン通知: フォークの版番号で起動し、health の update にフォークの
  最新版とそのリリース URL が出ることを確認した。
- Ventura 実機での確認は未了 (実機で `denpa-agent --card` を 1 回)。

## ライセンス

本家と同じ AGPL-3.0 (LICENSE を参照)。変更点は上記のとおり明示しています。

## 入れ方

```
curl -fsSL https://raw.githubusercontent.com/MusiQ-DA/denpa-osx/osx/install.sh | sudo bash
```

- install.sh の取得先 (REPO) はこのフォークになっていて、最新リリースから
  その Mac のアーキに合う tarball を取ります。本体は別マシンで動かし、
  エージェントだけ入れるなら末尾に `--agent-only` を付けます。
- 新しいバージョンの通知はこのフォークのリリースを見ます。フォークが追従版を
  出したときだけ通知が出るので、出たら上の 1 行を流し直してください。
  トレイの「更新」は使わないでください (通知の向き先だけフォークに変えていて、
  更新の実行は従来どおり本家側の手順になるため)。
- ASICEN 系の子バイナリ (denpa-asicen) はエージェントの tarball に含めていないので、
  ASICEN 系チューナーは対象外です。
