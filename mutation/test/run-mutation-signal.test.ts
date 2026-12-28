// Even when the entry point is stopped, the runner's group, the copy and the running mark are not left behind (generic runner stage 4 part 2 review, 2026-10-02)
// 入口を止めても、走らせ役の組・写し・走行中の印が残らない（汎用の走らせ役 段4 その2 の査読、2026-10-02）
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";

const BIN = join(import.meta.dirname, "..", "bin", "run-mutation.ts");

test("走っている途中で入口に SIGTERM を送ると、子の組・写し・印の 3 つとも残らず、終了値は 143", async () => {
  const repo = mkdtempSync(join(tmpdir(), "sig-target-"));
  const state = mkdtempSync(join(tmpdir(), "sig-state-"));
  const mark = join(repo, "runner-finished");
  const started = join(repo, "runner-started");
  try {
    writeFileSync(join(repo, "app.txt"), "VALUE=1\n");
    mkdirSync(join(repo, ".ratchet-ledger"));
    const L = (f: string, x: unknown) => writeFileSync(join(repo, ".ratchet-ledger", f), JSON.stringify(x));
    L("target.json", { name: "sig" });
    //   The runner sleeps 4 seconds and then places the mark. If the whole group stops, the mark is not placed
    //   走らせ役は 4 秒寝てから印を置く。組ごと止まれば、印は置かれない
    //   It also leaves a start mark, so the signal is sent only once the runner is really running (2026-10-05: after the anchors came in, a signal at a
    //   fixed 1.5 s arrived during the anchors, before the runner started, and the test passed even with the group-stopping code removed; mutation 497)
    //   起動の印も置き、走らせ役が本当に走ってから合図を送る（2026-10-05: 錨が入った後、決まった 1.5 秒の合図は錨の途中、走らせ役の起動前に届き、
    //   組を止めるコードを消しても試験が通っていた。的 497）
    L("runners.json", { slow: { cmd: ["bash", "-c", `touch ${started}; sleep 4; touch ${mark}`], timeout_s: 30, output: "jsonl" } });
    L("tests.json", { "TST-1": { name: "x", runner: "slow" } });
    L("mutations.json", [{ file: "app.txt", find: "VALUE=1", replace: "VALUE=2", expect_red: ["TST-1"], why: "w", by: "t" }]);
    spawnSync("git", ["-C", repo, "init", "-q"]);
    //   Have the copy made in a temporary location just for this test and count only there. Counting mut- in the shared $TMPDIR,
    //   other tests running alongside and the current harness's copies (same prefix) get in and make it flaky (measured in the stage 4 part 2 re-take review)
    //   写しは、この試験だけの一時の置き場に作らせて、そこだけを数える。共有の $TMPDIR の mut- を数えると、
    //   並んで走るほかの試験や今の器の写し（同じ接頭辞）が入って揺れる（段4 その2 の取り直しの査読で実測）
    const priv = mkdtempSync(join(tmpdir(), "sig-tmp-"));
    const muts = () => readdirSync(priv).filter((x) => x.startsWith("mut-")).length;
    const before = muts();
    const p = spawn(process.execPath, [BIN, "--repo", repo, "--no-record", "--no-anchors", "0"], { env: { ...process.env, MAYNAE_STATE_DIR: state, TMPDIR: priv } });
    for (let k = 0; k < 100 && !existsSync(started); k++) await new Promise((res) => setTimeout(res, 100));
    assert.ok(existsSync(started), "走らせ役が起動した");
    assert.ok(readdirSync(state).some((f) => f.startsWith("mutation-run-generic-")), "走っている間は印が在る");
    //   The live runner groups are written to their own file for whoever has to SIGKILL the entry point (switch follow-up, 2026-10-06)
    //   生きている走らせ役の組は、入口を SIGKILL する側のために別の file に書く（切り替えの後の直し、2026-10-06）
    const gf = readdirSync(state).find((f) => f.startsWith("mutation-groups-generic-"));
    assert.ok(gf, "走っている間は組の file が在る");
    const [owner, groups] = readFileSync(join(state, gf!), "utf-8").split("\n");
    assert.equal(Number(owner), p.pid, "1 行目は入口の PID");
    assert.ok(groups.trim().split(" ").filter(Boolean).length >= 1, "2 行目に走らせ役の組");
    p.kill("SIGTERM");
    const code = await new Promise<number | null>((res) => p.on("exit", (c) => res(c)));
    assert.equal(code, 143);
    assert.equal(readdirSync(state).some((f) => f.startsWith("mutation-run-generic-")), false, "印が残った");
    assert.equal(readdirSync(state).some((f) => f.startsWith("mutation-groups-generic-")), false, "組の file が残った");
    assert.equal(before, 0);
    assert.equal(muts(), 0, "写しが残った");
    rmSync(priv, { recursive: true, force: true });
    await new Promise((res) => setTimeout(res, 4000));
    assert.equal(existsSync(mark), false, "走らせ役が止まらずに走り切った");
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(state, { recursive: true, force: true });
  }
});
