# req-tools

Rules and tools for the seven requirement lists and the non-functional requirements list. This repo holds the general parts that work for any system, and the check settings for the public systems.

Each system's requirements, requirement details and ledger live in that system's repo (the ledger in `.vicara/ledger/`). This repo reads them from the system's tree and checks them. The rules for where things go are in `placement.md`.

Everything here is public, including the tables of known failures and open warnings of the tests that use secrets (`systems/rust-idp/`). Only secrets (Actions secrets) and monitoring alert thresholds and recipients (kept in the monitoring service, in no repo) are not published. The private req-tools-private that held such files was archived on 2026-12-19.

| Path | Contents |
|---|---|
| `rules/rules.md` | Definitions and rules of the seven requirement lists (the example is EC-CUBE 4.3.1) |
| `rules/nonfunctional.md` | Definitions and rules of the non-functional requirements list, and how standard items are sorted |
| `rules/config/` | Configuration management: what goes in a repo, what is public, where git lives, taking in upstream changes. Read `index.md` first, and only when making or changing a repo, its visibility, a value kept outside, or an upstream intake |
| `rules/deploy/` | How a new version reaches a server (push or pull) and where CI runs. Read `index.md` first, and only when making or changing a deploy |
| `placement.md` | Rules on which repo holds requirements, promises and documents |
| `placement.json`・`placement-table.ts`・`placement-check.ts` | The facts of placement (what, which repo and paths, public or private). `node placement-table.ts [--check]` writes the table in `placement.md` and `placement_ja.md` from it. `node placement-check.ts` checks each row against GitHub (visibility; paths on main; a repo the token cannot see counts as private and its paths are not checked) |
| `source-check.ts` | Checks that the first line of each `X_ja.md` names the current hash of `X.md`. `node source-check.ts [--write [--force]]`: `--write` rewrites the line only when the translation itself changed since HEAD |
| `main.ts` | `isMain`: whether a module is the program node was asked to run, also when it was started through a symlink. Every tool uses it |
| `rules/build.ts` | Builds the HTML page to read from the rules' Markdown |
| `build.ts`・`page.html`・`types.ts` | Builds the page of the seven lists from the template and the data |
| `links.ts` | Counts the links between requirements, promises and non-functional rows, and reports the holes. Rows in the files listed under `settled` in the settings (rows decided to get no promise; common rule 2 of `rules/rules.md`) are not counted as holes; they are shown in a separate table with their reasons. `node links.ts --config <links.json> --root <システムの木> [--json] [--places]` |
| `drift.ts` | Checks the ledger (in the ratchet form) against the system's tree for mismatches, and lists what is not yet linked to the ledger. See "Using drift.ts" below |
| `ledger.md`・`ledger.ts` | The ledger format shared by all repos (a small core; the rest is each family's), and a tool that counts how far a ledger is from it (`node ledger.ts --ledger <.vicara/ledger> [--json] [--max <name>=<n>,...]`; a gap fails a build only when `--max` caps it, a broken file always does). It also checks the rules for upstream tests: every upstream test file is sorted by kind or excluded with a reason, an `A` (entrance) test names its requirement or why not, and a promise with no entrance test says why. `B` to `D` tests need no requirement |
| `places.ts` | From the markers in the seven lists' files (`{file, find}` in `<欄>_mark`; find occurs exactly once in the file), builds where each thing is implemented (`<欄>` as file:line), so that locations are not written by hand. `--check` writes nothing and only checks that they match, exiting 1 if not. `node places.ts --config <links.json> --root <システムの木> [--check]` (it fixes the files in `data.lists` of links.json) |
| `nf-sort.ts` | Checks the table that sorts the items of the standard (IPA Non-Functional Requirements Grade 2018), and builds a table to read. It also checks that the table's links and the NF rows' item numbers agree in both directions. `node nf-sort.ts <システムの木> --name <名> --table <表> [--data <道>] [--out <md>]` |
| `qa/generate.ts`・`qa/SKILL.template.md`・`qa/answering.md` | From the seven lists, the requirement details and the promise ledger, builds a skill that answers questions (the QA files) in the system repo's `requirements/qa/`. AMATE and Claude Code read that folder as a skill. `manual/` is where people write, and the tool does not touch it (`manual/rules.md` goes into SKILL.md as that system's own answering rules). On 12-16 the names were changed to English (`データ/` → `data/`, `手書き/決め.md` → `manual/rules.md`, and so on). A system whose files still have the old names runs `git mv requirements/qa/手書き requirements/qa/manual` and `git mv requirements/qa/manual/決め.md requirements/qa/manual/rules.md` in the PR that bumps the version, before running the tool (otherwise the tool deletes `手書き/` as a file it no longer makes, and that system's own rules drop out of SKILL.md). If the body of the rules names old file names (such as `答え方.md`) or old field names (such as "元の行:"; on 12-16 the headings and field names of the files also became English, and are now "From rows:" and so on), fix them. If manual files with old names remain, the tool stops. After running the tool, delete the old folders left empty (`データ/`, `権限/` and so on; the tool deletes only files) with `find requirements/qa -type d -empty -delete` (git does not track empty folders, so this does not show up in the commit). If `config.json` has `page` (the URL of the public page of the seven lists, ending in `/`), a line such as `- Page: <URL>#op-A-001` goes under each ID heading in the files, and the source of an answer gets a link to the row on the page. The link targets for rd- (requirement details) and nf- (non-functional) are added not by page.html but by the system's page parts (`site/requirements/details.ts` and `nonfunctional.ts` in rust-idp and amate-apple), so a system without those parts does not set `page` while it has requirement details or non-functional rows. A file of `permissions/` is named after the object (the English part in its last brackets if there is one, else the whole name); a file of `screens/` is named after the whole screen surface name, brackets turned into `_`. When that name is not English, give an English file name in `fileNames` in `config.json` (the object or surface name as the key, the name without `.md` as the value). The tool stops on a value that is not a string of letters, digits, `.`, `_` and `-`, on a value ending in `.md`, on two objects or two surfaces with the same value (case ignored; an object and a surface may share one, as they go to different folders), on an object's value that is another object's own file name, and on a key that names no object or surface. `--check` writes nothing and compares, exiting 1 if they differ. Run `node qa/generate.ts --data <7 覧の folder> --out <requirements/qa> --repo <owner/name> [--ledger <.vicara/ledger>] [--lists <まとめた 7 覧の file>] [--check]` at the root of the system's repo (the paths in `source.json` are written from the current folder). It writes no version (because the contents change with every commit). It writes the sha256 of the source files to `source.json`. The system's CI pins a version (commit) of req-tools. Because `source.json` holds the sha256 of the tool's files, a fix on the tool side turns each system's `--check` red even when the output does not change. Rebuild in the PR that bumps the version |
| `qa/questions-check.ts` | Checks a system's fixed questions against its QA files without asking a model. The questions file sits outside the QA folder (the folder is read as a skill, and the expected answers must not be in it; rust-idp keeps it at `requirements/fixed-questions.json`. Outside the folder it is not one of the skill's own files, but a loader that also bundles the rest of the repo (AMATE does, unless the pack excludes a path) can still pass it to the model, so exclude it there before using the questions to test a model). Each question has `id`, `question`, `route` (the file the index should send the reader to), `must_contain` (the facts a right answer rests on, written by hand and not copied from the seven lists, so changing a value in the lists turns it red until the question changes too), and optionally `must_not_contain`, `rows` (ids that must appear in that file) and `note`. It fails when the route is not a file, when `index.md` does not name it in backticks, when a fact is missing or a forbidden one is present, or when a row id is missing (matched as a whole id, so `A-03` is not found in `A-034`). A file with no questions is refused. Run `node qa/questions-check.ts --qa <requirements/qa> --questions <questions.json>` next to `qa/generate.ts --check` in the system's CI |
| `facts.ts` | Writes a system's facts file: the numbers of its promises by state, tests, mutation targets, requirement details, non-functional rows, routes and rows of each list, and each promise's id, state, requirement detail and text (`en`, `ja`). Other pages (the home page of docs.amate.ai) read it instead of the system's lists. It writes no commit or date, so the same tree always gives the same file. Each list carries `key`, its items path in `links.json` (the same in every language), next to its shown `name`. It stops with 2, writing nothing, on what it cannot count faithfully: an active promise whose requirement detail is missing, or whose detail has an empty `from` and no `no_row` reason (`en` and `ja`), a state that is not a ledger word, a detail that is not an id, a ledger without `tests.json` or `mutations.json`. `--check` writes nothing and exits 1 when the file is missing or differs; an `--out` that cannot be read or written is 2. Run `node facts.ts --config <links.json> --root <システムの木> --ledger <.vicara/ledger> --repo <owner/name> --out <file> [--check]`; the system's CI runs `--check` next to `qa/generate.ts --check` |
| `pages.ts` | Lists, for each page of a system's site, the commits to what the page describes (its `sources`) after the page was last changed or last reviewed. The map is the system's `site/doc-sources.json` (`pages` → `sources`, `reviewed`, `reason`; optional `dirs` per language, default `site/en` and `site/ja`), the form rust-idp's `scripts/doc-drift.py` reads, and it counts the same way. The first line is `<!-- pages: N -->`, the number of pages that need a look; it ends with 0 whatever N is, with 1 and every problem named when the map is wrong, and with 2 on a usage error, on a shallow clone (fetch the whole history first) and on any other failure. `reviewed` is a commit's hexadecimal sha, never a name like `HEAD`. Run `node pages.ts --root <システムの木> [--sources <map>] [--label <name>] [--out <file>]`. After rewriting a page, or finding nothing to fix, move its `reviewed` to that commit |
| `follow.ts` | The part of `drift.ts` that looks at one pull request (`--pr`): did the promise, the requirement and the page change with the code? See "Looking at a pull request" below |
| `entries.ts` | Not a command. `npm test` (`test/entries.test.ts`) uses it to check that every entry point `requirements/inventory.sh` lists in section 1 (a command, an sh script, a workflow job) has a route in `requirements/routes.md` or a reason in the `outside` list of `requirements/data/rows.json`. A new tool, script or job without either turns CI red and is named |
| `systems/<名>/links.json` | Per-system settings for links.ts (currently rust-idp, amate-apple and req-tools itself) |
| `systems/<名>/drift.json` | Per-system settings for drift.ts. The seven lists' files, the requirement details and the routes are read from the links.json named in `links` |
| `systems/<名>/run.sh` | Passes the system tree's `.vicara/ledger/` as is with `--ledger`, and applies mutations with vicara's run-mutation |
| `.github/workflows/systems.yml` | Every day, checks out main of the public systems and checks them with links.ts (and drift.ts for amate-apple); it also checks req-tools itself with places.ts, links.ts and drift.ts |
| `.github/workflows/mutation.yml` | Started by hand. Breaks the code at every target in `.vicara/ledger/mutations.json` in 8 shards, and puts the results together into `mutation_results.json` (an artifact). A pull request brings that file into `.vicara/ledger/`; the workflow cannot write to the repository. The run is red when a target survives or cannot be judged |
| `.github/workflows/placement.yml` | On each PR, every Monday and by hand, runs `placement-check.ts` |
| `.github/workflows/pages-watch.yml` | Every day, runs `pages.ts` on main of each listed system (now rust-idp and amate-apple, each with its `site/doc-sources.json`) and writes the pages that need a look to the job summary. On the daily run and on runs started by hand, it keeps one issue per system in this repo ("<name> の頁の見直し（req-tools）"): it creates or rewrites it while any page needs a look, closes it at 0, and reopens it when pages come back. A wrong map or a failed checkout turns the job red and leaves the issue alone |
| `.github/workflows/rust-idp-drift.yml` | Every day, checks rust-idp's `.vicara/ledger/` against rust-idp's main with drift.ts, and writes what is not yet linked to the job summary and the log. On the daily run and on runs started by hand, it writes to the issue 「rust-idp の台帳にまだ結ばれていないもの（req-tools）」 ("What is not yet linked to the rust-idp ledger (req-tools)") |
| `site/`・`.github/workflows/pages.yml` | The docs page (https://docs.amate.ai/req-tools/, Japanese in `site/ja/`). Plain HTML with docs.amate.ai's style; a push to main publishes it to GitHub Pages. The workflow checks that both pages exist and that each link to a file of this repo names a file that exists |
| `requirements/`・`.vicara/` | req-tools' own seven lists, non-functional requirements and requirement details (`requirements/README.md`), and its ledger. The runner is `.vicara/node-tap.sh`; the check settings are in `systems/req-tools/` |
| `test/` | `npm test` (node 24) |

## Using drift.ts

```
node drift.ts --config systems/rust-idp/drift.json --root <rust-idp の作業木> --ledger <rust-idp の作業木>/.vicara/ledger [--new-out <file>]
node drift.ts --config systems/rust-idp/drift.json --root <rust-idp の作業木> --ledger <rust-idp の作業木>/.vicara/ledger --hashes
```

Fetch the tree with its full history (to list the commits after synced).

- Mismatches go to standard output as lines of the form `種類\t場所\t文` (kind, place, text), followed at the end by `# 約束 N・試験 N・的 N を照らした。食い違い N 件` (checked N promises, N tests, N targets; N mismatches).
- What is not yet linked to the ledger (new tests, routes that no promise reaches, and commits after synced that changed `code`) is written as Markdown to the `--new-out` file, or, if not given, to the end of standard output.
- The exit value is 0 with no mismatches and 1 with mismatches. It is 2 on a usage error, a missing or malformed field in `drift.json`, a failed list command, an empty list, an unreadable file, or when not a single id of the seven lists or route can be read.

It checks that (a) a target's find occurs exactly once in its file, (b) a test's name is in the runner's list and is not a test that does not run, (c) numbers referenced inside the ledger exist and do not point to a retired promise, (d) a promise's from is a row of the seven lists, (e) what unbound.json excludes exists, and synced is in the tree's history, (f) promises and requirement details are one to one, with the same from. If a promise has `text_sha256`, it equals the hash of the requirement detail's text in a field named by `textLang` (default `ja`). It also checks, with or without `links`, that (g) every active promise has a mutation naming it or a non-blank `no_target` reason, and (h) every active promise names its requirement in `from`, `requirement` or `spec` (the field differs by system), or holds `detail`.

### The text hash (`text_sha256`)

To find a requirement detail's text that was rewritten without going through the ledger, an active promise can hold the sha256 (64 hex characters) of the requirement detail's text in `text_sha256`.

- What is hashed: the requirement detail's field named by `textLang` in `drift.json` (`ja` or `en`; default `["ja"]`). Line ends are normalized to LF and leading and trailing whitespace is removed before hashing. Inner whitespace and punctuation are not removed. When `textLang` lists two fields (`["en", "ja"]`, while a ledger moves its hashes from Japanese to English), a hash that matches either field is accepted
- Who writes it and when: the person who writes the ledger, when adding a promise or changing its text, in the same PR in the system's repo. `node drift.ts --config <drift.json> --root <システムの木> --ledger <台帳の dir> --hashes` prints the values as JSON for each active promise, from the first field of `textLang`; a promise whose detail lacks that field is left out (it does not run the test list commands). The check tools do not rewrite the ledger
- On a mismatch: it reports `文\tPRM-<数>\tRD-<数> の ja が台帳の text_sha256 と違う（台帳 …・いま …）: <いまの文>` (the ja of RD-n differs from the ledger's text_sha256 (ledger …, now …): current text; with two fields, `の en か ja が` and the text of the first listed field that the detail has) as a mismatch and exits 1. If the text change was intended, set `text_sha256` to the value from `--hashes` (this is a change to the ledger, so follow the gate's rules)
- Active promises without `text_sha256` are not checked; their count is shown in the standard output line `# 文の hash（text_sha256）の無い約束 N 件は、…` (N promises without a text hash …) and in the Markdown. It does not turn red

Fields of `drift.json` (all are required except `links`, `code`, `newRoutes`, `textLang` and `unboundMax`. Types are checked at start; a missing or malformed field exits 2 with the field's name):

| Field | Contents |
|---|---|
| `name` | The system name shown in the output |
| `links` (optional) | Path to the links.ts settings (relative to this file). `data.lists` and `data.steps` are read as the seven lists, `promises` as requirement details, and `routes` as routes. Without it, (d), (f) and routes are not checked (for a tool whose promises keep their own text and numbers and that has no routes); `newRoutes`, `unboundMax.routes`, routes in `unbound.json` and `--hashes` then need it and are refused |
| `runners` | For each name in the ledger's runners.json: the command `list` that prints the list of tests, the command `ignored` that prints the tests that do not run, and the regular expression `line` that takes the name from a line (first group). Commands run at the tree's root, without a shell. A runner here that the ledger's runners.json does not name is a mismatch, because its tests would not be counted |
| `skipped` | What tests that do not run are called (appears in the text) |
| `ledgerOnly` | Prefixes of sources written only in the ledger's from, not in the requirement details' from (for rust-idp, `kani:` for Kani harnesses) |
| `code` (optional) | Paths for listing commits after synced. Without it, synced and (3) are not checked (per-PR checking is left to `drift.ts --pr`), and `unboundMax.commits` is refused. A non-empty string, or an array of them (each path must exist in the tree; if not, 2). With one, it is shown with that path removed from the file names; with an array, as paths from the tree's root |
| `howto` | Where to find how to fix things not yet linked, shown in the Markdown |
| `textLang` (optional) | The requirement-detail fields that `text_sha256` is checked against: a non-empty array of `ja` and `en` without repeats. Default `["ja"]`. Any listed field may match; `--hashes` uses the first |
| `newRoutes` (optional) | How to show routes that no promise reaches. `{"show": "all"}` (default) lists them one per line. `{"show": "count"}` shows only the count, and leaves it out of the total of things not yet linked (the guide for closing the issue). Use it for systems where most routes have no promise (such as a row per path in the external object × operation list) |
| `unboundMax` (optional) | A cap per kind of thing not yet linked: `{"tests": N, "routes": N, "commits": N}`, each optional. A kind whose count goes over its own cap is a mismatch (exit 1), so the count can go down but not up. Kinds are capped one by one, so one kind going down does not make room for another. A kind below its cap is named on standard output, as a sign that the cap can be lowered |

## Looking at a pull request

```
node drift.ts --pr <base branch, such as origin/main> --root <the system's tree> [--config <path in the tree>]
```

When code changes, its promise, its requirement and its page should change in the same pull request. This looks at what the branch changed since it left the base, and names the code whose promise, requirement or page stayed as it was. The settings are the system's own, in `.vicara/follow.json` (another path with `--config`), read from the branch. Fetch the full history. The system's CI pins a version (commit) of req-tools. req-tools runs the same check on its own pull requests, and it turns red (NF-9).

- The exit value is 0 when everything followed, 1 when something did not, and 2 when it could not look: no common commit with the base (a shallow clone), a missing or malformed setting, a unit whose `code` (with its `ifFile`) fits no file, a file named in the settings that is not there, a ledger of another form, or a `--root` that is not the top of the git tree. With `"mode": "list"` it prints the same lines and exits 0 instead of 1.
- When the behaviour stays as it was, say so in a commit message of the branch, one line for each name, with a reason of 10 characters or more on the same line: `No-Change: <name> [promise|requirement|page|code|all]: <reason>` (nothing between the name and the colon means all). These lines are printed too, so that they can be read and counted.
- With `"textNeedsCode": true` it also looks the other way: when what an active promise says changed (the same fields as below), and the branch changed none of the files that a target in `mutations.json` ties to that promise (before or after), the promise is reported under its number (`PRM-…`) and the run fails. `No-Change: PRM-… code: <reason>` excuses it, for words that change and behaviour that does not. A promise that was added, retired or is tied by no target is left to the other checks. It does not look at the tests or the pages that go with the promise.
- A new promise counts only once a target ties it to the file. When a promise did not follow, the promises the branch added or changed that no target ties to any file are named, so that tying them is the plain fix.
- It does not read whether the new text is right. That is the reviewer's to judge. To give the reviewer the words and not only the numbers, it prints, before and after, each field that says what an added, changed or retired promise is (`state`, `text`, `name`, `ja`, `detail`, `text_sha256`, `requirement`). For an active promise whose words are kept outside the ledger, it also prints each text field (`ja`, `en`, `text`) of every row whose `id` is the promise's `detail`, at any depth, in any changed JSON file outside the ledger folder; when more than one row has that `id`, it lists all of them in file order. It does this also when only that row changed. These lines never change the exit value, and nothing is printed when the promises file is missing or is not JSON.

| Field | Contents |
|---|---|
| `mode` | `fail` (exit 1 when something did not follow) or `list` (print only) |
| `ledger` | The ledger's folder from the tree's root. Default `.vicara/ledger` |
| `textNeedsCode` | Optional, default `false`. `true` also fails a promise whose words changed while no file tied to it by a target did (above) |
| `units` | A changed file is tried against these from the top, and only the first that fits is used |
| `units[].code` | A regular expression for the paths of the code to look at |
| `units[].name` | The name in the output and in `No-Change` lines. Files with the same name are reported together. `$0` is the file's path, `$1` and on are the groups of `code` (also usable in the fields below) |
| `units[].ifFile` | Optional. The unit is used only when this file is in the branch |
| `units[].testFrom` | Optional. A pattern for the line that starts a test item (Rust: `^#\\[cfg\\((?:all\\()?test[,)]`, which also takes `#[cfg(all(test, ...))]`). The item runs to the line where the braces it opened close again (so `fn noop() {}` ends on its own line), or, when it opens none, to the first line ending in `;`. When a file is the same on both sides once its test items are taken out, only the tests changed and the file is not looked at. Code after a test item is still compared, and an item with no end makes the whole file code |
| `units[].needs.promise` | `{"by": "any"}`: any promise changed. `{"by": "targets"}`: a promise tied to the file by a target in `mutations.json` changed; a file with no target takes any promise. With `"part": "<field>"`, promises with the same value of that field count as one. `{"by": "named", "in": "<path>"}`: a promise whose number (`PRM-…`) is written in that file changed; the path can use `$0`, `$1`…, and it is an error (exit 2) when the file is missing or names no promise before or after the change. If the file can be deleted along with the code, set `ifFile` to it too. A promise has changed when its text (`text`, `name`, `ja`, `detail`, `text_sha256`, `requirement`), its part, or whether it is active differs |
| `units[].needs.requirement` | A list of `{"file", "at", "where"}`. One of them is enough: in the JSON file `file`, the rows of the array `at` that fit `where` (each field equals the value, or is an array that contains it) differ |
| `units[].needs.page` | A list of regular expressions. Each must fit a file the branch changed |

## Fixing things not yet linked

When requirements change and code or tests are added, the mismatch check does not turn red (because what the ledger points to is not broken). So `drift.ts` lists three kinds of things not yet linked to the ledger. It turns them red only for a kind whose count goes over its cap in `unboundMax`.

- (1) New tests: tests in the runner's list that are not a `name` in `tests.json` (tests that do not run are excluded)
- (2) Routes that no promise reaches: routes in the route list whose row in the seven lists is not in the `from` of any promise that is not retired. Indirect paths through screen or external rows are not followed
- (3) Code changed after synced: commits after `synced.commit` in `target.json` that changed a `code` path (merges excluded)

When something appears in the list, handle each item in one of the following ways. Order of writing: the requirement details PR in the system's repo first, the ledger after (the ledger refers to requirement details by number, so changing the ledger first makes (f) report a mismatch).

1. Add a promise: if the new code carries a promise not yet in the ledger, add a card to `promises.json` (with a row id of the seven lists in `from`), link the tests that protect it in `tests.json`, add targets that break it to `mutations.json`, and confirm red with `run.sh --baseline`. Once the route's row is in the promise's `from`, it drops out of (2)
2. Link a test to an existing promise: if a new test protects an existing promise, add `TST-<次の数>` to `tests.json` and write that promise in `promises`. It drops out of (1). If a route's row belongs to an existing promise, add the row id to that promise's `from`
3. Exclude with the reason "not made a promise": tests that state no promise (tests of wording, display, tools and so on) and routes with no promise (such as the top page) are written in `unbound.json`. They do not appear in the list from the next check on

   ```json
   "tests": {
     "<試験の全体の名>": { "why": "<約束にしない理由>", "date": "<決めた日>" }
   },
   "routes": {
     "<経路の鍵>": { "why": "<約束にしない理由>", "date": "<決めた日>" }
   }
   ```

   A test's key is its full name. A key ending in `::` excludes all tests whose names start with it. A route's key is written as in the list's table (rust-idp: `置き場 method path` (place, method, path); amate-apple: the path). If something excluded disappears from the tree, that is a mismatch (red), so fix or remove the key
4. Move synced forward: read the commits in (3), and after doing 1–3 (or deciding there is nothing to add to the ledger), set `synced` in `target.json` to the last main commit in the range read (`commit` is the full sha; also write `date` and `subject`)

## Applying mutations

```
systems/rust-idp/run.sh <rust-idp の作業木> [run-mutation の引数 …]
systems/amate-apple/run.sh <amate-apple の木> [run-mutation の引数 …]
```

The path to vicara is `VICARA_DIR` (if unset, `~/.claude/plugins/local/vicara`). The ledger in the tree's `.vicara/ledger/` is passed as is to run-mutation with `--ledger`, and is not rewritten. Active promises hold no text (`text`), and run-mutation accepts cards with only `detail` (RD-n) (since vicara #408). `cmd` in runners.json points to the scripts in `.vicara/` of each system's repo.

## License

MIT (see [`LICENSE`](LICENSE)).
