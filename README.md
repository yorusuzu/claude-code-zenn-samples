# claude-code-zenn-samples

Zenn の記事で紹介している、Claude Code のサブエージェント運用と、Zenn の GitHub 連携の運用のサンプルです。
各ディレクトリの中身を自分のプロジェクトにコピーし、役割名や出力先ディレクトリなどを書き換えて使います。

| ディレクトリ | 内容 | 対応する記事 |
|---|---|---|
| [`claude-code-main-session-as-pm/`](claude-code-main-session-as-pm/) | メインセッションを PM（オーケストレーター）に固定する `CLAUDE.md` テンプレート | [Claude Codeでサブエージェントが増えたら、メインセッションをPMに固定する](https://zenn.dev/yorusuzu/articles/claude-code-main-session-as-pm) |
| [`claude-code-subagent-file-handoff/`](claude-code-subagent-file-handoff/) | researcher / writer / reviewer の 3 つのサブエージェント定義と、ファイル経由の受け渡しの例 | [Claude Codeのサブエージェント間はファイル経由で受け渡す](https://zenn.dev/yorusuzu/articles/claude-code-subagent-file-handoff) |
| [`zenn-github-deploy-rate-limit/`](zenn-github-deploy-rate-limit/) | Zenn の記事を push する前に、直近 24 時間に公開した記事の数を数える Node.js スクリプト（依存なし） | [ZennのGitHub連携で「投稿数の上限に達したためデプロイされませんでした」と通知された記録と、push前の確認スクリプト](https://zenn.dev/yorusuzu/articles/zenn-github-deploy-rate-limit) |
| [`claude-code-subagent-permissions/`](claude-code-subagent-permissions/) | サブエージェントの `tools`・`disallowedTools`・`permissions.deny`・PreToolUse hook が効くかを確かめる検証用プロジェクト（定義、設定、hook、集計スクリプト） | [Claude Codeのサブエージェントの権限設定は効くか。tools・disallowedTools・denyを実行して確かめた](https://zenn.dev/yorusuzu/articles/claude-code-subagent-permissions-test) |
| [`claude-code-subagent-hook-log/`](claude-code-subagent-hook-log/) | サブエージェントの起動と終了を JSON Lines で記録する hook スクリプトと設定例（依存なし） | [Claude Codeのサブエージェントの起動と終了をhookでログに残す（Windows 11で動かした記録）](https://zenn.dev/yorusuzu/articles/claude-code-subagent-hook-log) |
| [`claude-code-exit-codes/`](claude-code-exit-codes/) | `claude -p` の終了コード・`is_error`・`subtype`・`permission_denials` を条件別に記録する検証用スクリプトと、実測の出力（fixtures）、判定スクリプト（依存なし） | [claude -p の失敗は終了コードで分かるか: is_error・subtype・permission_denials を条件別に実測](https://zenn.dev/yorusuzu/articles/claude-code-p-exit-code-is-error-subtype) |
| [`claude-code-subagent-errors/`](claude-code-subagent-errors/) | サブエージェント定義の `tools` と Agent ツールの `subagent_type` による起動エラーを再現・判定する検証用スクリプトと、実測の出力（fixtures）、判定スクリプト（依存なし） | [Claude Code のサブエージェントが起動しない: zero tools と subagent_type is required](https://zenn.dev/yorusuzu/articles/claude-code-subagent-spawn-errors) |
| [`claude-code-permission-rule-errors/`](claude-code-permission-rule-errors/) | 書式の壊れた権限ルールを設定ファイルに書き、警告の出方と deny が効くかを記録する検証用スクリプトと、実測の出力（fixtures）、判定スクリプト（依存なし） | [Claude Codeの Invalid permission rule was skipped を実測: 書式ミスのdenyは効かない](https://zenn.dev/yorusuzu/articles/claude-code-invalid-permission-rule-skipped) |
| [`claude-code-ai-article-review-record/`](claude-code-ai-article-review-record/) | レビューの指摘を種類別に数え、2 人の分類の一致率と Cohen の κ を出す集計スクリプトと、固定した分類規則（`RULES.md`）、自己テスト（依存なし） | [AI に書かせた記事 20 本の公開前レビュー記録: 必須の指摘を種類別に数えてチェック表にした（1 リポジトリの記録）](https://zenn.dev/yorusuzu/articles/claude-code-ai-article-review-record) |
| [`claude-code-agents-flag-json/`](claude-code-agents-flag-json/) | `claude --agents` の JSON で渡したサブエージェントを `claude -p` で呼べるか、同名の `.claude/agents/` との優先、`tools`・`disallowedTools`、PowerShell 5.1 と Git Bash の引用符を測る実行器と、偽の `claude` を使う自己検査、測定に使った定義（依存なし） | [claude --agents が PowerShell 5.1 で Invalid --agents configuration になる](https://zenn.dev/yorusuzu/articles/claude-code-agents-flag-json-subagent) |
| [`claude-code-p-subagent-bg-exit/`](claude-code-p-subagent-bg-exit/) | サブエージェントの長いコマンドが前景のタイムアウトでバックグラウンドに移ったとき、`claude -p` が終了コード 0 で完了前に終わるかを、`BASH_DEFAULT_TIMEOUT_MS` を縮めて測る実行器と、偽の `claude` を使う自己検査、測定に使った定義（依存なし） | [claude -p が終了コード 0 で先に終わった: サブエージェントの背景コマンドを縮小再現（2.1.326）](https://zenn.dev/yorusuzu/articles/claude-code-p-subagent-background-exit-code) |
| [`claude-code-p-usage-subagent/`](claude-code-p-usage-subagent/) | `claude -p` の `result` の `usage`・`modelUsage`・`total_cost_usd` のうち、サブエージェントの分が入るのはどれかを、stream-json のメッセージごとの usage（`message.id` で重複を除く）と突き合わせる実行器と集計・分類のスクリプト、偽の `claude` を使う自己検査、測定に使った定義（依存なし） | [claude -p の usage はサブエージェントのトークンを数えなかった: modelUsage と突き合わせて実測（2.1.326）](https://zenn.dev/yorusuzu/articles/claude-code-p-usage-subagent-modelusage) |
| [`claude-code-p-hooks-events/`](claude-code-p-hooks-events/) | Claude Code の hooks の 19 イベントを `claude -p` で登録し、どれが発火したかを印のファイルと stream-json の `hook_started`・`hook_response` で数える実行器と集計・分類のスクリプト、印を付ける hook（`hooks/mark.mjs`）、偽の `claude` を使う自己検査、測定に使った定義（依存なし） | [Claude Code の hooks を claude -p で実測: PermissionRequest・SessionEnd も発火](https://zenn.dev/yorusuzu/articles/claude-code-p-hooks-events) |

## 動作確認の範囲

確認した内容と、確認していない内容は、各ディレクトリの `VERIFIED.md` に書いています。

- `claude-code-main-session-as-pm/` と `claude-code-subagent-file-handoff/` は、Markdown ファイルだけのサンプルです。Claude Code 本体でこのサンプルをそのまま動かして、サブエージェントを連携させる検証はしていません。
- `zenn-github-deploy-rate-limit/` は、使い捨てのリポジトリでスクリプトを実行して確認しています。数えた結果は Zenn の判定とは一致しません（詳しくは同フォルダの `README.md`）。
- `claude-code-subagent-permissions/` と `claude-code-subagent-hook-log/` は、Windows 11 で Claude Code CLI 2.1.293 を `claude -p`（haiku）で各 1 回実行した結果です。別の版や条件で同じ結果になるとは限りません。
- `claude-code-exit-codes/` は、Windows 11 で Claude Code CLI 2.1.293 を 25 回起動した結果です（モデルを呼んだのは 14 回、haiku）。どの起動も 1 回ずつで、別の版や条件で同じ結果になるとは限りません。
- `claude-code-subagent-errors/` は、Windows 11 で Claude Code CLI 2.1.293 を `claude -p`（haiku）で 14 ケース実行した結果です（S0 だけ 2 回、モデルを使う実行は 15 回。それ以外は各 1 回）。別の版や条件で同じ結果になるとは限りません。
- `claude-code-permission-rule-errors/` は、Windows 11 で Claude Code CLI 2.1.293 を 59 回起動した結果です（`claude doctor` と `claude -p`。モデルを呼んだのは 21 回、haiku）。どのケースも 1 回ずつで、別の版や条件で同じ結果になるとは限りません。
- `claude-code-ai-article-review-record/` は、Claude Code を起動しない Node.js のスクリプトです。Windows 11・Node.js v24.18.0 で、同フォルダの `selftest.mjs`（`fixtures/` を使う 72 項目）がすべて通ることを確認しています。元の記録（指摘の一覧と分類の CSV）を公開していないため、このフォルダには `VERIFIED.md` を置いていません。
- `claude-code-agents-flag-json/` は、Windows 11 で Claude Code CLI 2.1.326 を 7 回起動した結果です（`--version`・`--help` を含む。モデルを呼んだのは 3 回、haiku）。どのケースも 1 回ずつで、別の版や条件で同じ結果になるとは限りません。測定の後に `sandbox.mjs` を 1 か所直しています（同フォルダの `VERIFIED.md`）。
- `claude-code-p-subagent-bg-exit/` は、Windows 11 で Claude Code CLI 2.1.326 を 8 回起動した結果です（`--version` を含む。モデルを呼んだのは 7 回、haiku。1 回は依頼文の不備で無効）。3 秒のタイムアウトと 10 秒のコマンドに縮めた再現で、どのケースも 1 回ずつです。別の版・尺度・条件で同じ結果になるとは限りません。
- `claude-code-p-usage-subagent/` は、Windows 11 で Claude Code CLI 2.1.326 を 7 回起動した結果です（`--version` を含む。モデルを呼んだのは 6 回、haiku）。どのケースも 1 回ずつです。`total_cost_usd`・`costUSD` はクライアント側の推定値で、Pro・Max の枠の消費や請求額は分かりません。別の版や条件で同じ結果になるとは限りません。
- `claude-code-p-hooks-events/` は、Windows 11 で Claude Code CLI 2.1.326 を 7 回起動した結果です（`--version` を含む。モデルを呼んだのは 6 回、haiku）。どのケースも 1 回ずつです。hook の `timeout` は全イベント 10 秒で、測っていないイベントは「発火しない」とは確かめていません。別の版や条件で同じ結果になるとは限りません。

## AI の利用について

このリポジトリのファイルは、Claude Code（AI）が作成し、人間が内容を確認して公開しています。

## ライセンス

[MIT License](LICENSE)
