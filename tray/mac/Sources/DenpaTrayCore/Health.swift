// denpa の様子と、それをメニューバーに出す文言。文言は Windows の通知領域のアプリ (tray/Denpa.Tray/Health.cs) とそろえる。

import Foundation

/// denpa の `GET /api/health` の答えのうち、メニューバーに出すもの。
/// 新しいバージョンがあるかは denpa が GitHub の releases/latest と見比べた結果 (src/lib/server/update.ts) をそのまま使い、ここでは比べない
public struct Health: Equatable, Sendable {
    public let version: String
    /// 新しいバージョン (`v2.31.0` の形)。無ければ nil
    public let latest: String?
    public let recording: Int
    public let encoding: Int

    public init(version: String, latest: String?, recording: Int, encoding: Int) {
        self.version = version
        self.latest = latest
        self.recording = recording
        self.encoding = encoding
    }

    /// 読む。`ok` が true でなければ nil (動いていないのと同じに扱う)。
    /// 足りない項目は無いものとして読む (古い denpa には `encoding` が無い)
    public static func parse(_ data: Data) -> Health? {
        guard let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let ok = root["ok"] as? NSNumber, CFGetTypeID(ok) == CFBooleanGetTypeID(), ok.boolValue
        else { return nil }
        let update = root["update"] as? [String: Any]
        return Health(
            version: root["version"] as? String ?? "?",
            latest: update?["version"] as? String,
            recording: count(root["recording"]),
            encoding: count(root["encoding"])
        )
    }

    private static func count(_ value: Any?) -> Int {
        guard let number = value as? NSNumber, CFGetTypeID(number) == CFNumberGetTypeID() else { return 0 }
        return number.intValue
    }
}

/// 別の機械で動く denpa を見るための宛先。`--remote <URL>` で起こされたときに使う。
/// 更新は `--ssh <宛先>` があるときだけ出せる (その機械へ SSH で入り、install.sh を sudo で流す)
public struct RemoteTarget: Equatable, Sendable {
    /// denpa の入口 (`http://192.168.0.66:3000` の形。末尾の `/` は落とす)
    public let baseURL: URL
    /// 更新を流す SSH の宛先 (`user@host` の形)。無ければ様子を見るだけ
    public let sshDestination: String?

    public init?(baseURL: URL, sshDestination: String?) {
        guard let scheme = baseURL.scheme, scheme == "http" || scheme == "https",
              baseURL.host != nil
        else { return nil }
        var text = baseURL.absoluteString
        while text.hasSuffix("/") { text.removeLast() }
        guard let normalized = URL(string: text) else { return nil }
        self.baseURL = normalized
        self.sshDestination = sshDestination.flatMap { $0.isEmpty ? nil : $0 }
    }

    /// 引数から読む。`--remote <URL>` が無ければ nil (同じ機械の denpa を見る)。
    /// `--ssh <宛先>` は `--remote` と組でだけ意味を持つ
    public static func parse(arguments: [String]) -> RemoteTarget? {
        var remote: String?
        var ssh: String?
        var index = 0
        while index < arguments.count {
            switch arguments[index] {
            case "--remote" where index + 1 < arguments.count:
                remote = arguments[index + 1]
                index += 2
            case "--ssh" where index + 1 < arguments.count:
                ssh = arguments[index + 1]
                index += 2
            default:
                index += 1
            }
        }
        guard let remote, let url = URL(string: remote) else { return nil }
        return RemoteTarget(baseURL: url, sshDestination: ssh)
    }

    /// 様子を呼ぶ URL
    public var healthURL: URL { baseURL.appendingPathComponent("api/health") }
    /// ブラウザで開く URL
    public var openURL: URL { baseURL }
    /// メニューに出す相手の名前 (ホストと、書かれていればポート)
    public var label: String {
        let host = baseURL.host ?? baseURL.absoluteString
        return baseURL.port.map { "\(host):\($0)" } ?? host
    }
    /// 更新の項目を出せるか。SSH の宛先が無いと、別の機械では install.sh を流せない
    public var canUpdate: Bool { sshDestination != nil }
}

public enum Words {
    /// メニューの先頭に出す 1 行 (選べない)。答えが無ければ、応答しないと出す
    public static func summary(_ health: Health?) -> String {
        summary(health, remoteLabel: nil)
    }

    /// 別の機械の denpa を見るときは、相手の名前を添える
    public static func summary(_ health: Health?, remoteLabel: String?) -> String {
        let suffix = remoteLabel.map { " (\($0))" } ?? ""
        guard let health else { return "denpa が応答しません\(suffix)" }
        var line = "denpa \(health.version)\(suffix)"
        if health.recording > 0 { line += "・録画中 \(health.recording) 本" }
        if health.encoding > 0 { line += "・エンコード中 \(health.encoding) 本" }
        return line
    }

    /// メニューの更新の項目
    public static func updateItem(_ latest: String) -> String {
        "\(latest) に更新…"
    }

