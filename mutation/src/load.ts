// The machine's load around a mutation run (2026-10-15, TODO: tell load from weight).
// 変異の走行のまわりの機械の負荷（2026-10-15。TODO「負荷か重さかを、記録から分けられるように」）。
//
// The same 3 parallel jobs took 250 to 900 s per target on the same day, and the record could not say whether the contract had grown or another
// session's run was overlapping (the 10-14 look into it). The run record keeps the load average at the start and end, the 1-minute peak, and the
// largest number of other heavy runs seen at once, sampled every minute; each target keeps the 1-minute load when it ended.
// 同じ並列 3 でも、1 本が 250〜900 秒と揺れ、契約試験が重くなったのか、ほかのセッションの走行と重なったのかを記録から分けられなかった（10-14 の調べ）。
// 走行の記録に、始めと終わりの混み具合（1・5・15 分の平均）・1 分平均の最大・同時に走っていたほかの重い走行の最大数を、1 分ごとに数えて残す。
// 的ごとには、終わったときの 1 分平均を残す。
//
// Other heavy runs are counted from `ps`: this run, its own descendants and its own ancestors (the local CI that called it) are not counted, and
// a peer counts once per tree (a run and the contract it spawned are one). When ps cannot be read the count is null, not 0 (not measured is not none).
// ほかの重い走行は ps から数える。この走行・その子孫・祖先（呼んだ手元 CI）は数えず、ほかの走行は木ごとに 1 つ（走行と、それが起こした契約試験で 1 つ）。
// ps が読めなければ数は null（0 と書かない。測っていないことを「無い」と書かない）。
import { loadavg } from "node:os";

/** Names of the heavy runs, and how to find them in a command line ／ 重い走行の名前と、命令の行での見つけ方 */
export const PEERS: ReadonlyArray<readonly [string, RegExp]> = [
  ["run-mutation", /run-mutation/],
  ["ci_local", /ci_local\.(py|mts)/],
  //   The contract run is the bundler (2026-11-13, P4 stage 3-6; it was `test_contract.py`, removed) / 契約試験の走りは束ね役（もとは test_contract.py。消した）
  ["run_contract", /run_contract\.mts/],
];

export interface LoadSummary {
  start: number[]; end: number[]; samples: number; peak1: number;
  peers_max: number | null; peers_seen: string[];
}

/** Heavy runs other than this process's own tree, from `ps -A -o pid=,ppid=,command=` text: one per tree. Null when the text is null
 *  ps の出力（`ps -A -o pid=,ppid=,command=`）から、この過程の木の外の重い走行を、木ごとに 1 つ数える。出力が null なら null */
export function countPeers(psText: string | null, selfPid: number): { n: number; names: string[] } | null {
  if (psText === null) return null;
  const rows = new Map<number, { ppid: number; cmd: string }>();
  for (const line of psText.split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (m) rows.set(Number(m[1]), { ppid: Number(m[2]), cmd: m[3] });
  }
  const kind = (pid: number) => PEERS.find(([, re]) => re.test(rows.get(pid)?.cmd ?? ""))?.[0] ?? null;
  //   This run's own tree: itself and its descendants, then its ancestors as a list only. Descendants are walked from this run alone: walking
  //   them from the ancestors too would take in every other session under the same terminal or shell (load-record review repair-1)
  //   この走行の木: 自分と子孫、それに祖先を列だけ。子孫は自分からだけたどる。祖先からもたどると、同じ端末・shell の下のほかのセッションが
  //   みな自分の木に入り、重なりが 0 に見える（load-record の査読 repair-1）
  const mine = new Set<number>([selfPid]);
  for (let grew = true; grew;) {
    grew = false;
    for (const [pid, r] of rows) if (!mine.has(pid) && mine.has(r.ppid) && r.ppid !== 1) { mine.add(pid); grew = true; }
  }
  for (let p = rows.get(selfPid)?.ppid; p !== undefined && p > 1 && !mine.has(p); p = rows.get(p)?.ppid) mine.add(p);
  const names = new Set<string>();
  let n = 0;
  for (const pid of rows.keys()) {
    const k = kind(pid);
    if (k === null || mine.has(pid)) continue;
    //   A heavy run under another heavy run is part of that tree ／ 重い走行の下の重い走行は、その木の一部
    let under = false;
    for (let p = rows.get(pid)?.ppid; p !== undefined && p > 1; p = rows.get(p)?.ppid) if (kind(p) !== null) { under = true; break; }
    if (under) continue;
    n++;
    names.add(k);
  }
  return { n, names: [...names].sort() };
}

const round2 = (x: number) => Math.round(x * 100) / 100;

/** The 1-minute load average now, to 2 places ／ いまの 1 分平均（小数 2 桁） */
export function load1(): number { return round2(loadavg()[0]); }

/** Watch the load while a run goes on: sample() once a minute, summary() at the end. `ps` and `avg` are injected for tests
 *  走行の間の負荷を見る: 1 分ごとに sample()、終わりに summary()。ps と avg は試験のために差し替えられる */
export class LoadWatch {
  private readonly startAvg: number[];
  private samples = 0;
  private peak = 0;
  private peersMax: number | null = null;
  private peersUnknown = false;
  private readonly seen = new Set<string>();
  private readonly ps: () => string | null;
  private readonly selfPid: number;
  private readonly avg: () => number[];
  constructor(ps: () => string | null, selfPid: number, avg: () => number[] = loadavg) {
    this.ps = ps;
    this.selfPid = selfPid;
    this.avg = avg;
    this.startAvg = this.avg().map(round2);
    this.peak = this.startAvg[0];
    this.sample();
  }
  sample(): void {
    this.samples++;
    this.peak = Math.max(this.peak, round2(this.avg()[0]));
    let text: string | null;
    try { text = this.ps(); } catch { text = null; }
    const c = countPeers(text, this.selfPid);
    //   Once any sample could not count, the maximum is not known ／ 1 度でも数えられなければ、最大は分からない
    if (c === null) { this.peersUnknown = true; return; }
    this.peersMax = Math.max(this.peersMax ?? 0, c.n);
    for (const k of c.names) this.seen.add(k);
  }
  summary(): LoadSummary {
    return { start: this.startAvg, end: this.avg().map(round2), samples: this.samples, peak1: this.peak,
      peers_max: this.peersUnknown ? null : this.peersMax, peers_seen: [...this.seen].sort() };
  }
}
