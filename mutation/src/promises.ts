// The promise card: one shape for every promise (G1 of generalising ratchet to the patent outline, 2026-10-08)
// 約束カード: どの約束も 1 つの形で持つ（骨子に合わせた汎化の G1、2026-10-08）
//
// The ledger's promises.json is the master. A card has its text, a state, a kind (which decides who approves weakening it), a source,
// an origin, and the records that its state needs (retirement, hold). Targets point at promises from their side (mutations `promise`);
// a card names at most the one check that states it (`check`) and never lists its targets (the map is one-way, 2026-09-30).
// 台帳の promises.json を正本にする。カードは文・状態・種類（弱めるのに誰の承認が要るか）・出どころ・由来と、状態が要る記録（引退・保留）を持つ。
// 的は的の側から約束を指す（的の `promise`）。カードは自分を言い表す検査を 1 本だけ名指し（`check`）、的は並べない（地図は片向き、2026-09-30）。
// A card may name the design items it implements (`spec`: D-<number> in docs/design/00_index.md; S4, 2026-10-08).
// カードは自分が実装する設計書の項目を名指してよい（`spec`: docs/design/00_index.md の D-<数>。S4、2026-10-08）。
//
// The rules apply to a ledger that declares `"_schema": 2`. Older ledgers (amate's, CardDemo's before moving) keep the id rule only.
// 決まりは `"_schema": 2` を宣言した台帳に当てる。古い台帳（amate のもの、移す前の CardDemo）は id の決まりだけのまま。
//
// Kinds `own` (the person in charge approves, in that turn, with `allow PROMISE`), `expert` (an expert approves
// with a reason), `dual` (the author and another person both approve). Adding a promise is free; weakening one needs approval.
// 種類は `own`（担当がそのターンの `allow PROMISE` で承認）・`expert`（専門家が理由とともに承認）・
// `dual`（作った人と別の人の両方が承認）。足すのは自由、弱めるには承認が要る。

import { msg } from "./messages.ts";

export const STATES = ["candidate", "active", "held", "retired", "rejected"] as const;
export const KINDS = ["own", "expert", "dual"] as const;
//   unrecorded: moved from a list that had no source field (ratchet's own promises, G1 step 2) ／ unrecorded: 出どころの欄の無い一覧から移した（ratchet 自身の約束、G1 段2）
export const SOURCES = ["failure", "requirement", "expert", "code", "enumeration", "unrecorded"] as const;
export type State = (typeof STATES)[number];
export type Kind = (typeof KINDS)[number];

/** How strong an approval each kind needs; moving to a lower number weakens a promise ／ 種類ごとの承認の重さ。小さい方へ移すと約束を弱める */
const KIND_WEIGHT: Record<Kind, number> = { own: 1, expert: 2, dual: 3 };

/** Moves allowed between states (anything else is refused) ／ 状態の移り方（ほかは拒む） */
const MOVES: Record<State, readonly State[]> = {
  candidate: ["active", "rejected"],
  active: ["held", "retired"],
  held: ["active", "retired"],
  retired: [],
  rejected: [],
};

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown) => typeof v === "string" && v.trim() !== "";
const ID = /^PRM-\d+$/;
//   A design item's number in the design document (docs/design/00_index.md; S4, 2026-10-08) ／ 設計書の項目の番号（docs/design/00_index.md。S4、2026-10-08）
const SPEC = /^D-\d+$/;
//   The number of the sentence's original in the system's own repo, for a card whose text lives there (rust-idp: `RD-146` in its
//   requirement details; 2026-12-07, the ledger is read from outside the system's repo) ／ 文の原本がシステムの repo に在る札の、原本の番号
//   （rust-idp は要件詳細の `RD-146`。2026-12-07、台帳をシステムの repo の外から読むようにした）
const DETAIL = /^[A-Z]+-\d+$/;
/** The fields that hold a promise's text: the old name and the two languages. A gate that watches a ledger
 *  keeps its own copy of this list, so this file does not import it ／ 約束の本文を持つ欄: 古い名と 2 つの言葉。台帳を見張る門は、
 *  自分の写しを持つ（この file は門を import しない） */
export const TEXT_KEYS = ["text", "ja", "en"] as const;
/** The text a card had before ja: `text`, else `name` (AMATE's cards), else none ／ ja の前の本文: text、無ければ name（AMATE の札）、どちらも無ければ無し */
const baseText = (c: Rec): string | undefined => (str(c.text) ? (c.text as string) : str(c.name) ? (c.name as string) : undefined);

