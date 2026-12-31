# Ledger format

The ledger (`.vicara/ledger/` in each repo) ties each promise to the tests that check it and the mutations that should turn those tests red. Repos write it in three families today. This page sets the small core that every repo shares, and leaves the rest to each family as extensions. `ledger.ts` counts how far a ledger is from the core; a gap fails a build only when the build caps it with `--max`.

## Core

### Promise ids
- A promise id is `PRM-<number>`, unique inside one repo. Ids are never renumbered, and a retired id is not reused.
- Ids of different repos overlap. To point at a promise of another repo, write `<repo>:PRM-<number>` (for example `rust-idp:PRM-5`).
- Keys that start with `_` (`_schema`, `_why`, and so on) are notes about the file, not promises.

### State
- `state` is one of `active`, `retired` or `candidate`.
- `current` is read as `active` (an alias kept for existing ledgers). New ledgers write `active`.

### Promise text
A promise has its text in one of two shapes, never both:

| Shape | Fields | Used by |
|---|---|---|
| Inline | `en` (the source) and `ja` (its translation), in the promise itself. `name` is read as `en`, and `text` as the text before `en` was added | ledgers whose text lives only in the ledger |
| Detail | `detail` (the id of a requirement-detail row that holds `en` and `ja`) and `text_sha256` (the sha256 of that row's text, with line ends turned into LF and the ends stripped, as 64 hex) | ledgers built with req-tools' seven lists |

`drift.ts` checks `text_sha256` against the row's texts named by `textLang` in the system's `drift.json` (the default is `["ja"]`). The standard is `["en"]`: a ledger with no `text_sha256` yet sets `["en"]` before it adds the first hash.

A detail-shaped promise does not also hold `text`, `en` or `ja`, so the text has one source. `drift.ts` reports an active detail promise that holds `text`; `ledger.ts` counts any promise with both shapes under "both".

### Links to tests and mutations
- `tests.json`: each test has `name` (its identifier in the runner's test list), or `file` for a test counted per file. Test names are identifiers and are not translated or renamed for language; new tests get English names. Which field ties a test to its promises (`promises` in the test, or `check` in the promise) and how a runner is named belong to the family.
- `mutations.json`: each mutation has `expect_red` (the ids of the tests, `TST-<number>`, that the mutation should turn red), and `promise` (the id it checks) when it guards a promise. A mutation that guards a gate rather than a promise has no `promise`.
- Every active promise has a mutation that names it, or a reason in `no_target` (English) why it has none. `drift.ts` reports one with neither.
- Every active promise names its requirement in one of `from`, `requirement` or `spec`, or holds `detail`. `drift.ts` reports one that names none.
- `no_entry` (in a promise) says why the promise has no entrance test; see "Upstream-test index".

## Extensions
Every other field of a promise belongs to a family and keeps its meaning there, for example `kind`, `source`, `category`, `from`, `check`, `break`, `no_target`, `retirement`, `hole`, `module`, `spec`, `legacy_id`, `overlaps`, `requirement`, `operations`, `settings`, `closed`, `origin` and `no_entry`. A new promise field is added to the list in `ledger.ts` in the same PR, so the count of unknown fields stays a signal. Fields of tests, mutations and runners other than those in the core are not listed or counted.

## Optional files
Two files may sit next to `promises.json`. Neither is required; a repo that has them gets them counted.

### Requirements without promises
`requirements.json` holds requirements keyed by id (`REQ-<number>`), each with a `state`; `active` and `current` mean the requirement is live. A promise names its requirement in `requirement` (an id or a list of ids). A live requirement that no active promise names carries `no_promise`: a reason in English, for example which other promise holds it, or that the requirement should be retired. A missing reason is a gap to fill, not a reason.

### Upstream-test index
`test-index.json` indexes tests that came from upstream, by file:

```json
{
 "_note": "keys starting with _ are notes",
 "_upstream": ["tests/", "packages/*/test/**/*.test.ts"],
 "tests/oauth/token.test.ts": { "requirements": ["REQ-12"], "kind": "A" },
 "tests/oauth/new-flow.test.ts": { "kind": "A", "no_requirement": "Requirement not yet decided" },
 "_entrances": [{ "call": "\\bfetch\\(", "with": ["cookie", "authorization"] }],
 "tests/db/pool.test.ts": { "kind": "B" },
 "tests/server/routes.test.ts": { "kind": "C", "a_tests": ["posts a message"] },
 "tests/cache/lru.test.ts": { "kind": "D", "no_entry": { "en": "Internal mechanism: no route reaches the cache", "ja": "内部の仕組み: 経路から届かない" } },
 "tests/tools/lint.test.ts": { "excluded": "Tests a developer tool, not the product" }
}
```

The key is the test file's path from the repository root. `kind` is one of:

- `A`: goes through an entrance (an HTTP route, a CLI, the assembled app, a screen render).
- `B`: uses the real database but calls parts directly.
- `C`: uses a fake peer or a child process and calls parts.
- `D`: a unit test.

Only `A` tests back promises. `B`, `C` and `D` tests are run at each intake, and may give hints for requirements, but cataloging them against requirements is not required.

The index is not a tie: a promise still ties its tests through `tests.json`. These rules keep the index from leaving anything unsorted without saying so:

1. **Every upstream file is sorted.** `_upstream` lists where the upstream tests live, as globs (with `*`, `?` or `[`) or as path prefixes (a file, or everything below a folder), from the repository root. Every file under them is an entry with a `kind`, or an entry `{"excluded": "<reason in English>"}`. A file that is neither is unsorted.
2. **An `A` entry names its requirement.** It lists at least one live requirement in `requirements`, or gives a reason in `no_requirement` (English), for example that the requirement is not yet decided. `B`, `C` and `D` entries may leave `requirements` out.
3. **A promise without an entrance test says why.** An active promise whose test files (the `file` of the tests tied to it in `tests.json`) are all indexed as `B`, `C` or `D` (at least one indexed, none `A`) carries `no_entry`: `{"en": "...", "ja": "..."}`, where `en` starts with one of `Internal mechanism`, `Beyond an async boundary`, `Could not trace` or `Upstream behavior unchanged`, followed by the details. A reason that starts with `Upstream behavior unchanged` says that the promise holds behaviour taken unchanged from an upstream project, and carries `upstream`: `{"commit": "<7 to 40 hex>", "files": {"<path from the repository root>": "<sha256 of the file>", ...}}`, with at least one file. A file may instead be pinned to one block: `{"block": "<function or test name>", "sha256": "<hex>"}`, the sha256 of the text from the start of the line that holds the name to the closing `}` of that function (or the closing `)` of that test's call), inclusive, as written in the file with `\r\n` read as `\n`; a block not found exactly once counts as missing; a function written as an arrow without braces is not a block, and neither is a braced arrow or function expression that an expression goes on from after its closing `}` (the next character after spaces and line breaks is one of `. | & ? : , + - * / % [ ( = < >` or a backquote, or the next word is `instanceof`, `in`, `as` or `satisfies`); a function indented at the start of its line, such as one in a `describe` callback, is found. Instead of writing the pins in each reason, `upstream` may be `{"files": ["<path>", "<path>#<block>", ...]}`, which looks them up in `upstream-files.json` beside the promises: `{"commit": "<7 to 40 hex>", "files": {"<path>": "<sha256 of the file>" | {"<block>": "<sha256 of the block>", ...}}, "upstream": ["<path>", ...]}` (a path holds no `#`; the block name is what follows the first `#`; keys starting with `_` are notes; any other shape is a read error). `"<path>"` takes the whole-file sha256 and `"<path>#<block>"` that block's; an item the table does not pin that way is reported as `not in upstream-files.json` and the reason does not hold. The table's `upstream` lists files checked to be the same as upstream, each pinned whole in `files`: an active promise all of whose mutation targets (the `file` of each of its entries in `mutations.json`, at least one) are in those files counts as having this reason without writing one, while every such file keeps its sha256. It holds only while every file it names is there with that sha256: when an upstream update or a local change alters one, the promise counts as without a reason again, so the change cannot pass unseen. New promises pick an `A` test. The reason may instead be given once on an index entry, as the same `no_entry`: it holds for a promise when every one of its test files is an entry with a valid `no_entry` and none is `A`. A reason in the promise wins over those in the entries.
4. **An `A` test inside a `B`, `C` or `D` file is confirmed by the machine.** A `B`, `C` or `D` entry may list in `a_tests` the titles of the tests in it that go through an entrance. Each title must occur exactly once in the file; a title found nowhere in the file as written may instead be the one a template literal builds at run time, such as `works (true)` for ``test(`works (${on})`, ...)``: each `${...}` without a brace inside stands for one or more characters, at least one character outside them must not be blank, and exactly one template literal in the file must fit. Then the text of the test it starts (see below), with the insides of strings blanked, must itself match the `call` of one of `_entrances` and, when that entrance has `with`, its text with strings kept must match one of its `with`; an entrance reached through a helper counts for one hop only: when the test calls a function defined once in the same file, at the start of a line or indented (`function name`, or `const name = (...) => ...`), outside the test, and that function's own text holds the entrance call (and the `with`), the test is confirmed; a helper that calls a helper, a helper in another file and a method call do not count. As in the direct check, the machine does not know whether the call inside the helper runs: a closure in it that is never called still counts. `_entrances` lists, per repository, the regular expressions of how a test calls an entrance; `with` names what the call must carry, for example a token or a cookie for a request that skips signing. A row may also name `files`, a list of paths from the repository root like the index's keys, matched as written without globs; such a row counts only in those files. A row without `with` must name `files`: it is for an entrance anyone may open, such as a sign-in page, and would otherwise count in every file. Each file a row names must be a file in the repository. A promise counts as entered only through a test that it names by title (`name` in `tests.json`) and that is confirmed in its file's `a_tests`; a tie to the whole file does not count. Comments are blanked in the whole file first, so a title or an entrance written only in a comment counts for nothing. When the title is a whole string, with its quotes right around it, that is the first argument of a call, such as `test("title", ...)`, and whose `(` calls something, that is, follows, with no blank between, a name that is not a keyword such as `return`, `if`, `default`, `extends`, `try`, `break`, `with` or `mut` and that does not follow a `'` as a Rust label does, or a `)` or `]` whose own opening bracket follows such a name, as in `test.each(table)("title", ...)`, the test is the rest of that call's arguments after the title, up to the matching `)`, so the title's own string is not searched; otherwise the title must be a whole word right after `fn`, `func` or `function`, and the test is the braced block of that function, such as `fn title() {...}`, whose `{` follows its type parameters, parameters and return type. A declaration without a body has no test: one where a `;`, a `}` that closes an outer block, or the next `fn`, `func` or `function` comes before any `{`; outside Rust, one where a line break comes before the `{`; one whose `{` sits inside an unclosed `<`; in TypeScript and JavaScript, one whose return type is not a plain type name (one that is not a type keyword such as `keyof` or `typeof`, with type arguments of names, `,`, `[]` and nested `<>` at most, and `[]` after it) or holds `|` or `&`; and in Go, one whose return type is a `struct` or `interface`. Brackets are matched with the insides of strings and template literals left out; in Rust a `'` starts only a character literal, so a lifetime stays code; a `\` at the end of a line inside a string escapes the whole line break, also a CRLF one. In TypeScript and JavaScript the machine reads a `/` that does not open a comment from what comes before it: it divides after a name that is not a keyword (or that follows a `.`), a number, a string, a `]`, a `++` or `--`, or a `)` whose `(` does not follow `if`, `while`, `for` or `with`; it opens a regular expression at the start of the file, after a keyword such as `return` or `typeof`, or after one of `(` `,` `=` `:` `[` `!` `&` `|` `?` `{` `;` `+` `-` `*` `%` `<` `>` `~` `^`; a regular expression ends at the first `/` outside `[...]` that no `\` escapes, and its inside is blanked like a string's. The machine does not read JSX. A file with a form it cannot read leaves every title in it unconfirmed, with the form as the reason: in TypeScript and JavaScript, a `/` that reads neither way, such as one after a `}` or after the `)` of `if (...)`, and a regular expression that does not close on its line; in any other language than TypeScript, JavaScript, Rust and Go, any `/` that does not open a comment; any `.jsx` or `.tsx` file; a `${...}` holding a `/`, a quote that does not close on its line, or a template literal that does not close inside it, in a template literal (a `"..."` or `'...'` inside `${...}` is read as a string, and a template literal inside it is read the same way, up to 32 levels deep), or a `\(...)` holding `"` or `/` in a Swift string; a Swift `"""` or `#"` string; a Rust raw string (`r"`, `br"`, `cr"` and their forms with `#`); a Rust character literal after `'\` that is not a simple escape, a `\x` escape or a `\u{...}` escape; a Go raw string holding `\`; and a block comment inside a block comment in Rust or Swift. A language without braced blocks, such as Python, cannot confirm a title. Some forms are not read, so a test written with them stays unconfirmed even when it goes through an entrance: a test that reaches the entrance through a helper of another file or through two helpers; a Go method with a receiver and a function with type parameters such as `func f[T any]`; a title that is not the first argument; a title whose `(` has a blank before it, such as `test ("title", ...)`; a title bound as `const title = () => {...}`; and type parameters holding `=`, brackets or deep nesting.

An excluded entry is not checked for `kind` or `requirements`. A reason that is empty is no reason.

## Language
- New prose (`break`, `why`, `no_target`, `note`, `_why`) and new enum values (such as a new `category`) are English. Japanese names for enum values go in the glossary.
- Existing Japanese prose is not translated for its own sake: no hash or check reads it.
- Translations carry no value that the source does not publish (see the Languages section of `placement.md`).
- Write every ledger as if it were public, also in a private repo: ledgers of private repos are copied to public ones. No field (`en`, `ja`, prose, `origin`) holds a non-public value, a secret or a person's name.

## Counting
`node ledger.ts --ledger <.vicara/ledger> [--json] [--max <name>=<n>,...]` prints, for `promises.json`: the number of promises by shape (inline, detail, both, neither), inline promises with no `en` yet and with neither `ja` nor `text` (retired promises keep the text they had and are not counted), detail promises with no `text_sha256`, states outside the core and the `current` alias, ids not of the form `PRM-<number>`, and fields that are neither core nor a known extension. For `tests.json` it counts tests with neither `name` nor `file`; for `mutations.json`, mutations whose `expect_red` is not a non-empty list of `TST-<number>` ids, and, apart, mutations with no `promise`.

When `requirements.json` is there, it counts live requirements that no active promise names and that carry no `no_promise`. When `test-index.json` is there, it counts keys that are not a file inside the repository (the root is two levels above the ledger directory), requirement ids that are not live in `requirements.json` (an empty list counts once, only for a kind other than `A` to `D`), kinds other than `A` to `D`, and excluded entries. For the rules of the upstream-test index it counts, by name:

| Name | What it counts |
|---|---|
| `unsorted` | files under `_upstream` that are neither an entry nor excluded (rule 1) |
| `a_without_requirement` | `A` entries with no live requirement and no `no_requirement` (rule 2) |
| `promise_without_entry` | active promises tied only to `B` to `D` tests, with no confirmed `a_tests` title and no valid `no_entry` in the promise or in every tied entry (rules 3 and 4) |
| `upstream_changed` | files that an `Upstream behavior unchanged` reason names, in a promise or an index entry, and that are missing, no longer have the recorded sha256, or are not pinned in `upstream-files.json`; and files in that table's `upstream` list that are missing or changed (rule 3) |
| `a_test_unproven` | `a_tests` titles the machine cannot confirm, and `a_tests` that are not a list of titles or sit in an entry that is not `B` to `D` (rule 4) |

Apart from these, and without a `--max` name, it counts active promises not yet judged by rule 3: none of their test files has a kind in the index (an excluded entry has none), at least one is unsorted under `_upstream`, and they carry no valid `no_entry`. They move to `promise_without_entry` or drop out as the index sorts their files. It also counts promises in any state, and index entries, whose `no_entry` is not of the shape in rule 3. A `_upstream` that is not a list of paths inside the repository, and a `_entrances` that is not a list of `{"call": "<regex>", "with": ["<regex>", ...], "files": ["<path>", ...]}` (`with` and `files` optional, not empty, but each row has one of them), or that names a file not in the repository, is a broken file.

Without `--max` it ends with 0 whatever the gaps are, and with 2 when a file cannot be read or is not an object or a list of objects. Each repo may print it in CI: a gap does not fail the build, a broken file does.

So that a gap cannot grow, CI can cap these counts: `--max <name>=<n>[,<name>=<n>...]`, with the names of the table. The run then ends with 1 when a count is over its cap, and names it on standard error; a broken file or a bad `--max` still ends with 2. Set each cap to today's count, and lower it as the gaps are filled.
