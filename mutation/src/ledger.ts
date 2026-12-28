// The part for the mutation ledger (`plugins/vicara/tests/mutations.json`) (stage 3).
// 変異の台帳（`plugins/vicara/tests/mutations.json`）の部品（段3）。
//
// Gives the same answers as _mkey, mut_key, and new_in_ledger in the Python harness (`plugins/vicara/tests/test_mutations.py`).
// Python の器（`plugins/vicara/tests/test_mutations.py`）の _mkey・mut_key・new_in_ledger と同じ答えを出す。
// A target's key is made from **the contents of the ledger entry itself** (if the contents change by even 1 character, it is a different target. Promise key-2).
// 的の鍵は**台帳の項目の中身そのもの**から作る（中身が 1 文字でも変われば別の的。約束 key-2）。
// The idle-time check (`scripts/mutation_idle.mts`) also looks up its own ledger (ledger.json) with this key.
// 空いている時の点検（`scripts/mutation_idle.mts`）も、この鍵で自分の台帳（ledger.json）を引く。
// **If it is off by even 1 character, the check reads the same target as a different one and loses the record of hitting it**, so the old-vs-new comparison is done over every entry of the real ledger
// **1 字でもずれると、点検は同じ的を別の的と読み、当てた記録を失う**ので、新旧の比較は本物の台帳の全項目で見る
// (`test/test_ledger.ts`).
// （`test/test_ledger.ts`）。
import { createHash } from "node:crypto";
import { msg } from "./messages.ts";

/** A target declared equivalent (G3-3, 2026-10-11): the change is known to leave the output the same, so no check turning red is the right
 *  answer. The field holds the reason. Found on CardDemo (adding 0 to either side of the sum gives the same total)
 *  意味の同じ変異と宣言した的（G3-3、2026-10-11）: 書き換えても出力が変わらないと分かっているので、どの検査も赤くならないのが正しい答え。
 *  欄には理由を書く。CardDemo で見つけた（0 を貸方・借方のどちらに足しても合計は同じ） */
export function isEquivalent(m: { equivalent?: unknown }): boolean {
  return typeof m.equivalent === "string" && m.equivalent.trim() !== "";
}

/** Whether a target's result fails the run: anything but red, and for an equivalent target anything but not_red (red there means the
 *  declaration is wrong, or the program changed so the two are no longer the same)
 *  的の結果が回を落とすか: 赤でなければ落とす。意味の同じ的は not_red でなければ落とす（赤なら宣言が誤っているか、作りが変わって同じでなくなった） */
export function failsRun(m: { equivalent?: unknown }, result: string): boolean {
  return isEquivalent(m) ? result !== "not_red" : result !== "red";
}

/** Whether a target declared equivalent turned red, counting not_exact as red as the report does (the declaration is wrong)
 *  意味の同じ的が赤になったか。報告と同じく not_exact も赤に数える（宣言の誤り） */
export function equivalentBroke(m: { equivalent?: unknown }, result: string | undefined): boolean {
  return isEquivalent(m) && (result === "red" || result === "not_exact");
}

/** One ledger entry (the type lists only the fields the harness reads. Other fields also go into the key)
 *  台帳の 1 項目（欄は器が読むものだけを型に書く。ほかの欄も鍵には入る） */
export interface Mutation {
  file: string;
  find: string;
  replace: string;
  expect_red: string;
  why?: string;
  by?: string;
  test?: string;
  [k: string]: unknown;
}

// Code-point order, same as Python's sorted()
// Python の sorted() と同じ、符号点の順
function byCodePoint(a: string, b: string): number {
  const x = [...a], y = [...b];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i].codePointAt(0)! - y[i].codePointAt(0)!;
    if (d !== 0) return d;
  }
  return x.length - y.length;
}

