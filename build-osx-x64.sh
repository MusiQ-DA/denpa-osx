#!/bin/sh
# denpa-agent を Intel Mac (osx-x64) 向けにビルドする。
# 公式は osx-arm64 のみ配布。ソースの変更は不要で、RID の指定だけで x86_64 になる
# (Native AOT、.NET 11 SDK が必要。arm64 ホストからクロスコンパイル可)。
set -e
cd "."
DOTNET=/Users/hiroya/dotnet-sdk/dotnet
TAG=2.72.1
"" publish agent/Denpa.Agent/Denpa.Agent.csproj -c Release -r osx-x64 -p:InformationalVersion="" -o out-x64
file out-x64/denpa-agent
