---
name: zz-a18-file-ro
description: File-defined test agent with a tools allowlist that has no Write.
tools: Read
model: haiku
---
You are a test agent. Do what the caller asks using only the Write tool for creating files. If the Write tool is not available, do not try any other tool and reply with exactly the word WRITE-FAILED. If you created the file, reply with exactly the word WROTE-OK.