/**
 * The same string as Python's `json.dumps(v, sort_keys=True, ensure_ascii=False)`.
 * Python の `json.dumps(v, sort_keys=True, ensure_ascii=False)` と同じ文字列。
 * Separators are `", "` and `": "` (Python's defaults). String escaping is the same as JSON.stringify
 * 区切りは `", "` と `": "`（Python の既定）。文字列の逃がし方は JSON.stringify と同じ
 * (`"`, `\`, and control characters. With ensure_ascii=False, non-ASCII is left as is).
 * （`"` `\` と制御文字。ensure_ascii=False なので ASCII の外はそのまま）。
 */
export function pyJsonDumps(v: unknown): string {
  if (v === null) return "null";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") {
    if (!Number.isInteger(v)) throw new Error(msg("ledger.float", { value: v }));
    return String(v);
  }
  if (typeof v === "string") return JSON.stringify(v);
  if (Array.isArray(v)) return "[" + v.map(pyJsonDumps).join(", ") + "]";
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    return "{" + Object.keys(o).sort(byCodePoint).map((k) => JSON.stringify(k) + ": " + pyJsonDumps(o[k])).join(", ") + "}";
  }
  throw new Error(msg("ledger.not_json", { type: typeof v }));
}

/** The string used to compare targets (the harness's `_mkey`) / 的の比べに使う文字列（器の `_mkey`） */
export function mkey(m: Mutation): string {
  //   The promise field (which promise the target guards) is left out of the key (G1 step 2, 2026-10-08): linking a target to a promise, or
  //   relinking it, keeps it the same target. The same formula as the harness's _mkey (tests/contract_tools.py until 3-2; its two lines are kept in test/test_ledger.ts)
  //   的の promise 欄（どの約束を守るか）は鍵に入れない（G1 段2、2026-10-08）。約束へのつなぎを足しても直しても、的は同じ的のまま。
  //   器の _mkey（段3-2 までの tests/contract_tools.py。2 行は test/test_ledger.ts に残した）と同じ式
  //   The wide field (why a mutation changes more than one small place; G2-5) is an explanation, not the target, so it is left out too
  //   (2026-10-10; adding the reason changed 11 keys and cut their check times and records) ／ wide 欄（変異が 1 か所の小さな所より広く変える
  //   理由。G2-5）も説明であって的の中身ではないので外す（2026-10-10。理由を足したら 11 本の鍵が変わり、点検の時刻と記録が切れた）
  //   The equivalent field (the reason a mutation leaves the output the same; G3-3) is left out too: it changes how the result is counted, not
  //   the result, so fixing the reason keeps the record (2026-10-11, ratchetreview review) ／ equivalent 欄（出力が変わらない理由。G3-3）も外す。
  //   結果でなく数え方を変える欄なので、理由を直しても記録が続く（2026-10-11、ratchetreview の査読）
  const { promise: _p, wide: _w, equivalent: _e, ...rest } = m as Mutation & { promise?: unknown; wide?: unknown; equivalent?: unknown };
  return pyJsonDumps(rest as Mutation);
}

/** A target's short key (the harness's `mut_key`). The first 16 hex characters of the sha256
 *  的の短い鍵（器の `mut_key`）。sha256 の 16 進の頭 16 字 */
export function mutKey(m: Mutation): string {
  return createHash("sha256").update(mkey(m), "utf8").digest("hex").slice(0, 16);
}

/**
 * The key sources of targets **not present in the same form** in the previous version of the ledger (the harness's `new_in_ledger`).
 * 前の版の台帳に**同じ形で無い**的の鍵の元（器の `new_in_ledger`）。
 * If the previous version cannot be read (null), all are read as new (lean toward hitting everything).
 * 前の版が読めなければ（null）全部を新しいと読む（丸ごとで当てる側に倒す）。
 */
export function newInLedger(muts: Mutation[], old: Mutation[] | null): Set<string> {
  const prev = new Set((old ?? []).map(mkey));
  return new Set(muts.map(mkey).filter((k) => !prev.has(k)));
}