    /// 新しいバージョンが分かっていないときの更新の項目。別の機械を見るときは、
    /// 相手の denpa が古くて更新通知を出せないことがあるので、項目だけは出す
    public static let updateItemUnknown = "denpa を更新…"

    /// 更新を始める前に確かめる文。録画もエンコードもしていなければ nil (確かめずに始める)。
    /// 録画は止めない。install.sh が録画の終わりを待ってから入れ替える (mac_stop。本体は SIGTERM を受けると録画を待つ)。
    /// エンコードは待たずに止まり、起動し直したあとで最初からやり直しになる (encoder.ts の requeueOrphanedJobs) ので、そう言って選んでもらう
    public static func askBeforeUpdate(_ health: Health) -> String? {
        if health.recording == 0 && health.encoding == 0 { return nil }
        var text = ""
        if health.recording > 0 { text += "録画中です (\(health.recording) 本)。録画が終わるまで待ってから入れ替えます。\n" }
        if health.encoding > 0 { text += "エンコード中です (\(health.encoding) 本)。更新するとエンコードを中断し、更新のあとで最初からやり直します。\n" }
        return text + "\n更新しますか"
    }
}

public enum Installer {
    /// 更新に流すシェルスクリプト (Terminal で開く .command)。入れたときと同じ install.sh の 1 行 (docs/install-mac.md)。
    /// sudo のパスワードを聞き、録画を待つ間の表示と結果を Terminal に出す。ブラウザは開かない。
    /// 読み込まれたら自分を消す。失敗したら Enter を押すまで閉じない
    /// フォークの変更: 取得先はこのフォーク (MusiQ-DA/denpa-osx)。本家のままだと、フォークの更新通知から更新すると本家版に入れ替わって独自拡張が抜けてしまう
    public static let command = command(sshDestination: nil)

    /// 別の機械の denpa を更新するときは、SSH で入って同じ 1 行を流す。
    /// sudo のパスワードは、入った先の機械のものを Terminal で聞く。
    /// 録画を待つ間も接続が切れないよう、SSH の生存確認を送る
    public static func command(sshDestination: String?) -> String {
        let line = "curl -fsSL https://raw.githubusercontent.com/MusiQ-DA/denpa-osx/osx/install.sh | sudo bash -s -- --no-open"
        let run = sshDestination.map { "ssh -t -o ServerAliveInterval=30 \(Pairing.quote($0)) '\(line)'" } ?? line
        return """
            #!/bin/bash
            # denpa-tray が書いた (denpa を更新するために Terminal で開く)
            rm -f "$0"
            \(run) || {
              echo
              read -r -p '更新できませんでした。Enter で閉じます'
            }

            """
    }
}

/// エージェントだけ入れたとき (install.sh --agent-only) の文言。denpa はこの Mac にいないので、エージェントが応答するかと、
/// 別の機械の denpa に登録するための URL を出す (docs/agent.md「登録用の URL を出す」)。Windows (tray/Denpa.Tray/Health.cs の AgentWords) とそろえる
public enum AgentWords {
    /// メニューの先頭に出す 1 行 (選べない)。組んだ denpa があるかは出さない (このアプリは組んだ相手の一覧を読めない)
    public static func summary(_ answering: Bool) -> String {
        answering ? "エージェントが応答しています" : "エージェントが応答しません"
    }

    /// メニューの、登録用の URL を出す項目
    public static let pairItem = "登録用の URL を表示…"
}

public enum Pairing {
    /// エージェントのポート (install.sh の PORT と同じ)。応答を見るときに TLS で繋ぐ
    public static let port: UInt16 = 25252

    /// 登録用の URL と QR を出すシェルスクリプト (Terminal で開く .command)。`sudo denpa-agent --pair` を流す
    /// (合言葉の入ったファイルは root だけが読めるので)。`tunersFile` はエージェントの `TUNERS_FILE` (install.sh が渡す。
    /// 合言葉はその隣の tls/pair-token)。`--pair` は標準出力が端末のときだけ QR を描くので、出力はそのまま Terminal に出す。
    /// 読み込まれたら自分を消す。読み終えるまで閉じない
    public static func command(agent: String, tunersFile: String?) -> String {
        let environment = tunersFile.map { $0.isEmpty ? "" : "env TUNERS_FILE=\(quote($0)) " } ?? ""
        return """
            #!/bin/bash
            # denpa-tray が書いた (エージェントの登録用の URL を出すために Terminal で開く)
            rm -f "$0"
            sudo \(environment)\(quote(agent)) --pair
            echo
            echo 'denpa の設定の「受信」にある「エージェントを追加」に、この URL を貼るか QR を読ませてください。#pair= の後ろは合言葉なので、人に見せないでください'
            read -r -p 'Enter で閉じます'

            """
    }

    /// シェルの 1 語にする ('…' で囲み、中の ' は '\'' にする)
    static func quote(_ text: String) -> String {
        // Swift の "\'" は ' だけになるので、'\'' は生の文字列で書く
        "'" + text.replacingOccurrences(of: "'", with: #"'\''"#) + "'"
    }
}
