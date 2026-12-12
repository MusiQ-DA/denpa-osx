#!/usr/bin/env python3
"""denpa フォークのパッチを当てる (自動追従 Actions と手元の作業で共用)。

使い方:
  apply_patches.py tree <ソースツリー>   … csproj (net9.0 化) と install.sh、版番号の読み方
  apply_patches.py server <展開済み本体> … 版番号の読み方 (通知をフォーク向けに)
  apply_patches.py extensions <ソースツリー> <パッチの置き場> … 独自拡張 (fork/extensions/)

アンカーが見つからなければ例外で落ちる (本家側の変更に気づけるように)。
"""
import pathlib
import sys

FORK_REPO = "MusiQ-DA/denpa-osx"
GITHUB_API = f"https://api.github.com/repos/{FORK_REPO}"


def patch_tree(root: pathlib.Path) -> None:
    agent = root / "agent/Denpa.Agent/Denpa.Agent.csproj"
    a = agent.read_text()
    assert "<TargetFramework>net11.0</TargetFramework>" in a, "agent TFM anchor"
    a = a.replace("<TargetFramework>net11.0</TargetFramework>",
                  "<TargetFramework>net9.0</TargetFramework>", 1)
    note = """
    <!-- フォークの変更: 対象フレームワークは net9.0。.NET 11 は macOS 13 (Ventura) が
         サポート対象外なので、Ventura を正式にサポートする .NET 9 で組む (公式の
         darwin-x64 バイナリは最低 macOS 14)。 -->
</Project>"""
    a = a.rstrip()
    assert a.endswith("</Project>")
    a = a[: -len("</Project>")] + note + "\n"
    agent.write_text(a)

    tray = root / "tray/Denpa.Tray/Denpa.Tray.csproj"
    t = tray.read_text()
    assert "<TargetFramework>net11.0</TargetFramework>" in t, "tray TFM anchor"
    t = t.replace("<TargetFramework>net11.0</TargetFramework>",
                  "<TargetFramework>net9.0</TargetFramework>", 1)
    tnote = """
    <!-- フォークの変更: エージェントと同じく net9.0 で組む (.NET 11 は Ventura 非対応のため)。 -->
</Project>"""
    t = t.rstrip()
    assert t.endswith("</Project>")
    t = t[: -len("</Project>")] + tnote + "\n"
    tray.write_text(t)

    sh = root / "install.sh"
    s = sh.read_text()
    assert "\nREPO=danything/denpa\n" in s, "REPO anchor"
    s = s.replace("\nREPO=danything/denpa\n",
                  f"\n# フォークの変更: 取得先はこのフォーク (Intel Mac 用の tarball をここで配る)\nREPO={FORK_REPO}\n", 1)
    old_gate = """  # エージェントとトレイは .NET 11 の Native AOT で、既定の最低バージョンが macOS 14 (bun と同梱の ffmpeg は 13 から動く)
  mac_ver=$(sw_vers -productVersion)
  [ "${mac_ver%%.*}" -ge 14 ] 2>/dev/null || die "macOS 14 (Sonoma) 以降が要ります (この Mac は $mac_ver)\""""
    assert old_gate in s, "gate anchor"
    new_gate = """  # エージェントとトレイは .NET 11 の Native AOT で、既定の最低バージョンが macOS 14 (bun と同梱の ffmpeg は 13 から動く)
  # フォークの変更: エージェントとトレイは .NET 9 で組み直して最低 macOS が 12 なので、門は bun / ffmpeg に合わせて 13 (Ventura) まで下げる
  mac_ver=$(sw_vers -productVersion)
  [ "${mac_ver%%.*}" -ge 13 ] 2>/dev/null || die "macOS 13 (Ventura) 以降が要ります (この Mac は $mac_ver)\""""
    s = s.replace(old_gate, new_gate, 1)
    old_env = """      "DENPA_VERSION=$version" \\"""
    assert old_env in s, "env anchor"
    new_env = """      "DENPA_VERSION=$version" \\
      "DENPA_GITHUB_API=""" + GITHUB_API + """\" \\"""
    s = s.replace(old_env, new_env, 1)
    old_stamp = "  if grep -Eq '^[0-9]+\\.[0-9]+\\.[0-9]+$' <<<\"$version\"; then version=\"v$version\"; else version=dev; fi"
    assert old_stamp in s, "version stamp anchor"
    new_stamp = "  # フォークの変更: 接尾辞つきの版 (例: 2.76.0-osx.1) も版として刻む (素のままだと dev になり、更新通知が止まる)\n  if grep -Eq '^[0-9]+\\.[0-9]+\\.[0-9]+(-[0-9A-Za-z.-]+)?$' <<<\"$version\"; then version=\"v$version\"; else version=dev; fi"
    s = s.replace(old_stamp, new_stamp, 1)
    sh.write_text(s)

    # 版番号の読み方 (フォークの版番号も読めるように。ソースから組む経路用。
    # tarball を使い回す経路では patch_server が組んだものに同じ変更を当てる)
    upd = root / "src/lib/server/update.ts"
    u = upd.read_text()
    old_re = r"/^v?(\d+)\.(\d+)\.(\d+)$/"
    assert u.count(old_re) == 1, "update.ts regex anchor"
    u = u.replace(old_re, r"/^v?(\d+)\.(\d+)\.(\d+)(?:-.*)?$/", 1)
    upd.write_text(u)
    print("tree patches OK")


def patch_extensions(root: pathlib.Path, patch_dir: pathlib.Path) -> None:
    """独自拡張 (fork/extensions/*.patch) を名前順に当てる。

    当たらなければ git apply が失敗して例外で落ちる (本家側の変更に気づけるように)。
    """
    import subprocess

    patches = sorted(patch_dir.glob("*.patch"))
    assert patches, "extension patches not found"
    for patch in patches:
        subprocess.run(
            ["git", "apply", "--check", str(patch.resolve())],
            cwd=root, check=True,
        )
        subprocess.run(
            ["git", "apply", str(patch.resolve())], cwd=root, check=True
        )
        print(f"extension patch OK: {patch.name}")


def patch_server(root: pathlib.Path) -> None:
    chunk = root / "app/build/server/chunks/update.js"
    s = chunk.read_text()
    old = r"/^v?(\d+)\.(\d+)\.(\d+)$/"
    assert s.count(old) == 1, "update.js regex anchor"
    # フォークの版番号 (v2.76.0-x64.1 のような後ろ付き) も読めるようにする。
    # これが無いと版番号の比較が無効になり、通知が永遠に出ない。
    s = s.replace(old, r"/^v?(\d+)\.(\d+)\.(\d+)(?:-.*)?$/", 1)
    chunk.write_text(s)
    print("server patch OK")


if __name__ == "__main__":
    mode, path = sys.argv[1], pathlib.Path(sys.argv[2])
    if mode == "tree":
        patch_tree(path)
    elif mode == "server":
        patch_server(path)
    elif mode == "extensions":
        patch_extensions(path, pathlib.Path(sys.argv[3]))
    else:
        raise SystemExit(f"unknown mode: {mode}")
