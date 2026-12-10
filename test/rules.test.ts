import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { render } from "../rules/build.ts";

test("the rules page has the title, the lead before the contents, one contents link per section, nested lists and escaped code", () => {
  const md = [
    "# 決まり <版>",
    "",
    "頭の段落。",
    "",
    "## 共通",
    "",
    "1. 一つ目は `<単位>` を使う。",
    "   - 入れ子 A",
    "   - 入れ子 B",
    "2. 二つ目",
    "",
    "## 外",
    "",
    "- 点 & 点",
  ].join("\n");
  const html = render(md);
  assert.match(html, /<title>決まり &lt;版&gt;<\/title>/);
  assert.match(html, /<h1>決まり &lt;版&gt;<\/h1>\n<p>頭の段落。<\/p>\n<nav><ol><li><a href="#s1">共通<\/a><\/li><li><a href="#s2">外<\/a><\/li><\/ol><\/nav>\n<h2 id="s1">共通<\/h2>/);
  assert.match(
    html,
    /<ol>\n<li>一つ目は <code>&lt;単位&gt;<\/code> を使う。<ul>\n<li>入れ子 A<\/li>\n<li>入れ子 B<\/li>\n<\/ul><\/li>\n<li>二つ目<\/li>\n<\/ol>/,
  );
  assert.match(html, /<h2 id="s2">外<\/h2>\n<ul>\n<li>点 &amp; 点<\/li>\n<\/ul>/);
  assert.doesNotMatch(html, /class="d|--d-bg/);

  for (const name of ["rules/rules.md", "rules/nonfunctional.md"]) {
    const src = readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
    const out = render(src);
    const sections = src.split("\n").filter((l) => l.startsWith("## ")).length;
    assert.equal(out.match(/<h2 id="s\d+">/g)?.length, sections, name);
    assert.equal(out.match(/<a href="#s\d+">/g)?.length, sections, name);
    // 本文に Markdown の記号が字のまま残っていない。
    const text = out.replace(/<style>[\s\S]*?<\/style>/, "");
    assert.doesNotMatch(text, />\s*(?:#|-|\d+\.)\s|`/, name);
  }
});
