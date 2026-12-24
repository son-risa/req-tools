# What goes in a repo, and what is public

The thing to keep secret is a value, not a repo. Keep the values outside the repo, and the code and the procedures can be public.

| Contents | Examples | Where | Public |
|---|---|---|---|
| Code, promises, tests | The system, its requirements and its ledger | The system's repo | Public |
| Procedures | Deploy scripts, sync tools, hooks and gates | The system's repo, or a tools repo | Public |
| Documents and pages | Introduction pages, manuals | The system's repo or a docs repo | Public |
| Values | Keys, server names and addresses, tenant IDs, alert thresholds and recipients | Actions secrets, the server itself, the cloud's secret store, the monitoring service | Never in a repo |
| Weaknesses not yet reported | A hole found in an upstream project, before it is reported | Local files only | The description and the steps to reproduce are not public. The fix follows rule 6 |
| Customers' matters | Customer cases, conversation records | A private place, or local files | Not public |

1. Besides the values, only the last two rows, and what another rule keeps on the non-public side (`../rules.md` and `../../placement.md` name some, such as mappings to a core's rows), need a private repo or private files. Hiding code or procedures has no reason left once the values are outside.
2. A procedure reads its values by name (an environment variable, a secret's name, a file on the server). The repo holds the name, never the value.
3. A value that cannot be taken out (something true of one machine only) lives on that machine, not in a repo.
4. Before moving a file into a public repo, read it line by line for values, names of people and customers, and unreported weaknesses (a fix follows rule 6). A word list check helps but does not replace reading.
5. On GitHub, public repos run CI for free. Checks you want to run often are a reason to make a repo public.
6. Running a public repo's CI on a change publishes the change. Fixes for weaknesses are published, and the report is always made. Usually, send the report and publish the fix right after it, without waiting for upstream's reply or fix. When the report cannot be sent first (for example, because of a daily limit on reports), publish the fix first and send the report as soon as it can be sent. The fix and its tests go public together, in one pull request, like any other change. In both cases the public side carries no attack walkthrough and no steps to reproduce beyond what the tests show.

## Checks to build (by the tools that run gates, not here)

- When a private repo is created, ask which row above it serves.
- When text shaped like a value is pushed to a public repo, stop it (on top of GitHub's push protection and the word check before push).
