# ライセンス

## このフォルダのコード

MIT License（作者: yorusuzu）。

- `sandbox.mjs`・`redact.mjs`・`check-parents.mjs` は、記事 20 の `samples/claude-code-p-usage-subagent/` の同名のファイル（同じ作者、MIT License）をコピーして、接頭辞（`k21-`・`zz-a21-`）と先頭の説明だけを調整したものです。
- `claude-run.mjs`・`fake-claude.mjs`・`selftest.mjs`・`stop-rules.mjs`・`fixtures.mjs` は、記事 20 の同名のファイルを複製して、この記事用に書き直したものです。`run-h.mjs` は記事 20 の `run-u.mjs` を複製して書き直したものです。
- `summarize-hooks.mjs` は、記事 20 の `summarize-usage.mjs` の一部（出力の読み取り、ツールの呼び出しと `result` の要約）を元に書いたものです。`classify-hooks.mjs`・`hooks/mark.mjs`・`fixtures/CLAUDE.md` は、この記事のために書いたものです。`fixtures/notes.txt` は記事 20 と同じ、`fixtures/agents.json` は記事 20 のものの名前と説明を変えたものです。
- どれも記事 20 のフォルダからは import しておらず、そのフォルダも変えていません。

## 依存

| 名前 | 用途 | ライセンス | 備考 |
|---|---|---|---|
| Node.js の標準モジュール（`node:fs`、`node:path`、`node:child_process`、`node:crypto`、`node:os`、`node:url`） | すべて。印の hook（`hooks/mark.mjs`）は `node:fs` だけ | MIT（Node.js） | 外部の npm パッケージは使わない（`package.json` も無い） |
| Git（`git init`、`git config --global --get` の読み取りだけ） | 使い捨てフォルダの `git init`。`redact.mjs` が伏せる値（git の名前とメール）を知るため | GPL-2.0（Git） | 同梱しない。値は伏せ字に使うだけで、表示・保存しない |
| Git Bash（Git for Windows の `bash.exe`） | 起動の文字列を渡すシェル。`selftest.mjs` は hook の `command` の文字列をこのシェルで実行して確かめる | GPL-2.0 など（Git for Windows） | 同梱しない |
| Windows PowerShell 5.1 | 子孫のプロセスの検査（`Get-CimInstance`）だけ | Windows の一部 | 同梱しない。`claude` の起動には使わない |
| Claude Code（`claude`） | 測定の対象として起動する（`run-h.mjs --layer0`・`--run` だけ） | Anthropic の利用規約に従う | 同梱・再配布しない |
