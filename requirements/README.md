# req-tools' own requirements

The seven requirement lists, non-functional requirements and requirement details of req-tools (the tools in this repo). The placement follows "Shape of a system's repo" in `placement.md`. The rules are `rules/rules.md` and `rules/nonfunctional.md`.

The version this is based on is `_source` in `rows.json` (repo and commit).

## The system's type, and how the rules are applied

req-tools is a CLI tool (commands, scripts and scheduled workflow runs). The section "Building for CLI tools" in `rules/rules.md` is based on what was decided here (2026-12-11). The rules were applied as follows.

- Entry points: commands run directly are split by arguments that change the type of output (`--new-out`, `--hashes`, `--json`, `--places`, `--out`, `--check`); arguments that only pass input are not split. Scripts (`systems/<名>/run.sh`) and steps inside workflow jobs that call a tool are also entry points. The list of entry points is `routes.md`
- Permission columns: two, 「運用者」 (operator: the person who types the command) and 「仕組み」 (mechanism: a GitHub Actions run). Neither is divided by relationship to objects. There is no authorization; anyone who can type the command can call it. The mechanism column is allowed only for operations that have a step in a workflow
- Screen list: none. The reason is `_screens` in `systems/req-tools/links.json`
- Data model: there is no DB, so the files and temporary files the tools write are the rows (rule 17 of the data model). The system trees and ledgers, which are only read, are not listed
- Settings: fields of settings files (`drift.json`, `links.json`, build's `config.json`, fixed values in workflows), arguments with defaults, environment variables read by scripts, and the shape of deployment. `default: false` switch arguments that change the type of output (such as `--check`) are not made setting rows; they are taken as separate entry points (switches that do not change the type are made setting rows as arguments with defaults; the same as the section "Building for CLI tools" in `rules/rules.md`). The inventory picks up only defaults written with `default:`, so defaults written with `??` (`--root` and `--lists` of `qa/generate.ts`) are made setting rows by hand even though they do not appear in the inventory

## Files

| File | Contents |
|---|---|
| `data/rows.json` | Object × operation × permission (`ROWS`) and entry points outside the table (`outside`) |
| `data/settings.json` | Settings (`ST`), where they take effect (`SCL`), links to ① entry points (`GATE`, `GN`), two gates to the same store (`SP`), and what could not be read (`UR`) |
| `data/external.json` | External systems (`XS`), exits not in the list (`XO`), and parts that do not talk to the outside (`parts`) |
| `data/xops.json` | External object × operation (`XOR`). External counterparts only |
| `data/dmodel.json` | Data model (`DMR`) and the operations used (`DMOP`) |
| `data/steps.json` | Procedures (`T-`) |
| `data/details.json` | Requirement details (`RD`). English and Japanese. Row ids of the seven lists in `from` |
| `data/nonfunctional.json` | The non-functional requirements list (`NF`). `ipa` is filled in when making the sorting table (`systems/<system>/nonfunctional/`) |
| `data/no_detail.json` | Rows decided to get no requirement detail, and the reasons (`ND`) |
| `routes.md` | The list of entry points. links.ts and drift.ts read it as routes |
| `inventory.sh` | Prints the stage 1 inventory by command. The seven lists are written so that every item of the inventory appears somewhere exactly once |
| `places.ts` (tool at the repo root) | Builds locations (`<欄>` as file:line) from the markers of the seven lists (`{file, find}` in `<欄>_mark`). `--check` writes nothing and only checks that they match |

Locations (`at`, `reader`, `tool`, `e`) are not written by hand; fix the markers and run `node places.ts --config systems/req-tools/links.json --root .`.

## Checks

```
requirements/inventory.sh
node places.ts --config systems/req-tools/links.json --root . --check
node links.ts --config systems/req-tools/links.json --root . --places
node links.ts --config systems/req-tools/links.json --root .
```