/** Problems in one ledger's cards, as sentences (empty when valid) ／ 1 つの台帳のカードの食い違いを文で返す（正しければ空） */
export function cardProblems(promises: Rec): string[] {
  const out: string[] = [];
  if (promises._schema !== 2) return out;
  const ids = new Set(Object.keys(promises).filter((k) => !k.startsWith("_")));
  for (const id of ids) {
    const c = promises[id];
    if (!ID.test(id)) out.push(msg("promise.id", { id }));
    if (!isRec(c)) { out.push(msg("promise.not_object", { id })); continue; }
    //   The text may sit in text, ja or en (the ledger standard of 2026-12-16) ／ 本文は text・ja・en のどれに在ってもよい（2026-12-16 の台帳の標準）
    if (!TEXT_KEYS.some((k) => str(c[k])) && !(typeof c.detail === "string" && DETAIL.test(c.detail))) out.push(msg("promise.field", { id, field: "text" }));
    if (!STATES.includes(c.state as State)) out.push(msg("promise.enum", { id, field: "state", value: String(c.state), allowed: STATES.join("・") }));
    if (!KINDS.includes(c.kind as Kind)) out.push(msg("promise.enum", { id, field: "kind", value: String(c.kind), allowed: KINDS.join("・") }));
    if (!SOURCES.includes(c.source as (typeof SOURCES)[number])) out.push(msg("promise.enum", { id, field: "source", value: String(c.source), allowed: SOURCES.join("・") }));
    const o = c.origin;
    if (!isRec(o) || !str(o.repo) || !(typeof o.commit === "string" && /^[0-9a-f]{7,40}$/.test(o.commit)) || !(typeof o.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(o.date)))
      out.push(msg("promise.origin", { id }));
    if (c.state === "retired") {
      const r = c.retirement;
      if (!isRec(r) || !str(r.reason) || !(typeof r.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.date))) out.push(msg("promise.retirement", { id }));
      else {
        out.push(...approvalProblems(id, c.kind as Kind, r.approval));
        const succ = r.successors;
        if (!Array.isArray(succ)) out.push(msg("promise.successors", { id }));
        else {
          if (succ.length === 0 && !str(r.no_successor)) out.push(msg("promise.no_successor", { id }));
          for (const s of succ) {
            if (typeof s !== "string" || !ids.has(s)) out.push(msg("promise.successor_unknown", { id, successor: String(s) }));
            else if (s === id) out.push(msg("promise.successor_self", { id }));
          }
        }
      }
    } else if (c.retirement !== undefined) out.push(msg("promise.stray", { id, field: "retirement", state: String(c.state) }));
    if (c.state === "held") {
      const h = c.held;
      if (!isRec(h) || !str(h.reason) || !str(h.until) || !(typeof h.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(h.date))) out.push(msg("promise.held", { id }));
    } else if (c.held !== undefined) out.push(msg("promise.stray", { id, field: "held", state: String(c.state) }));
    if (c.state === "rejected" && !str(c.reason)) out.push(msg("promise.rejected_reason", { id }));
    if (c.spec !== undefined && !(Array.isArray(c.spec) && c.spec.length > 0 && c.spec.every((s) => typeof s === "string" && SPEC.test(s)) && new Set(c.spec).size === c.spec.length))
      out.push(msg("promise.spec", { id }));
    //   Intended overlaps (G2-3): pairs of promises that may react to the same mutation on purpose (defence in depth); the report leaves them out of
    //   the named overlaps. Each entry names another promise in the ledger and why ／ 意図した重なり（G2-3）: わざと同じ壊し方に反応してよい組（多層防御）。
    //   報告は名指しから外す。どの項目も台帳のほかの約束と理由を持つ
    if (c.overlaps !== undefined && !(Array.isArray(c.overlaps) && c.overlaps.length > 0 && c.overlaps.every((o) =>
      isRec(o) && typeof o.with === "string" && o.with !== id && ids.has(o.with) && str(o.reason)
      //   the other promise is active or held, so a declaration that went stale shows (G2-3 review) ／ 相手は現役か保留（古くなった宣言が見える。G2-3 の査読）
      && isRec(promises[o.with]) && ["active", "held"].includes(String((promises[o.with] as Rec).state)))))
      out.push(msg("promise.overlaps", { id }));
    //   Promises that cannot both hold (G2-6, D-16): each entry names another promise in the ledger and why. The report names a declared pair while
    //   both are active; which one wins is the priority of G9. The promise gate does not count adding a declaration as weakening (it names more)
    //   but counts removing one (it takes a pair out of the naming)
    //   両立しない約束（G2-6、D-16）: どの項目も台帳のほかの約束と理由を持つ。報告は両方が現役のあいだ名指す。どちらを採るかは G9 の優先順位。
    //   約束の門は、宣言を足すのは弱めるに数えない（名指しが増える）。外すのは数える（組が名指しから消える）
    if (c.conflicts !== undefined && !(Array.isArray(c.conflicts) && c.conflicts.length > 0 && c.conflicts.every((o) =>
      isRec(o) && typeof o.with === "string" && o.with !== id && ids.has(o.with) && str(o.reason)
      //   the other promise is active or held, as overlaps (G2-6 review) ／ 相手は現役か保留。overlaps と同じ決まり（G2-6 の査読）
      && isRec(promises[o.with]) && ["active", "held"].includes(String((promises[o.with] as Rec).state)))))
      out.push(msg("promise.conflicts", { id }));
  }
  return out;
}

