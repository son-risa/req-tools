---
name: {{name}}
description: Use when asked about the functions, permissions, screens, settings, external systems, data, steps or requirements of {{system}} (repo {{repo}}). Answers "can someone in this role do this operation?", "which screen is it on?", "which setting applies?", "which outside systems does it connect to?", "where is it recorded?" and "is this behavior guaranteed?" from the {{system}} seven lists, requirement details and promise ledger.
---

# Answering questions about {{system}}

The req-tools script (qa/generate.ts) built this folder from the seven lists, requirement details and promise ledger of {{repo}}. Do not edit it by hand (CI turns red). Text written by people goes in `manual/`.

## Reading order

1. Read `answering.md`. The answering rules are the same for every system.
2. Read `index.md` and follow it to the files that fit the question.
3. Follow "Rules for {{system}} alone" below.

## Rules for {{system}} alone

{{own_rules}}

## Written by people

{{hand}}
