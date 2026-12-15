# ライセンス

## このフォルダのコード

MIT License（作者: yorusuzu）。

- `sandbox.mjs`・`redact.mjs`・`check-parents.mjs` は、記事 18 の `samples/claude-code-agents-flag-json/` の同名のファイル（同じ作者、MIT License）をコピーして、接頭辞（`k19-`・`zz-a19-`）だけを調整したものです（`sandbox.mjs` は、2026-12-14 にリポジトリの根の判定を直した版）。
- `claude-run.mjs`・`fake-claude.mjs`・`selftest.mjs`・`run-k1.mjs`・`fixtures.mjs`・`summarize-stream.mjs` は、記事 18 の `claude-run.mjs`・`fake-claude.mjs`・`selftest.mjs`・`run-k2.mjs`・`fixtures.mjs`・`summarize-stream.mjs` をもとに、この記事用に書き直したものです。`stop-rules.mjs`・`classify-outcome.mjs`・`fixtures/` は、この記事のために書いたものです。
- どれも記事 18 のフォルダからは import しておらず、そのフォルダも変えていません。

## 依存

| 名前 | 用途 | ライセンス | 備考 |
|---|---|---|---|
| Node.js の標準モジュール（`node:fs`、`node:path`、`node:child_process`、`node:crypto`、`node:os`、`node:url`） | すべて | MIT（Node.js） | 外部の npm パッケージは使わない（`package.json` も無い） |
| Git（`git init`、`git config --global --get` の読み取りだけ） | 使い捨てフォルダの `git init`。`redact.mjs` が伏せる値（git の名前とメール）を知るため | GPL-2.0（Git） | 同梱しない。値は伏せ字に使うだけで、表示・保存しない |
| Git Bash（Git for Windows の `bash.exe`）、Windows PowerShell 5.1 | 起動の文字列を渡すシェル。観察窓のプロセスの数え上げ（`Get-CimInstance Win32_Process`） | GPL-2.0 など（Git for Windows）／Windows の一部 | 同梱しない |
| Claude Code（`claude`） | 測定の対象として起動する（`run-k1.mjs --layer0`・`--run` だけ） | Anthropic の利用規約に従う | 同梱・再配布しない |
