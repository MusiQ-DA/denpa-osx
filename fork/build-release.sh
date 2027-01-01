#!/bin/bash
# フォークのサーバ資産を組む (両アーキ共通の app/ をソースから組み、本家のアーキ別 tarball と組み合わせる)
#
# 使い方: fork/build-release.sh <フォークの版 (例 v2.76.0-x64.2)> <本家の版 (例 v2.76.0)> <出力先ディレクトリ>
#
# - app/ はアーキテクチャに依らない (Dockerfile の app-files 段と同じ中身を、ソースから組んで組み立てる)
# - 本家 v2.81.x から配布形式が変わり、本体は `bun build --compile` の実行ファイル
#   (app/denpa) になった (旧形式は bun 本体 + server.js)。アーキごとに
#   本家の .github/compile.sh でコンパイルし直す (--target=bun-darwin-<arch>)
# - tarball に同梱する app/build は client だけ (サーバ側は実行ファイルに埋め込み)。
#   app/drizzle はフォークのマイグレーションを含むソース側を使う
# - ffmpeg と font と mpeg2 と licenses はアーキ別なので本家の tarball から取る
# - エージェントの arm64 は本家のものを使うが、メニューバーのアプリ (denpa-tray)
#   だけはこのツリーから組み直して差し替える (更新先がフォーク向けになる。独自拡張7)。
#   x64 のエージェントとトレイは build-osx-x64.sh が組む (トレイは Swift 版)
#
# 要るもの: bun (コンパイルにも使う)、gh (本家のリリースの取得)
set -euo pipefail

REL="${1:?フォークの版を指定してください (例 v2.76.0-x64.2)}"
UP="${2:?本家の版を指定してください (例 v2.76.0)}"
OUT="${3:?出力先を指定してください}"
BUN="${BUN:-bun}"
REL_VER="${REL#v}"
UP_VER="${UP#v}"

# 実行する場所は、組む対象のソースツリーのルート (このリポジトリ、または自動追従での本家のツリー)
mkdir -p "$OUT/dl"
rm -rf "$OUT/app"
mkdir -p "$OUT/app/src/lib/server"

echo "== アプリを組む (bun run build) =="
"$BUN" run build

echo "== app/ を組み立てる (Dockerfile の app-files 段と同じ) =="
cp -R build "$OUT/app/build"
cp package.json "$OUT/app/package.json"
cp -R drizzle "$OUT/app/drizzle"
cp server.js "$OUT/app/server.js"
for f in address compress fresh-worker hold-signals; do
  cp "src/lib/server/$f.ts" "$OUT/app/src/lib/server/$f.ts"
done

