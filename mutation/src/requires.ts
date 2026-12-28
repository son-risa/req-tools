// How to check each name in a runner's requires (what that machine needs) (stage 4 part 4, 2026-10-03).
// 走らせ役の requires（その機械に要るもの）の名前ごとの確かめ方（段4 その4、2026-10-03）。
//
// The meaning of the requires names in amate's table (runners.json, #224) is held by the README of amate's layer, and **how to check them is held on the ratchet side** (agreed with amate).
// amate の表（runners.json、#224）の requires の名前の意味は amate の層の README が持ち、**確かめ方は ratchet の側に持つ**（amate と合意）。
// Per-machine paths (/opt/homebrew/... etc.) are not written in the table. The check runs in the same environment as the runner (after env and unset_env are applied), where it will run.
// 機械ごとの道（/opt/homebrew/... など）は表に書かない。確かめは走らせ役と同じ環境（env・unset_env を当てた後）で、走らせる場所で行う。
// If something is missing, that runner's mutations are not run and are marked "not judged", with the reason left in unrunnable (kept separate from both red and hollow).
// 足りなければ、その走らせ役の変異は走らせずに「判定しない」とし、理由を unrunnable に残す（赤とも空洞とも分ける）。
import { spawn, spawnSync } from "node:child_process";
import { msg } from "./messages.ts";

export type Probe = (cwd: string, env: NodeJS.ProcessEnv) => Promise<string | null>;

const run = (cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) =>
  spawnSync(cmd, args, { cwd, env, encoding: "utf-8", timeout: 10_000 });

/** Start python3 -m http.server on port 0 and see whether it prints the listening port within 5 seconds (Homebrew's 3.14 did not. 2026-10-03)
 *  python3 -m http.server を番号 0 で立て、待ち受けの番号を 5 秒以内に出すか（Homebrew の 3.14 は出さなかった。2026-10-03） */
//   The missing reason includes the path of the python3 that was started and the tail of the output within those 5 seconds (it hung at noon and passed in the evening; to tell them apart next time it hangs)
//   足りない理由には、起こした python3 の道と、5 秒の間に出た出力の末尾を入れる（昼は止まり夕方は通った。次に止まったとき切り分けるため）
const httpServer: Probe = (cwd, env) => new Promise((resolve) => {
  const which = run("sh", ["-c", "command -v python3"], cwd, env).stdout?.trim() || msg("requires.not_found");
  const child = spawn("python3", ["-u", "-m", "http.server", "0", "--bind", "127.0.0.1"], { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  const done = (why: string | null) => { clearTimeout(t); try { child.kill("SIGKILL"); } catch { /* already finished ／ 終わっている */ } resolve(why); };
  const t = setTimeout(() => done(msg("requires.http_server_silent", { which, tail: JSON.stringify(out.slice(-120)) })), 5000);
  const on = (b: Buffer) => { out += b; if (/port \d+/.test(out)) done(null); };
  child.stdout.on("data", on);
  child.stderr.on("data", on);
  child.on("error", (e) => done(msg("requires.python3_start_failed", { error: e.message })));
});

/** A Postgres server the tests may create databases on (2026-11-14, agreed with amate). amate's pg runners do not start Postgres;
 *  they create one database per test on the server named by DATABASE_URL, inherited from the caller's environment. Checks, in order:
 *  ① DATABASE_URL is set ② psql connects (select 1) ③ the role may create databases. No psql on PATH is "missing" (do not pass by guessing).
 *  The reason never contains the URL or psql's stderr (it may name the host or user). The URL is passed to psql as an argument for under 10 s.
 *  試験がデータベースを作れる Postgres の server（2026-11-14、amate と合意）。amate の pg の走らせ手は Postgres を立てず、呼んだ側の環境の
 *  DATABASE_URL が指す server に試験ごとのデータベースを作る。確かめは順に ① DATABASE_URL が在る ② psql でつながる（select 1）③ その役割が
 *  データベースを作れる。psql が PATH に無ければ「足りない」（推測で通さない）。理由には URL も psql の stderr も入れない（host や user を含みうる）。
 *  URL は psql の引数として 10 秒未満だけ渡す */
const postgres: Probe = async (cwd, env) => {
  const url = env.DATABASE_URL;
  if (!url) return msg("requires.postgres_no_url");
  const q = (sql: string) => run("psql", [url, "-Atc", sql], cwd, env);
  const one = q("select 1");
  //   Only "not found" means no psql. A timeout (10 s) also sets error, and that is "cannot connect" ／ psql が無いのは「見つからない」だけ。時間切れ（10 秒）も error が立つが、それは「つながらない」
  if ((one.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") return msg("requires.postgres_no_psql");
  if (one.status !== 0 || (one.stdout ?? "").trim() !== "1") return msg("requires.postgres_unreachable", { rc: String(one.status) });
  const can = q("select rolcreatedb or rolsuper from pg_roles where rolname = current_user");
  return can.status === 0 && (can.stdout ?? "").trim() === "t" ? null : msg("requires.postgres_cannot_create");
};

/** Name → how to check. Returns the missing reason (null if satisfied) / 名前 → 確かめ方。返すのは足りない理由（足りていれば null） */
export const PROBES: Record<string, Probe> = {
  curl: async (cwd, env) => (run("curl", ["--version"], cwd, env).status === 0 ? null : msg("requires.curl")),
  python3: async (cwd, env) => (run("python3", ["-c", "pass"], cwd, env).status === 0 ? null : msg("requires.python3")),
  "python3-http-server": httpServer,
  postgres,
  "gnu-coreutils": async (cwd, env) => (/GNU coreutils/.test(run("mv", ["--version"], cwd, env).stdout ?? "") ? null : msg("requires.gnu_coreutils")),
  "upstream-remote": async (cwd, env) => {
    const r = run("git", ["for-each-ref", "--count=1", "refs/remotes/upstream"], cwd, env);
    return r.status === 0 && (r.stdout ?? "").trim() ? null
      : msg("requires.upstream_remote");
  },
};

/** Check all requires and return the list of missing reasons (empty means satisfied). Unknown names are also treated as missing (do not let them through by guessing)
 *  requires を全部確かめ、足りない理由の並びを返す（空なら足りている）。知らない名前も足りない扱い（推測で通さない） */
export async function checkRequires(names: string[], cwd: string, env: NodeJS.ProcessEnv): Promise<string[]> {
  const out: string[] = [];
  for (const n of names) {
    const p = PROBES[n];
    const why = p ? await p(cwd, env) : msg("requires.unknown_name", { name: n });
    if (why) out.push(`${n}: ${why}`);
  }
  return out;
}
