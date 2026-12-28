# Skills

Each skill of the req-tools plugin is a folder here, `skills/<name>/SKILL.md`. There are none yet; the first to move in is `requirements-manners`, from maynae.

- The plugin is the whole repo (`"source": "./"` in `.claude-plugin/marketplace.json`), so a skill can point to the rules and tools beside it: `${CLAUDE_PLUGIN_ROOT}/rules/rules.md`, `node ${CLAUDE_PLUGIN_ROOT}/drift.ts`. The tools stay where they are, since other repos' CI runs them by path.
- Neither `plugin.json` nor `marketplace.json` has a `version`. Claude Code then takes the commit as the version, so every change on main reaches the people who update, and nobody has to remember to raise a number.
- Everything here is public: write no secret, no person's name and no text copied from a customer's system.