/** The approval a kind needs ／ 種類が要る承認 */
function approvalProblems(id: string, kind: Kind, a: unknown): string[] {
  if (!isRec(a) || a.kind !== kind) return [msg("promise.approval_kind", { id, kind })];
  const by = Array.isArray(a.by) ? (a.by as unknown[]) : [a.by];
  if (!by.every(str)) return [msg("promise.approval_by", { id })];
  if (kind === "dual" && new Set(by as string[]).size < 2) return [msg("promise.approval_dual", { id })];
  if (kind === "expert" && !str(a.reason)) return [msg("promise.approval_reason", { id })];
  return [];
}

/** Problems in the change from one version of the ledger to the next (the base version, usually origin/main, and the new one)
 *  台帳のある版から次の版への変わり方の食い違い（比べる版、ふつうは origin/main と、新しい版） */
export function changeProblems(before: Rec, after: Rec): string[] {
  const out: string[] = [];
  //   Applies when either side is schema 2; going down from 2 is itself a problem (deleting `_schema` must not switch the rules off; ratchetreview, 10-08)
  //   どちらかが schema 2 なら当てる。2 から下げること自体を食い違いにする（`_schema` を消して決まりを外させない。ratchetreview の査読、10-08）
  if (before._schema === 2 && after._schema !== 2) out.push(msg("promise.schema_lowered"));
  if (before._schema !== 2 && after._schema !== 2) return out;
  for (const id of Object.keys(before)) {
    if (id.startsWith("_")) continue;
    const b = before[id], a = after[id];
    //   An id is never dropped or reused: a promise leaves only by retiring or being rejected, and keeps its record
    //   id は消さず、使い回さない: 約束は引退か不採用で去り、記録を残す
    if (!isRec(a)) { out.push(msg("promise.dropped", { id })); continue; }
    if (!isRec(b)) continue;
    //   Rewriting or removing any of text, ja and en that was there; adding one that was not there passes ／ 在った text・ja・en の書き換えと外し。無かった物を足すのは通す
    if (b.state !== "candidate" && TEXT_KEYS.some((k) => str(b[k]) && a[k] !== b[k])) out.push(msg("promise.text_changed", { id }));
    //   A ja added beside a text is the same promise only when it says the same; en is a translation, so its words are not compared
    //   (review F2 of 12-16). The text it is compared with is `text`, or `name` on a card without one (AMATE's cards; F4); a null ja counts as
    //   none (F5) ／ text の隣に足す ja は、text と同じ文のときだけ同じ約束。en は訳なので中身は比べない（12-16 の査読 F2）。比べる元の本文は
    //   text、無ければ name（AMATE の札。F4）。null の ja は無いと同じ（F5）
    else if (b.state !== "candidate" && baseText(b) !== undefined && !str(b.ja) && str(a.ja) && a.ja !== baseText(b)) out.push(msg("promise.text_changed", { id }));
    const bs = b.state as State, as = a.state as State;
    if (bs !== as && STATES.includes(bs) && !(MOVES[bs] ?? []).includes(as)) out.push(msg("promise.bad_move", { id, from: bs, to: String(as) }));
    if (KINDS.includes(b.kind as Kind) && KINDS.includes(a.kind as Kind) && KIND_WEIGHT[a.kind as Kind] < KIND_WEIGHT[b.kind as Kind]
        && !(isRec(a.kind_lowered) && str(a.kind_lowered.reason)))
      out.push(msg("promise.kind_lowered", { id, from: String(b.kind), to: String(a.kind) }));
  }
  return out;
}

/** Whether the change weakens any promise (the moves that need approval: to held or retired, or a lighter kind). Used by the gate (later step)
 *  変わり方が約束を弱めるか（承認が要る移り: 保留・引退へ、種類を軽く）。門が使う（後の段） */
export function weakened(before: Rec, after: Rec): string[] {
  const out: string[] = [];
  for (const id of Object.keys(before)) {
    if (id.startsWith("_")) continue;
    const b = before[id], a = after[id];
    if (!isRec(b)) continue;
    if (!isRec(a)) { out.push(id); continue; }
    const toWeak = (a.state === "held" || a.state === "retired") && a.state !== b.state;
    const lighter = KINDS.includes(b.kind as Kind) && KINDS.includes(a.kind as Kind) && KIND_WEIGHT[a.kind as Kind] < KIND_WEIGHT[b.kind as Kind];
    if (toWeak || lighter) out.push(id);
  }
  return out;
}