for ARCH in x64 arm64; do
  echo "== darwin-$ARCH の tarball を組む =="
  DL_FILE="$OUT/dl/denpa-${UP_VER}-darwin-${ARCH}.tar.gz"
  if ! gh release download "$UP" -R danything/denpa \
      -p "denpa-${UP_VER}-darwin-${ARCH}.tar.gz" -D "$OUT/dl" --clobber; then
    # 本家のリリースにそのアーキの tarball が無いことがある (v2.81.2 の darwin-arm64)。
    # 材料 (ffmpeg/font/mpeg2/licenses) だけなら版に依らないので、直前の版の
    # tarball で代用する (材料の版は材料同士で揃える。本体とエージェントは $UP で組む)
    PREV="$(gh api "repos/danything/denpa/releases?per_page=10" --jq "[.[].tag_name | select(. != \"$UP\")][0]")"
    echo "警告: 本家 $UP の darwin-$ARCH tarball が無いので、材料は $PREV のものを使います"
    gh release download "$PREV" -R danything/denpa \
      -p "denpa-${PREV#v}-darwin-${ARCH}.tar.gz" -D "$OUT/dl" --clobber
    DL_FILE="$OUT/dl/denpa-${PREV#v}-darwin-${ARCH}.tar.gz"
  fi
  rm -rf "$OUT/base-$ARCH"
  mkdir -p "$OUT/base-$ARCH"
  tar -xzf "$DL_FILE" -C "$OUT/base-$ARCH"

  echo "== 本体を実行ファイルにコンパイルする (bun-darwin-$ARCH) =="
  rm -rf "$OUT/compile-$ARCH"
  cp -R "$OUT/app" "$OUT/compile-$ARCH"
  # 本家の .github/compile.sh と同じ2手順。compile.sh の sed は GNU sed 前提で
  # macOS の BSD sed では動かないので、ここでは perl で同じ書き換えをする
  # dir の書き換えは import 不要の自己完結な式にする。本家 v2.90.3 で
  # adapter-bun の生成コードが変わり (dir = import.meta.dir)、dirname の
  # import が無くなったため、dirname を注入する旧式の書き換えでは
  # 未束縛参照になり起動時に ReferenceError で即死する (v2.90.3-osx.1 の欠陥)
  (cd "$OUT/compile-$ARCH" \
    && perl -pi -e 's|^export const dir = .*|export const dir = process.execPath.slice(0, process.execPath.lastIndexOf("/")) + "/build";|' build/adapter-bun.js \
    && grep -qF 'process.execPath.slice' build/adapter-bun.js \
    && "$BUN" build --compile --trim "--target=bun-darwin-$ARCH" --outfile denpa ./server.js)

  # bundle check: if the dirname import for adapter-bun is dropped from
  # the bundle, the server dies at startup with ReferenceError
  # (the v2.90.3-osx.1 defect). Fail the build instead of publishing.
  if grep -aq 'dir = dirname(process.execPath)' "$OUT/compile-$ARCH/denpa"; then
    echo "error: darwin-$ARCH bundle has an unbound dirname (adapter-bun import dropped)" >&2
    exit 1
  fi

  rm -rf "$OUT/stage-server-$ARCH"
  mkdir -p "$OUT/stage-server-$ARCH/app/build"
  cp "$OUT/compile-$ARCH/denpa" "$OUT/stage-server-$ARCH/app/denpa"
  chmod +x "$OUT/stage-server-$ARCH/app/denpa"
  cp -R "$OUT/app/build/client" "$OUT/stage-server-$ARCH/app/build/client"
  cp -R "$OUT/app/drizzle" "$OUT/stage-server-$ARCH/app/drizzle"
  cp -R "$OUT/base-$ARCH/ffmpeg" "$OUT/stage-server-$ARCH/ffmpeg"
  cp -R "$OUT/base-$ARCH/font" "$OUT/stage-server-$ARCH/font"
  cp -R "$OUT/base-$ARCH/licenses" "$OUT/stage-server-$ARCH/licenses"
  cp -R "$OUT/base-$ARCH/mpeg2" "$OUT/stage-server-$ARCH/mpeg2"
  for f in app/denpa app/build/client/robots.txt font/denpa-font.woff2 font/VERSION mpeg2/decoder.wasm ffmpeg/ffmpeg ffmpeg/ffprobe; do
    test -f "$OUT/stage-server-$ARCH/$f" || { echo "$f がありません" >&2; exit 1; }
  done
  for f in app/denpa ffmpeg/ffmpeg ffmpeg/ffprobe; do
    test -x "$OUT/stage-server-$ARCH/$f" || { echo "$f が実行できません" >&2; exit 1; }
  done
  (cd "$OUT/stage-server-$ARCH" && tar -czf "../denpa-${REL_VER}-darwin-${ARCH}.tar.gz" app ffmpeg font licenses mpeg2)
  (cd "$OUT" && shasum -a 256 "denpa-${REL_VER}-darwin-${ARCH}.tar.gz" > "denpa-${REL_VER}-darwin-${ARCH}.tar.gz.sha256")
done

echo "== エージェント (arm64) は本家のものを使い、トレイだけ差し替える =="
gh release download "$UP" -R danything/denpa \
  -p "denpa-agent-${UP_VER}-darwin-arm64.tar.gz" -D "$OUT/dl" --clobber
# トレイはこのツリー (パッチ適用済み) から組み直す。本家のバイナリのままだと
# 更新ボタンが本家の install.sh を流してしまう (独自拡張7)
swift build -c release --package-path tray/mac
TRAY_BIN="$(swift build -c release --package-path tray/mac --show-bin-path)/denpa-tray"
rm -rf "$OUT/agent-arm64"
mkdir -p "$OUT/agent-arm64"
tar -xzf "$OUT/dl/denpa-agent-${UP_VER}-darwin-arm64.tar.gz" -C "$OUT/agent-arm64"
cp "$TRAY_BIN" "$OUT/agent-arm64/denpa-tray"
chmod +x "$OUT/agent-arm64/denpa-tray"
codesign --force --sign - "$OUT/agent-arm64/denpa-tray"
(cd "$OUT/agent-arm64" && tar -czf "../denpa-agent-${REL_VER}-darwin-arm64.tar.gz" denpa-agent denpa-tray asicen LICENCE.siano LICENSE.dib0700)
(cd "$OUT" && shasum -a 256 "denpa-agent-${REL_VER}-darwin-arm64.tar.gz" > "denpa-agent-${REL_VER}-darwin-arm64.tar.gz.sha256")

ls -la "$OUT"/*.tar.gz
