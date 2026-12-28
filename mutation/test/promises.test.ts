// The promise card (src/promises.ts): its fields per state, the approval its kind needs, and the rules for changing a ledger (G1, 2026-10-08)
// 約束カード（src/promises.ts）: 状態ごとの欄、種類が要る承認、台帳の変わり方の決まり（G1、2026-10-08）
import { test } from "node:test";
import assert from "node:assert/strict";
import { cardProblems, changeProblems, weakened } from "../src/promises.ts";
import { problems } from "../src/target.ts";

const origin = { repo: "ratchet", commit: "4f7e540", date: "2026-10-08", subject: "x" };
const card = (extra: Record<string, unknown> = {}) => ({ text: "秘密の file を読む命令は止める", state: "active", kind: "own", source: "failure", origin, ...extra });
const retired = (approval: unknown, extra: Record<string, unknown> = {}) =>
  card({ state: "retired", retirement: { date: "2026-10-08", reason: "目的が変わった", approval, successors: ["PRM-2"], ...extra } });
const ledger = (cards: Record<string, unknown>) => ({ _schema: 2, ...cards });

test("形: 現役のカードは文・状態・種類・出どころ・由来を持てば通る。欠ければ名指す", () => {
  assert.deepEqual(cardProblems(ledger({ "PRM-1": card() })), []);
  assert.equal(cardProblems(ledger({ "PRM-1": card({ text: "" }) })).length, 1, "文が空");
  assert.equal(cardProblems(ledger({ "PRM-1": card({ kind: "boss" }) })).length, 1, "知らない種類");
  assert.equal(cardProblems(ledger({ "PRM-1": card({ origin: { repo: "r", commit: "zz", date: "10/8" } }) })).length, 1, "由来の形");
  assert.equal(cardProblems(ledger({ "P1": card() })).length, 1, "id の形");
  assert.deepEqual(cardProblems({ "P1": { text: "古い形" } }), [], "_schema の無い古い台帳には当てない");
});

test("形（2026-12-07）: 文の原本がシステムの repo に在る札は、文の代わりに原本の番号（detail）を持てば通る", () => {
  assert.deepEqual(cardProblems(ledger({ "PRM-1": card({ text: undefined, detail: "RD-146" }) })), []);
  assert.equal(cardProblems(ledger({ "PRM-1": card({ text: undefined }) })).length, 1, "文も番号も無い");
  assert.equal(cardProblems(ledger({ "PRM-1": card({ text: undefined, detail: "146" }) })).length, 1, "番号の形でない");
  assert.equal(cardProblems(ledger({ "PRM-1": card({ text: "", detail: "" }) })).length, 1, "どちらも空");
});

test("形: 設計書の項目（spec）は D-<数> の重ならない並び。無くてもよい（S4）", () => {
  assert.deepEqual(cardProblems(ledger({ "PRM-1": card({ spec: ["D-03", "D-04"] }) })), []);
  assert.equal(cardProblems(ledger({ "PRM-1": card({ spec: [] }) })).length, 1, "空の並び");
  assert.equal(cardProblems(ledger({ "PRM-1": card({ spec: "D-03" }) })).length, 1, "並びでない");
  assert.equal(cardProblems(ledger({ "PRM-1": card({ spec: ["03"] }) })).length, 1, "番号の形");
  assert.equal(cardProblems(ledger({ "PRM-1": card({ spec: ["D-03", "D-03"] }) })).length, 1, "重なり");
});

