// The message table and the language switch (2026-10-05). Tests check keys, not wording; this test checks the table itself.
// 文の表と言語の切り替え（2026-10-05）。ほかの試験は言い回しでなく鍵で確かめ、この試験は表そのものを確かめる
import { test } from "node:test";
import assert from "node:assert/strict";
import { lang, msg, MESSAGES } from "../src/messages.ts";

test("言語: MAYNAE_LANG → LC_ALL・LC_MESSAGES・LANG → 英語の順（門と同じ）", () => {
  assert.equal(lang({}), "en");
  assert.equal(lang({ LANG: "ja_JP.UTF-8" }), "ja");
  assert.equal(lang({ LANG: "ja_JP.UTF-8", LC_ALL: "C" }), "en");
  assert.equal(lang({ LANG: "en_US.UTF-8", MAYNAE_LANG: "ja" }), "ja");
  assert.equal(lang({ LANG: "ja_JP.UTF-8", MAYNAE_LANG: "en" }), "en");
  assert.equal(lang({ MAYNAE_LANG: "  " , LC_MESSAGES: "ja" }), "ja");
});

test("表: すべての鍵に英語と日本語の文があり、差し込みの名前が両方で同じ", () => {
  const names = (s: string) => [...s.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort();
  const bad: string[] = [];
  for (const [k, v] of Object.entries(MESSAGES)) {
    if (!v.en.trim() || !v.ja.trim()) bad.push(`${k}: 空`);
    if (names(v.en).join() !== names(v.ja).join()) bad.push(`${k}: ${names(v.en)} ≠ ${names(v.ja)}`);
  }
  assert.deepEqual(bad, []);
  assert.ok(Object.keys(MESSAGES).length >= 20, `表が読めていない（${Object.keys(MESSAGES).length}）`);
});

test("引く: 選んだ言語の文に値を入れる（同じ名前が 2 度あっても全部入れる）", () => {
  assert.equal(msg("run.record_written", { path: "/x" }, "en"), "Run record: /x");
  assert.equal(msg("run.record_written", { path: "/x" }, "ja"), "走行の記録: /x");
  assert.equal(msg("requires.unknown_name", { name: "n" }, "en"), "no way to check the requires name n");
});
