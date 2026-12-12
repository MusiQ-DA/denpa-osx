#!/bin/bash
# フォークのサーバ資産を組む (両アーキ共通の app/ をソースから組み、本家のアーキ別 tarball と組み合わせる)
#
# 使い方: fork/build-release.sh <フォークの版 (例 v2.76.0-x64.2)> <本家の版 (例 v2.76.0)> <出力先ディレクトリ>
#
# - app/ はアーキテクチャに依らない (Dockerfile の app-files 段と同じ中身を、ソースから組んで組み立てる)
# - bun と ffmpeg だけがアーキに依るので、本家の darwin-x64 / darwin-arm64 の tarball から取る
# - font/ と mpeg2/ と licenses/ も本家の tarball のものを使う (アーキに依らない)
# - エージェントの arm64 は本家のものを使うが、メニューバーのアプリ (denpa-tray)
#   だけはこのツリーから組み直して差し替える (更新先がフォーク向けになる。独自拡張7)。
#   x64 のエージェントとトレイは build-osx-x64.sh が組む (トレイは Swift 版)
#
# 要るもの: bun 1.4.5 (Dockerfile の oven/bun と同じ)、gh (本家のリリースの取得)
set -euo pipefail

REL="${1:?フォークの版を指定してください (例 v2.76.0-x64.2)}"
UP="${2:?本家の版を指定してください (例 v2.76.0)}"
OUT="${3:?出力先を指定してください}"
BUN="${BUN:-bun}"
REL_VER="${REL#v}"
UP_VER="${UP#v}"

# 実行する場所は、組む対象のソースツリーのルート (このリポジトリ、または自動追従での本家のツリー)
mkdir -p "$OUT/dl" "$OUT/app/src/lib/server"

echo "== アプリを組む (bun run build) =="
"$BUN" run build

echo "== app/ を組み立てる (Dockerfile の app-files 段と同じ) =="
rm -rf "$OUT/app/build" "$OUT/app/drizzle"
cp -R build "$OUT/app/build"
cp package.json "$OUT/app/package.json"
cp -R drizzle "$OUT/app/drizzle"
cp server.js "$OUT/app/server.js"
for f in address compress fresh-worker hold-signals; do
  cp "src/lib/server/$f.ts" "$OUT/app/src/lib/server/$f.ts"
done

for ARCH in x64 arm64; do
  echo "== darwin-$ARCH の tarball を組む =="
  gh release download "$UP" -R danything/denpa \
    -p "denpa-${UP_VER}-darwin-${ARCH}.tar.gz" -D "$OUT/dl" --clobber
  rm -rf "$OUT/base-$ARCH"
  mkdir -p "$OUT/base-$ARCH"
  tar -xzf "$OUT/dl/denpa-${UP_VER}-darwin-${ARCH}.tar.gz" -C "$OUT/base-$ARCH"
  rm -rf "$OUT/base-$ARCH/app"
  cp -R "$OUT/app" "$OUT/base-$ARCH/app"
  (cd "$OUT/base-$ARCH" && tar -czf "../denpa-${REL_VER}-darwin-${ARCH}.tar.gz" app bun ffmpeg font licenses mpeg2)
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
