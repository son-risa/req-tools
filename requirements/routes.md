# List of entry points (routes)

The entry points of the CLI tool, listed as "routes" for links.ts and drift.ts. The source is "1. 入口" (1. Entry points) in `requirements/inventory.sh`.

- `cli`: commands run directly. Arguments that change the type of output (`--new-out`, `--hashes`, `--pr`, `--json`, `--places`, `--out`, `--check`) are separate entry points; arguments that only pass input (`--config`, `--root` and so on) are not split
- `sh`: scripts
- `job`: steps inside a workflow job that call a tool. When one job calls a tool twice, each step is separate
- Not included: the `npm test` step of `test.yml#test` (it only runs this repo's tests; it is how a non-functional requirement is verified). The tool steps of that job are listed

| Entry point |
|---|
| `cli drift.ts` |
| `cli drift.ts --new-out` |
| `cli drift.ts --hashes` |
| `cli drift.ts --pr` |
| `cli links.ts` |
| `cli links.ts --json` |
| `cli links.ts --places` |
| `cli build.ts` |
| `cli nf-sort.ts` |
| `cli nf-sort.ts --out` |
| `cli rules/build.ts` |
| `cli places.ts` |
| `cli places.ts --check` |
| `cli qa/generate.ts` |
| `cli qa/generate.ts --check` |
| `cli qa/questions-check.ts` |
| `cli facts.ts` |
| `cli facts.ts --check` |
| `cli ledger.ts` |
| `cli ledger.ts --json` |
| `cli bundle.ts` |
| `cli bundle.ts --json` |
| `cli verdicts.ts` |
| `cli verdicts.ts --json` |
| `cli tasktext.ts` |
| `cli tasktext.ts --json` |
| `cli tablefit.ts` |
| `cli tablefit.ts --json` |
| `cli pages.ts` |
| `cli placement-table.ts` |
| `cli placement-table.ts --check` |
| `cli placement-check.ts` |
| `cli source-check.ts` |
| `cli source-check.ts --write` |
| `cli mutation/bin/run-mutation.ts` |
| `cli mutation/bin/run-mutation.ts --result-json` |
| `cli mutation/bin/mutation-due.ts` |
| `cli mutation/bin/mutation-due.ts --changed-only` |
| `cli mutation/bin/mutation-results.ts pick` |
| `cli mutation/bin/mutation-results.ts merge` |
| `cli mutation/bin/mutation-results.ts check` |
| `sh systems/rust-idp/run.sh` |
| `sh systems/amate-apple/run.sh` |
| `sh systems/req-tools/run.sh` |
| `job systems.yml#rust-idp links.ts --places` |
| `job systems.yml#rust-idp links.ts` |
| `job systems.yml#amate-apple links.ts --places` |
| `job systems.yml#amate-apple links.ts` |
| `job systems.yml#amate-apple drift.ts --new-out` |
| `job systems.yml#req-tools places.ts --check` |
| `job systems.yml#req-tools links.ts --places` |
| `job systems.yml#req-tools links.ts` |
| `job systems.yml#req-tools drift.ts --new-out` |
| `job rust-idp-drift.yml#check drift.ts --new-out` |
| `job rust-idp-drift.yml#check gh issue` |
| `job pages-watch.yml#pages pages.ts --out` |
| `job pages-watch.yml#pages gh issue` |
| `job rust-idp-nonfunctional.yml#check nf-sort.ts --out` |
| `job test.yml#test placement-table.ts --check` |
| `job test.yml#test drift.ts --pr` |
| `job test.yml#test source-check.ts` |
| `job test.yml#test facts.ts --check` |
| `job test.yml#test ledger.ts` |
| `job placement.yml#check placement-check.ts` |
