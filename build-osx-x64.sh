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
TAG=${TAG:-v2.72.1-x64.2}
"$DOTNET" publish agent/Denpa.Agent/Denpa.Agent.csproj -c Release -r osx-x64 -p:InformationalVersion="$TAG" -o out-x64-net9
"$DOTNET" publish tray/Denpa.Tray/Denpa.Tray.csproj -c Release -r osx-x64 -p:InformationalVersion="$TAG" -o out-x64-net9-tray
file out-x64-net9/denpa-agent out-x64-net9-tray/denpa-tray