test("形: 両立しない約束（conflicts）は、台帳のほかの約束と理由の並び。無くてもよい（G2-6）", () => {
  const two = (o: unknown) => ledger({ "PRM-1": card({ conflicts: o }), "PRM-2": card() });
  assert.deepEqual(cardProblems(two([{ with: "PRM-2", reason: "法の約束と戦略の約束がぶつかる" }])), []);
  assert.equal(cardProblems(two([])).length, 1, "空の並び");
  assert.equal(cardProblems(two([{ with: "PRM-9", reason: "x" }])).length, 1, "台帳に無い約束");
  assert.equal(cardProblems(two([{ with: "PRM-1", reason: "x" }])).length, 1, "自分");
  assert.equal(cardProblems(two([{ with: "PRM-2", reason: "" }])).length, 1, "理由が無い");
  const gone = ledger({ "PRM-1": card({ conflicts: [{ with: "PRM-2", reason: "x" }] }), "PRM-2": card({ state: "rejected", reason: "重複" }) });
  assert.equal(cardProblems(gone).length, 1, "相手が現役でも保留でもない");
});

test("形: 意図した重なり（overlaps）は、台帳のほかの約束と理由の並び。無くてもよい（G2-3）", () => {
  const two = (o: unknown) => ledger({ "PRM-1": card({ overlaps: o }), "PRM-2": card() });
  assert.deepEqual(cardProblems(two([{ with: "PRM-2", reason: "芯と口の 2 層" }])), []);
  assert.equal(cardProblems(two([])).length, 1, "空の並び");
  assert.equal(cardProblems(two([{ with: "PRM-9", reason: "x" }])).length, 1, "台帳に無い約束");
  assert.equal(cardProblems(two([{ with: "PRM-1", reason: "x" }])).length, 1, "自分");
  assert.equal(cardProblems(two([{ with: "PRM-2", reason: "" }])).length, 1, "理由が無い");
  assert.equal(cardProblems(two(["PRM-2"])).length, 1, "形が違う");
  const gone = ledger({ "PRM-1": card({ overlaps: [{ with: "PRM-2", reason: "x" }] }), "PRM-2": card({ state: "rejected", reason: "重複" }) });
  assert.equal(cardProblems(gone).length, 1, "相手が現役でも保留でもない（宣言が古い）");
});

test("引退: 種類に合う承認と、後継（か後継なしの理由）が要る", () => {
  const two = (p: unknown) => ledger({ "PRM-1": p, "PRM-2": card() });
  assert.deepEqual(cardProblems(two(retired({ kind: "own", by: "owner" }))), []);
  assert.equal(cardProblems(two(retired({ kind: "expert", by: "owner" }))).length, 1, "種類と違う承認");
  assert.deepEqual(cardProblems(two({ ...retired({ kind: "expert", by: "弁理士", reason: "改正で不要" }), kind: "expert" })), []);
  assert.equal(cardProblems(two({ ...retired({ kind: "expert", by: "弁理士" }), kind: "expert" })).length, 1, "専門家の承認に理由が無い");
  assert.equal(cardProblems(two({ ...retired({ kind: "dual", by: ["a", "a"] }), kind: "dual" })).length, 1, "二者の承認が同じ人");
  assert.deepEqual(cardProblems(two({ ...retired({ kind: "dual", by: ["a", "b"] }), kind: "dual" })), []);
  assert.equal(cardProblems(ledger({ "PRM-1": retired({ kind: "own", by: "owner" }) })).length, 1, "後継が台帳に無い");
  assert.equal(cardProblems(ledger({ "PRM-1": retired({ kind: "own", by: "owner" }, { successors: [] }) })).length, 1, "後継なしの理由が無い");
  assert.deepEqual(cardProblems(ledger({ "PRM-1": retired({ kind: "own", by: "owner" }, { successors: [], no_successor: "目的から外れた" }) })), []);
  assert.equal(cardProblems(ledger({ "PRM-1": card({ state: "retired" }) })).length, 1, "引退の記録が無い");
});

test("保留・不採用: 保留は理由と戻す条件、不採用は理由が要る。状態に合わない記録は名指す", () => {
  assert.deepEqual(cardProblems(ledger({ "PRM-1": card({ state: "held", held: { date: "2026-10-08", reason: "上位と両立しない", until: "上位が引退したら" } }) })), []);
  assert.equal(cardProblems(ledger({ "PRM-1": card({ state: "held" }) })).length, 1);
  assert.equal(cardProblems(ledger({ "PRM-1": card({ state: "rejected" }) })).length, 1);
  assert.deepEqual(cardProblems(ledger({ "PRM-1": card({ state: "rejected", reason: "重なり" }) })), []);
  assert.equal(cardProblems(ledger({ "PRM-1": card({ held: { date: "2026-10-08", reason: "x", until: "y" } }) })).length, 1, "現役なのに保留の記録");
});

