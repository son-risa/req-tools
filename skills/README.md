# Skills

Each skill of the req-tools plugin is a folder here, `skills/<name>/SKILL.md`.

| Skill | What it is for |
|---|---|
| `requirements-manners` | The order of work, and the stumbles met so far, for turning a system into requirements, requirement details, a ledger and documents. Copied from maynae on 2026-12-28; maynae keeps its own copy until the systems that use it have moved. Change it here |

- The plugin is the whole repo (`"source": "./"` in `.claude-plugin/marketplace.json`), so a skill can point to the rules and tools beside it: `${CLAUDE_PLUGIN_ROOT}/rules/rules.md`, `node ${CLAUDE_PLUGIN_ROOT}/drift.ts`. The tools stay where they are, since other repos' CI runs them by path. Write each file as `${CLAUDE_PLUGIN_ROOT}/<file>`, and a section as `, section "<heading>"` right after it: `test/plugin.test.ts` then checks that both exist.
- Neither `plugin.json` nor `marketplace.json` has a `version`. Claude Code then takes the commit as the version, so every change on main reaches the people who update, and nobody has to remember to raise a number.
- Everything here is public: write no secret, no person's name and no text copied from a customer's system.
