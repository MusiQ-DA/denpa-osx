#!/bin/sh
# denpa-agent / denpa-tray を Intel Mac (osx-x64) 向けにビルドする。
# 公式は osx-arm64 のみ配布。
#
# .NET 11 は macOS 13 (Ventura) がサポート対象外なので、Ventura を正式に
# サポートする .NET 9 SDK で組む (対象フレームワークも net9.0 に下げている。
# agent/Denpa.Agent/Denpa.Agent.csproj と tray/Denpa.Tray/Denpa.Tray.csproj)。
# 出来上がるバイナリの最低 macOS は 12.0 で、細工なしに Ventura で動く。
set -e
cd "$(dirname "$0")"
DOTNET=${DOTNET:-"$HOME/dotnet-sdk9/dotnet"}
TAG=${TAG:-v2.76.0-x64.1}
"$DOTNET" publish agent/Denpa.Agent/Denpa.Agent.csproj -c Release -r osx-x64 -p:InformationalVersion="$TAG" -o out-x64-net9
"$DOTNET" publish tray/Denpa.Tray/Denpa.Tray.csproj -c Release -r osx-x64 -p:InformationalVersion="$TAG" -o out-x64-net9-tray
# 配るメニューバーのアプリは、本家と同じく Swift 版 (tray/mac) にする。.NET 版
# (tray/Denpa.Tray) は Windows の通知領域用で、macOS では起動直後に
# kernel32.dll が無くて落ちる (実測済み)。組むこと自体はソースの確認として
# 残すが、出来上がりの置き場には Swift 版を上書きする。
# Swift 版は更新先がフォーク向けになる (独自拡張7)
swift build -c release --package-path tray/mac --arch x86_64
cp "$(swift build -c release --package-path tray/mac --arch x86_64 --show-bin-path)/denpa-tray" out-x64-net9-tray/denpa-tray
file out-x64-net9/denpa-agent out-x64-net9-tray/denpa-tray
