// The key of a target: the text it is taken from, what is left out of it, and what counts as a new target
// The key joins a target to its earlier results. If it is off by even one character, the same target is read as another one
// 的の鍵: 何の文から作るか、何を入れないか、何を新しい的と数えるか
// 鍵は、的を前の結果とつなぐ。1 字でもずれると、同じ的を別の的と読む
import { test } from "node:test";
import assert from "node:assert/strict";
import { equivalentBroke, mutKey, mkey, newInLedger, pyJsonDumps, type Mutation } from "../src/ledger.ts";

// Samples whose escaping and ordering tend to diverge (newline, tab, quotes, backslash, control characters, supplementary-plane characters, full-width, field order, arrays, booleans)
// 逃がし方・並べ方が分かれやすい見本（改行・タブ・引用符・逆斜線・制御文字・補助面の字・全角・欄の順・配列・真偽）
const SAMPLES: Mutation[] = [
  { file: "a.py", find: "x = \"y\"\n\tz\\w", replace: "", expect_red: "狙い", why: "★ 𠮷と全角Ａ", by: "skill" },
  { file: "b.py", find: "\u0001\u001f\b\f\r", replace: "  ", expect_red: "x", zeta: true, alpha: [1, "二", null] },
  { file: "c.py", find: "f", replace: "r", expect_red: "e", Ｚ: "全角の鍵", a: "半角の鍵", "𠮷": "補助面の鍵" },
];

// The values below come from Python's json.dumps(sort_keys=True, ensure_ascii=False) and the first 16 hex characters of its sha256: the form the
// ledgers already in use took their keys from. They are fixed here, so a change to the formula turns this red instead of moving both sides together
// 下の値は Python の json.dumps(sort_keys=True, ensure_ascii=False) と、その sha256 の 16 進の頭 16 字。いま使われている台帳の鍵は、この形から作った。
// 固定してあるので、式を変えると両方が一緒に動かず、ここが赤になる
const EXPECTED: { dump: string; key: string }[] = [
  { dump: "{\"by\": \"skill\", \"expect_red\": \"狙い\", \"file\": \"a.py\", \"find\": \"x = \\\"y\\\"\\n\\tz\\\\w\", \"replace\": \"\", \"why\": \"★ 𠮷と全角Ａ\"}", key: "97042c8f27e8d9db" },
  { dump: "{\"alpha\": [1, \"二\", null], \"expect_red\": \"x\", \"file\": \"b.py\", \"find\": \"\\u0001\\u001f\\b\\f\\r\", \"replace\": \"\u2028\u2029\", \"zeta\": true}", key: "9491106e61736059" },
  { dump: "{\"a\": \"半角の鍵\", \"expect_red\": \"e\", \"file\": \"c.py\", \"find\": \"f\", \"replace\": \"r\", \"Ｚ\": \"全角の鍵\", \"𠮷\": \"補助面の鍵\"}", key: "52e00ff0a63bdd89" },
];

test("逃がし方・並べ方が分かれやすい見本で、比べの文字列と鍵が決まった値と一致する", () => {
  assert.deepEqual(SAMPLES.map(mkey), EXPECTED.map((e) => e.dump));
  assert.deepEqual(SAMPLES.map(mutKey), EXPECTED.map((e) => e.key));
});

test("約束 key-2: 鍵は項目の中身から作る（1 字変われば別の鍵・欄の順では変わらない）", () => {
  const m: Mutation = { file: "a.py", find: "f", replace: "r", expect_red: "e" };
  assert.notEqual(mutKey(m), mutKey({ ...m, why: "x" }));
  assert.notEqual(mutKey(m), mutKey({ ...m, find: "f " }));
  assert.equal(mutKey(m), mutKey({ expect_red: "e", replace: "r", find: "f", file: "a.py" }));
});

test("鍵に入れない欄: 約束へのつなぎ（promise）と広く変える理由（wide）は説明なので、足しても鍵は変わらない", () => {
  const m: Mutation = { file: "a.py", find: "f", replace: "r", expect_red: "e" };
  assert.equal(mutKey(m), mutKey({ ...m, promise: "PRM-1" } as Mutation));
  assert.equal(mutKey(m), mutKey({ ...m, wide: "分岐 1 つを消す" } as Mutation));
  //   equivalent（G3-3）: 数え方を変える欄で、理由を直しても記録が続くように外す（2026-10-11、ratchetreview の査読）
  assert.equal(mutKey(m), mutKey({ ...m, equivalent: "0 はどちらに足しても同じ" } as Mutation));
});

test("意味の同じ的の赤（G3-3）: 宣言した的が red か not_exact なら宣言の誤り。宣言の無い的・赤でない結果は誤りでない", () => {
  const e = { equivalent: "同じ" };
  assert.deepEqual(["red", "not_exact", "not_red", "died", undefined].map((r) => equivalentBroke(e, r)), [true, true, false, false, false]);
  assert.equal(equivalentBroke({}, "red"), false, "宣言の無い的の赤はふつうの赤");
});

test("前の版との差: 同じ形の的は古い、変わった的は新しい、前の版が読めなければ全部新しい", () => {
  const a: Mutation = { file: "a.py", find: "f", replace: "r", expect_red: "e" };
  const b: Mutation = { ...a, find: "g" };
  assert.deepEqual([...newInLedger([a, b], [a])], [mkey(b)]);
  assert.equal(newInLedger([a, b], null).size, 2);
  assert.throws(() => pyJsonDumps(1.5));
});

//   G1 step 2 (2026-10-08): a target's promise field (which promise it guards) is not part of its key, in both formulas
//   G1 段2（2026-10-08）: 的の promise 欄（どの約束を守るか）は、どちらの式でも鍵に入れない
test("鍵: 的の promise 欄は鍵に入れない（約束へのつなぎを足しても直しても、同じ的のまま）", () => {
  const base = SAMPLES[0];
  const linked = { ...base, promise: "PRM-1" } as Mutation;
  assert.equal(mutKey(linked), mutKey(base));
  assert.equal(mkey(linked), mkey(base));
  assert.notEqual(mutKey({ ...base, why: base.why + "x" } as Mutation), mutKey(base), "ほかの欄は今までどおり鍵に入る");
});