test("変わり方: 消さない・使い回さない・現役の文を書き換えない・移れない状態へ移さない・種類を黙って軽くしない", () => {
  const b = ledger({ "PRM-1": card(), "PRM-2": card({ state: "candidate", text: "候補" }) });
  assert.deepEqual(changeProblems(b, b), []);
  assert.equal(changeProblems(b, ledger({ "PRM-2": card({ state: "candidate" }) })).length, 1, "消えた");
  assert.equal(changeProblems(b, ledger({ "PRM-1": card({ text: "別の文" }), "PRM-2": card({ state: "candidate", text: "候補" }) })).length, 1, "現役の文を書き換えた");
  assert.deepEqual(changeProblems(b, ledger({ "PRM-1": card(), "PRM-2": card({ state: "candidate", text: "候補の文を直す" }) })), [], "候補の文は直してよい");
  assert.equal(changeProblems(ledger({ "PRM-1": retired({ kind: "own", by: "m" }) }), ledger({ "PRM-1": card() })).length, 1, "引退から現役へは戻せない");
  assert.equal(changeProblems(b, ledger({ "PRM-1": card({ kind: "own" }), "PRM-2": card({ state: "candidate", text: "候補" }) })).length, 0);
  const e = ledger({ "PRM-1": card({ kind: "dual" }) });
  assert.equal(changeProblems(e, ledger({ "PRM-1": card({ kind: "own" }) })).length, 1, "種類を軽くした");
  assert.deepEqual(changeProblems(e, ledger({ "PRM-1": card({ kind: "own", kind_lowered: { reason: "社内の約束に変わった" } }) })), []);
});

