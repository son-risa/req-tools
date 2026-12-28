<!-- source: README.md@f759bdec61ff -->
# 作法（skill）

req-tools プラグインの作法は、1 つにつき 1 つの folder（`skills/<名>/SKILL.md`）をここに置く。まだ 1 つも無い。最初に移すのは、maynae に在る `requirements-manners`。

- プラグインは repo 全体（`.claude-plugin/marketplace.json` の `"source": "./"`）。だから作法は、隣に在る決まりと道具を指せる: `${CLAUDE_PLUGIN_ROOT}/rules/rules.md`、`node ${CLAUDE_PLUGIN_ROOT}/drift.ts`。道具の場所は変えない。ほかの repo の CI が道で呼んでいるため。
- `plugin.json` にも `marketplace.json` にも `version` を書かない。書かなければ Claude Code は commit を版と見るので、main の変更は更新した人に必ず届き、番号の上げ忘れが起きない。
- ここに置く物はすべて公開になる。秘密・人の名前・お客様のシステムから写した文は書かない。
