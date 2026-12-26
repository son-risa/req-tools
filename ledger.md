# Ledger format

The ledger (`.vicara/ledger/` in each repo) ties each promise to the tests that check it and the mutations that should turn those tests red. Repos write it in three families today. This page sets the small core that every repo shares, and leaves the rest to each family as extensions. `ledger.ts` counts how far a ledger is from the core; a gap never fails a build.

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

## Extensions
Every other field of a promise belongs to a family and keeps its meaning there, for example `kind`, `source`, `category`, `from`, `check`, `break`, `no_target`, `retirement`, `hole`, `module`, `spec`, `legacy_id`, `overlaps`, `requirement`, `operations`, `settings`, `closed` and `origin`. A new promise field is added to the list in `ledger.ts` in the same PR, so the count of unknown fields stays a signal. Fields of tests, mutations and runners other than those in the core are not listed or counted.

## Optional files
Two files may sit next to `promises.json`. Neither is required; a repo that has them gets them counted.

### Requirements without promises
`requirements.json` holds requirements keyed by id (`REQ-<number>`), each with a `state`; `active` and `current` mean the requirement is live. A promise names its requirement in `requirement` (an id or a list of ids). A live requirement that no active promise names carries `no_promise`: a reason in English, for example which other promise holds it, or that the requirement should be retired. A missing reason is a gap to fill, not a reason.

### Upstream-test index
`test-index.json` indexes tests that came from upstream, by file:

```json
{
 "_note": "keys starting with _ are notes",
 "tests/oauth/token.test.ts": { "requirements": ["REQ-12"], "kind": "A" }
}
```

The key is the test file's path from the repository root. `requirements` lists the live requirements the file exercises. `kind` is one of:

- `A`: goes through an entrance (an HTTP route, a CLI, the assembled app, a screen render).
- `B`: uses the real database but calls parts directly.
- `C`: uses a fake peer or a child process and calls parts.
- `D`: a unit test.

The index is not a tie: a promise still ties its tests through `tests.json`. A promise picks an `A` test; when there is none it picks a `B` test and says why. `C` and `D` tests are run but not tied to promises.

## Language
- New prose (`break`, `why`, `no_target`, `note`, `_why`) and new enum values (such as a new `category`) are English. Japanese names for enum values go in the glossary.
- Existing Japanese prose is not translated for its own sake: no hash or check reads it.
- Translations carry no value that the source does not publish (see the Languages section of `placement.md`).
- Write every ledger as if it were public, also in a private repo: ledgers of private repos are copied to public ones. No field (`en`, `ja`, prose, `origin`) holds a non-public value, a secret or a person's name.

## Counting
`node ledger.ts --ledger <.vicara/ledger> [--json]` prints, for `promises.json`: the number of promises by shape (inline, detail, both, neither), inline promises with no `en` yet and with neither `ja` nor `text` (retired promises keep the text they had and are not counted), detail promises with no `text_sha256`, states outside the core and the `current` alias, ids not of the form `PRM-<number>`, and fields that are neither core nor a known extension. For `tests.json` it counts tests with neither `name` nor `file`; for `mutations.json`, mutations whose `expect_red` is not a non-empty list of `TST-<number>` ids, and, apart, mutations with no `promise`. It ends with 0 whatever the gaps are, and with 2 when a file cannot be read or is not an object or a list of objects. When `requirements.json` is there, it counts live requirements that no active promise names and that carry no `no_promise`. When `test-index.json` is there, it counts keys that are not a file inside the repository (the root is two levels above the ledger directory), requirement ids that are not live in `requirements.json` (an empty list counts once), and kinds other than `A` to `D`. Each repo may print it in CI: a gap never fails the build, a broken file does.
