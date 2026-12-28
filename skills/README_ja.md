<!-- source: README.md@98680575130b -->
# 作法（skill）

req-tools プラグインの作法は、1 つにつき 1 つの folder（`skills/<名>/SKILL.md`）をここに置く。

| 作法 | 使いどころ |
|---|---|
| `requirements-manners` | システムを要件・要件詳細・台帳・文書にするときの仕事の順と、これまでのつまずき。2026-12-28 に maynae から写した。使っているシステムが移り終わるまで、maynae にも同じ作法が残る。直すのはこちら |

- プラグインは repo 全体（`.claude-plugin/marketplace.json` の `"source": "./"`）。だから作法は、隣に在る決まりと道具を指せる: `${CLAUDE_PLUGIN_ROOT}/rules/rules.md`、`node ${CLAUDE_PLUGIN_ROOT}/drift.ts`。道具の場所は変えない。ほかの repo の CI が道で呼んでいるため。file は `${CLAUDE_PLUGIN_ROOT}/<file>` と書き、節はそのすぐ後に `, section "<見出し>"` と書く。そうすれば `test/plugin.test.ts` が、どちらも在ることを確かめる。
- `plugin.json` にも `marketplace.json` にも `version` を書かない。書かなければ Claude Code は commit を版と見るので、main の変更は更新した人に必ず届き、番号の上げ忘れが起きない。
- ここに置く物はすべて公開になる。秘密・人の名前・お客様のシステムから写した文は書かない。