test("本文の 3 欄（2026-12-16 の台帳の標準）: text・ja・en のどれかに文が在れば形は通る。在った欄の書き換えと外しは名指し、無かった欄を足すのは通す", () => {
  assert.deepEqual(cardProblems(ledger({ "PRM-1": card({ text: undefined, ja: "秘密の file を読む命令は止める" }) })), [], "ja だけ");
  assert.deepEqual(cardProblems(ledger({ "PRM-1": card({ text: undefined, en: "Stop commands that read a secret file" }) })), [], "en だけ");
  assert.equal(cardProblems(ledger({ "PRM-1": card({ text: undefined, ja: "", en: " " }) })).length, 1, "どれも空");
  const ja = "秘密の file を読む命令は止める", en = "Stop commands that read a secret file";
  const b = ledger({ "PRM-1": card({ text: undefined, ja }) });
  assert.deepEqual(changeProblems(b, ledger({ "PRM-1": card({ text: undefined, ja, en }) })), [], "en を足すだけ");
  const both = ledger({ "PRM-1": card({ text: undefined, ja, en }) });
  assert.equal(changeProblems(both, ledger({ "PRM-1": card({ text: undefined, ja, en: "Read them" }) })).length, 1, "en の書き換え");
  assert.equal(changeProblems(both, ledger({ "PRM-1": card({ text: undefined, ja }) })).length, 1, "en を外す");
  assert.equal(changeProblems(both, ledger({ "PRM-1": card({ text: undefined, ja: "読む命令は見る", en }) })).length, 1, "ja の書き換え");
  assert.equal(changeProblems(both, ledger({ "PRM-1": card({ text: undefined, en }) })).length, 1, "ja を外す");
  assert.equal(changeProblems(ledger({ "PRM-1": card() }), ledger({ "PRM-1": card({ text: undefined, ja }) })).length, 1, "text を ja へ移す");
  const t = ledger({ "PRM-1": card() });
  assert.equal(changeProblems(t, ledger({ "PRM-1": card({ ja: "読む命令は見る" }) })).length, 1, "text だけの札に別の中身の ja を足す（査読 F2）");
  assert.deepEqual(changeProblems(t, ledger({ "PRM-1": card({ ja: card().text }) })), [], "text と同じ ja を足すのは通す");
  assert.deepEqual(changeProblems(t, ledger({ "PRM-1": card({ en: "Read them" }) })), [], "en は訳なので中身は比べない");
  assert.equal(changeProblems(ledger({ "PRM-1": card({ ja: "" }) }), ledger({ "PRM-1": card({ ja: "読む命令は見る" }) })).length, 1, "空の ja は無いと同じ（査読 F3）");
  assert.deepEqual(cardProblems(ledger({ "PRM-1": card({ ja: "" }) })), [], "空の ja と text の札は形が通る");
  const nm = ledger({ "PRM-1": card({ text: undefined, name: "利用者は自分の記録だけを読める" }) });
  assert.equal(changeProblems(nm, ledger({ "PRM-1": card({ text: undefined, name: "利用者は自分の記録だけを読める", ja: "だれの記録も読める" }) })).length, 1,
    "name だけの札に別の中身の ja を足す（査読 F4）");
  assert.deepEqual(changeProblems(nm, ledger({ "PRM-1": card({ text: undefined, name: "利用者は自分の記録だけを読める", ja: "利用者は自分の記録だけを読める" }) })), [],
    "name と同じ ja は通す");
  assert.equal(changeProblems(ledger({ "PRM-1": card({ ja: null }) }), ledger({ "PRM-1": card({ ja: "読む命令は見る" }) })).length, 1, "null の ja は無いと同じ（査読 F5）");
  assert.deepEqual(changeProblems(ledger({ "PRM-1": card({ text: undefined, detail: "RD-1" }) }), ledger({ "PRM-1": card({ text: undefined, detail: "RD-1", ja: "読む命令は見る" }) })), [],
    "元の本文の無い札（detail だけ）に ja を足すのは通す");
  const cand = ledger({ "PRM-1": card({ state: "candidate", text: undefined, ja }) });
  assert.deepEqual(changeProblems(cand, ledger({ "PRM-1": card({ state: "candidate", text: undefined, ja: "直した" }) })), [], "候補の ja は直してよい");
});

test("弱める変わり方を挙げる（門が許しの語を求める相手）: 保留・引退へ、種類を軽く、消す。足すのは挙げない", () => {
  const b = ledger({ "PRM-1": card(), "PRM-2": card({ kind: "dual" }), "PRM-3": card() });
  const a = ledger({ "PRM-1": card({ state: "held" }), "PRM-2": card({ kind: "own" }), "PRM-4": card() });
  assert.deepEqual(weakened(b, a).sort(), ["PRM-1", "PRM-2", "PRM-3"]);
});

test("宣言の台帳: _schema 2 の約束はカードの決まりで見る（宣言の食い違いに出る）", () => {
  const decl = { target: { name: "t" }, runners: {}, tests: {}, mutations: [], promises: ledger({ "PRM-1": card({ state: "ok" }) }) };
  assert.ok(problems(decl as never).some((p) => p.includes("PRM-1")));
});

test("変わり方: _schema を消しても決まりは外れない（2 から下げること自体を名指し、前の版が 2 なら当て続ける）", () => {
  const b = ledger({ "PRM-1": card() });
  const { _schema: _s, ...noSchema } = ledger({});
  assert.ok(changeProblems(b, { ...noSchema }).length >= 2, "下げたこと＋約束が消えたこと");
  assert.ok(changeProblems(b, { "PRM-1": card({ text: "別の文" }) }).some((p) => p.includes("PRM-1")), "下げた版でも、現役の文の書き換えを名指す");
  assert.deepEqual(changeProblems({}, ledger({ "PRM-1": card() })), [], "前の版が無い（空）なら、足すだけ");
});

