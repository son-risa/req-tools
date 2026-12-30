# Where requirements, promises and documents go, and how they link

This document gives the rules on which repo holds a system's requirements, promises and documents, and in what form. The procedures and templates for turning a system into requirements, promises and documents live in this repo (req-tools), and these rules apply to all of them. The placement follows the decision of 2026-12-10 (the ledger goes in each system's repo and is made public).

## Placement

The table below is made from `placement.json` by `placement-table.ts`; change the facts there, not here. `placement-check.ts` checks each row against GitHub in CI (the repo's visibility, and that the listed paths are on main), on each PR and every week. The CI token cannot see the private repos: for a row in one, it only notes that the row was not checked. Such a row is confirmed by running the check by hand with a token that can see that repo.

<!-- gen:placement -->
| What | Where | Public |
|---|---|---|
| The mutation testing machinery (harness and checks) | req-tools' `mutation/` (it reads the ledger from each system's repo). vicara (son-risa/vicara) removed its own entry points on 2026-12-30; it still keeps copies of some parts in `packages/core/` until 2027-01-31 | Public |
| The machinery for turning systems into requirements, promises and documents (procedures, tools, templates, what to write, how to write links between systems) | The top of req-tools (`rules/`, `build.ts`, `links.ts`, `drift.ts`, `nf-sort.ts` and so on) | Public |
| Skills that guide an AI through requirements, promises and mutation tests (the req-tools plugin for Claude Code) | req-tools' `skills/<name>/SKILL.md`; the plugin's settings in `.claude-plugin/` (moving in one by one from maynae and vicara) | Public |
| Check settings, and the checks of the ledger against the system's tree (daily CI) | req-tools' `systems/<system>/` and `.github/workflows/` | Public |
| Each system's requirements (seven lists, non-functional), promise texts, requirement links and documents | That system's repo | As the repo |
| Links between promises and tests (tests, ways to break, how to confirm, mutation targets, runners, retirement) = the ledger | `.vicara/ledger/` in that system's repo (runner scripts in `.vicara/`) | As the repo |
| The QA files made from the requirements and the ledger (a skill that answers questions) | `requirements/qa/` in that system's repo, made by req-tools' `qa/generate.ts`; the fixed questions outside that folder (rust-idp: `requirements/fixed-questions.json`) | As the repo |
| What is not made public: secrets, and monitoring alert thresholds and recipients | Secrets in the Actions secrets of the repo whose workflow uses them; thresholds and recipients only in the monitoring service's alert settings (Cloud Monitoring for rust-idp), in no repo. The documents name each alert and what it watches, without the values. Tables, known failures and copies of public counterparts are published (the owner's decision of 2026-12-19, which ended req-tools-private) | Not public |
| Tools and workflows for tests that use secrets (conformance tests, ZAP), with their tables of known failures and open warnings | req-tools' `systems/<system>/` and `.github/workflows/` (rust-idp's are there), or the system's own repo. Pull requests from forks get no secrets | Public |
<!-- /gen:placement -->

For a system with a public repo, put the requirements, promise texts, requirement links, documents and ledger in the public repo. Write them at a level that may be made public. Values that are not made public (secrets, monitoring thresholds) are not written even in the ledger; they stay in Actions secrets or the monitoring service.

Names used in a public repo may be adapted per system. For example, rust-idp calls promise texts "requirement details" (RD).

## The three parts

Requirements and promises each have three parts: the ledger, documents and links.

| | Ledger | Stored links | Derived links (made by tools) | Where |
|---|---|---|---|---|
| Requirements (seven-list rows) | Row id and text | Where it is implemented (routes, screen files, tables, setting names) | The list of promises protecting the row | The system's repo |
| Non-functional | id, text, item numbers of the standard it is based on | How the non-functional row is verified (CI jobs, document paths) and `links` (seven-list rows, promises, other non-functional rows) | ― | The system's repo |
| Promises | id and text | `from` (ids in the system's ledger, such as seven-list rows and premises) | ― | The system's repo |
| Promises and tests | ― | The promise's tests, ways to break, targets, runners | ― | `.vicara/ledger/` in the system's repo |
| Between systems | The row in the external systems list | The other system's name, the id of the other system's seven-list row, the sha of the other system that was referred to | The list of how the other side is called, as seen from it | The calling side's repo |

1. Store each fact in one place only. Reverse links are made by tools, not written by hand. Links from requirements to promises are derived from the promises' `from`.
2. The tables of the seven lists, the list of promises, the promises per row and the architecture diagram are made from the ledger. Do not fix them by hand.
3. "How the non-functional row is verified" is a requirement link, and "the promise's tests" is a link between a promise and tests in the ledger. Do not call the two by the same word.

## Shape of a system's repo

- Put the seven lists, non-functional rows and promise texts in `requirements/data/`.
- Tables and lists made from the ledger may be saved in `requirements/generated/`, or only shown in the CI output.
- The generation scripts go in the system's repo (written at a level that may be made public). While they cannot be put there, req-tools' CI checks that the generated output matches the ledger.
- Put documents written by people in `docs/`.
- Check the requirements in CI (next section). It may be a separate job, or a step of an existing job.

A system that already uses other paths may adapt the paths (for example, rust-idp uses `site/requirements/data/`, and the promise texts are `details.json`).

## Checks

| Check | What it looks at | Where |
|---|---|---|
| Requirements check | The ledger's form, that ids exist, the targets of `from` and `links`, that implementation locations (file:line) exist, external references, that generated output matches the ledger | The system repo's CI |
| Links check | That test names exist, that a target string occurs exactly once in its file, that nothing points to a retired promise | req-tools' `drift.ts` (req-tools' CI) |

