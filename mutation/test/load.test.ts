// The machine's load around a mutation run (src/load.ts): other heavy runs are counted once per tree, outside this run's own tree (2026-10-15)
// 変異の走行のまわりの負荷（src/load.ts）: ほかの重い走行を、この走行の木の外で、木ごとに 1 つ数える（2026-10-15）
import { test } from "node:test";
import assert from "node:assert/strict";
import { countPeers, LoadWatch } from "../src/load.ts";
import { makeRecord } from "../src/runner-record.ts";

//   pid ppid command. 100 is this run (called by the local CI 90); 200 is another session's run with its contract 201; 300 is another local CI
//   pid ppid command。100 がこの走行（手元 CI 90 から呼ばれた）。200 はほかのセッションの走行と、その契約試験 201。300 はほかの手元 CI
//   (90 is the Python form of the local CI until 2026-11-11, 300 the TS form; both are found) / 90 は 2026-11-11 までの Python の手元 CI、300 は TS の手元 CI（どちらも拾う）
const PS = [
  "  1     0 /sbin/launchd",
  " 80     1 -zsh",
  " 90    80 python3 plugins/vicara/scripts/ci_local.py --fast",
  "100    90 node packages/core/bin/run-mutation.ts --production",
  "110   100 node plugins/vicara/tests/run_contract.mts --from plugins/vicara/tests/_slice_contract.json",
  "200     1 node packages/core/bin/run-mutation.ts --only-keys k.txt -j 3",
  "201   200 node plugins/vicara/tests/run_contract.mts",
  "300     1 node plugins/vicara/scripts/ci_local.mts --fast",
  "400     1 vim notes.md",
].join("\n");

test("ほかの重い走行（負荷の記録）: この走行の木（自分・子孫・呼んだ手元 CI）は数えず、ほかの走行は木ごとに 1 つ数える", () => {
  assert.deepEqual(countPeers(PS, 100), { n: 2, names: ["ci_local", "run-mutation"] }, "ほかのセッションの走行と契約試験で 1 つ、ほかの手元 CI で 1 つ");
  assert.deepEqual(countPeers(PS.split("\n").filter((l) => !/^\s*(200|201|300)\s/.test(l)).join("\n"), 100), { n: 0, names: [] }, "自分の木だけなら 0");
  assert.equal(countPeers(null, 100), null, "ps が読めなければ null（0 と書かない）");
  //   同じ端末（706）の下に 2 つのセッション。こちら（790 の下の 100）と、ほかのセッション（782 の下の 500 とその契約試験 501）
  const SAME_TERM = [
    "  1     0 /sbin/launchd", "706     1 Terminal", "784   706 -zsh", "790   784 claude", "782   706 -zsh", "777   782 claude",
    "100   790 node packages/core/bin/run-mutation.ts --production",
    "500   777 node packages/core/bin/run-mutation.ts --only-keys k.txt",
    "501   500 node plugins/vicara/tests/run_contract.mts",
  ].join("\n");
  assert.deepEqual(countPeers(SAME_TERM, 100), { n: 1, names: ["run-mutation"] }, "同じ端末の下のほかのセッションの走行も数える（祖先から子孫へは広げない。load-record の査読）");
});

test("負荷の見張り（負荷の記録）: 始めと終わりの平均・1 分平均の最大・ほかの走行の最大数を残し、1 度でも数えられなければ最大は null", () => {
  let avg = [1, 2, 3];
  const w = new LoadWatch(() => PS, 100, () => avg);
  avg = [5.123, 2, 3];
  w.sample();
  avg = [2, 2, 3];
  assert.deepEqual(w.summary(), { start: [1, 2, 3], end: [2, 2, 3], samples: 2, peak1: 5.12, peers_max: 2, peers_seen: ["ci_local", "run-mutation"] });
  const u = new LoadWatch(() => { throw new Error("no ps"); }, 100, () => [1, 1, 1]);
  assert.equal(u.summary().peers_max, null, "ps が無い置き場では、ほかの走行の数は分からない");
  let calls = 0;
  const v = new LoadWatch(() => { if (calls++ === 0) return PS; throw new Error("ps went away"); }, 100, () => [1, 1, 1]);
  v.sample();
  assert.equal(v.summary().peers_max, null, "1 回目は数えられても、途中で 1 度でも数えられなければ、最大は分からない（2 と書かない）");
});

test("記録の欄（負荷の記録）: 走行の load と的ごとの load1 は、渡したときだけ書く（渡さなければ今までと同じ形）", () => {
  const o = { result: "red" as const, seconds: 1, rc: 1, checks: 3, hit: true, collateral: [] };
  const m = { key: "k", file: "f", expect_red: ["TST-1"] };
  const base = { started: new Date(0), finished: new Date(1000), head: null, dirty: false, manifest: 1 };
  const plain = makeRecord({ ...base, done: [{ m, runner: "r", names: ["n"], o }] });
  assert.equal("load" in plain, false);
  assert.equal("load1" in (plain.targets as Record<string, unknown>[])[0], false);
  const load = { start: [1, 1, 1], end: [2, 2, 2], samples: 3, peak1: 2.5, peers_max: 1, peers_seen: ["run-mutation"] };
  const rec = makeRecord({ ...base, done: [{ m, runner: "r", names: ["n"], o, load1: 1.5 }], load });
  assert.deepEqual(rec.load, load);
  assert.equal((rec.targets as Record<string, unknown>[])[0].load1, 1.5);
});
