# ライセンス

## このフォルダのコード

MIT License（作者: yorusuzu）。

- `sandbox.mjs`・`redact.mjs`・`check-parents.mjs` は、記事 18 の `samples/claude-code-agents-flag-json/` の同名のファイル（同じ作者、MIT License）をコピーして、接頭辞（`k20-`・`zz-a20-`）だけを調整したものです。
- `claude-run.mjs`・`fake-claude.mjs`・`selftest.mjs`・`run-u.mjs`・`fixtures.mjs` は、記事 18 の `claude-run.mjs`・`fake-claude.mjs`・`selftest.mjs`・`run-k2.mjs`・`fixtures.mjs` をもとに、この記事用に書き直したものです。記事 19 の `samples/claude-code-p-subagent-bg-exit/`（同じ作者、MIT License）から、費用の数え方の改良、`stop-rules.mjs` の形、`--public-layout` の自己検査を取り込みました。
- `summarize-usage.mjs`・`classify-usage.mjs`・`fixtures/` は、この記事のために書いたものです（`summarize-usage.mjs` は記事 18 の `summarize-stream.mjs` の一部を元にしています）。
- どれも記事 18・19 のフォルダからは import しておらず、そのフォルダも変えていません。

## 依存

| 名前 | 用途 | ライセンス | 備考 |
|---|---|---|---|
| Node.js の標準モジュール（`node:fs`、`node:path`、`node:child_process`、`node:crypto`、`node:os`、`node:url`） | すべて | MIT（Node.js） | 外部の npm パッケージは使わない（`package.json` も無い） |
| Git（`git init`、`git config --global --get` の読み取りだけ） | 使い捨てフォルダの `git init`。`redact.mjs` が伏せる値（git の名前とメール）を知るため | GPL-2.0（Git） | 同梱しない。値は伏せ字に使うだけで、表示・保存しない |
| Git Bash（Git for Windows の `bash.exe`） | 起動の文字列を渡すシェル | GPL-2.0 など（Git for Windows） | 同梱しない |
| Windows PowerShell 5.1 | 子孫のプロセスの検査（`Get-CimInstance`）だけ | Windows の一部 | 同梱しない。`claude` の起動には使わない |
| Claude Code（`claude`） | 測定の対象として起動する（`run-u.mjs --layer0`・`--run` だけ） | Anthropic の利用規約に従う | 同梱・再配布しない |
