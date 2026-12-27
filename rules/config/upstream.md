# Taking in an upstream project's changes

This applies to a repo that carries its own changes on top of an upstream project.

Status: a proposal. It becomes a rule after a rehearsal shows it is no worse than the last two intakes done the old way (patch files kept by hand). When it becomes a rule, also revise the patch-based item of `../rules.md` (building with patches applied to an upstream copy).

1. Connect the upstream history to your repo's git, so the upstream commits are ancestors of yours. The difference from upstream is then what git shows (`git log upstream/main..main`, `git diff upstream/main...main`). Keep no separate hand-written ledger of it.
2. One issue, one fix, one pull request. Why a change was made is read from its pull request.
3. When a list of your changes as patches is wanted (to review, to offer upstream), make it from the history (`git format-patch upstream/main..main`). Patches are an output, not a source kept by hand.
4. When upstream adopts one of your changes, the next intake resolves it in the merge, or you revert your commit before the merge. Write which in the intake's pull request.
5. Measure each intake: the upstream commits taken, the files that conflicted, the hours, the tokens, and the holes found after it. Compare per conflicting file, since intakes differ in size.
6. Run the upstream tests at each intake, and sort every upstream test file by kind in `test-index.json` (see "Upstream-test index" in `../../ledger.md`). Only entrance (`A`) tests back promises; the others need no requirement.

## Why not keep patch files by hand

The old way kept every change as a separate patch file with a ledger row, so a change could be dropped alone. In one system, its own review found that only a small share of its patches could in fact be dropped alone, and keeping the patches in step took a share of every change. The history holds the same facts, and a patch list can be made from it when needed.