Holes in coverage are only counted at first. After looking at the counts, each repo decides whether to make them red.
- A seven-list row is covered if a promise points to it directly, if an operation the row links to has a promise, or if a non-functional row with a verification points to it. A row matching none of these is a hole. The fields used to get operations from a row are written per list in the system's settings. The fields that hold implementation locations (fields with file:line) are also listed per list in the system's settings, and the check tool reads only those fields. Locations are written in location fields; paths written in text fields such as reasons or notes are not checked.
- For routes, count "routes with no row in the seven lists" and "routes with a row but no promise". How routes are read is swapped per system.
- For non-functional rows, count "those with no verification" and "those verified only by hand" separately.


## What documents must contain

1. Overview: what the system is for and who uses it.
2. Architecture and external systems: a diagram of the parts and the connections to external systems. The diagram is made from the external systems list.
3. Requirements: the tables of the seven lists and the non-functional rows. Made from the ledger.
4. Promises (under the public side's name): the list of promises and the promises per row. Made from the ledger.
5. Operations: setting up, deploying, monitoring and rolling back.
6. Glossary.

## How to write links between systems

1. The row in the calling side's external systems list holds the other system's name, the id of the other system's seven-list row, and the sha of the other system that was referred to.
2. The check tool reads the other repo at that sha and confirms the row exists. If the other side is private, it confirms with a copy of the other side kept on the private side.
3. If the other side's row changed or disappeared, make it red. After reading the other side again, move the sha forward.
4. A public repo may contain only the id of the other side's seven-list row and the text of that row. Do not write the contents of the other side's promises or values that are not made public.

## Languages

English is the source and Japanese is a translation (decided by the owner on 2026-12-16, so that the systems can be used as open source anywhere).

1. Requirement details, non-functional rows and the reasons in the "not needed" file hold both `en` and `ja`. `en` is the source, and `ja` translates it. The names and texts of seven-list rows are still Japanese only (and `rules/rules.md` asks for Japanese table names); they move to `en` and `ja` when the lists and the tools can hold both.
2. The ledger's `text_sha256` is the hash of the `en` text, and the system's `drift.json` in req-tools sets `"textLang": ["en"]`. A ledger that still hashes the `ja` text keeps the default `["ja"]` and moves in three PRs: set `["en", "ja"]` in req-tools; rewrite the hashes in the system's ledger (this changes the ledger, so it needs the owner's permission); set `["en"]`. A ledger with no `text_sha256` yet sets `["en"]` before it adds the first hash.
3. New file and folder names, ids and field names are English. A QA file named after an object or a screen surface whose name would make a non-English file name gets its English name from `fileNames` in the system's `config.json` (see `qa/generate.ts` in the README).
4. A document `X.md` is written in English, and its translation is `X_ja.md`. The first line of `X_ja.md` is `<!-- source: X.md@<hash> -->`, where `<hash>` is the first 12 hex digits of the sha256 of `X.md` (line ends changed to LF, leading and trailing whitespace removed). A PR that changes `X.md` updates `X_ja.md` and its first line. `source-check.ts` checks this in CI; after updating the translation, `node source-check.ts --write` rewrites the first line.
5. Answers to people (such as the QA skill's answers) are in the language of the person who asks. Row ids, file names and paths are quoted as they are.
6. A translation does not carry what the source may not carry: values that are not made public, people's names, monitoring thresholds.
7. Code comments, commit messages and skill texts are not requirements, and are not covered here. They follow the shared manners of each repo.

## Check before publishing

Before pushing to or opening a PR on a public repo, check against the list of words that are not made public. The word list is kept outside the repo.
