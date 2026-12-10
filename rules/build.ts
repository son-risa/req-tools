// 決まりの Markdown（rules.md・nonfunctional.md など）から読む頁の HTML を作る。
// node rules/build.ts <in.md> --out <out.html>
// 読むのは # と ##・段落・番号の列・点の列（1 段の入れ子まで）・`code` だけ。
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

type Item = { text: string; sub?: { ordered: boolean; items: string[] } };
type Block =
  | { kind: "p"; text: string }
  | { kind: "list"; ordered: boolean; items: Item[] }
  | { kind: "h2"; text: string };

const STYLE = `:root { --bg:#f7f6f2; --panel:#fff; --ink:#1f2328; --muted:#5f6670; --line:#dcd9d0; --accent:#1f6f78; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { --bg:#16181b; --panel:#1e2125; --ink:#e6e6e3; --muted:#a2a8b0; --line:#33373d; --accent:#6cc3cc; } }
:root[data-theme="dark"] { --bg:#16181b; --panel:#1e2125; --ink:#e6e6e3; --muted:#a2a8b0; --line:#33373d; --accent:#6cc3cc; }
* { box-sizing: border-box; }
body { margin:0; background:var(--bg); color:var(--ink); font:15px/1.8 "Hiragino Sans","Noto Sans JP",system-ui,sans-serif; }
.wrap { max-width: 860px; margin: 0 auto; padding: 24px 16px 64px; overflow-wrap:anywhere; }
h1 { font-size: 22px; line-height:1.5; margin: 0 0 12px; }
h2 { font-size: 18px; margin: 40px 0 10px; padding-top: 8px; border-top: 2px solid var(--line); scroll-margin-top: 12px; }
nav { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 10px 16px; margin: 16px 0 8px; }
nav ol { margin: 0; padding-left: 1.4em; }
a { color: var(--accent); }
ol, ul { padding-left: 1.6em; }
li { margin: 4px 0; }
code { font-size: 13px; background: var(--panel); border:1px solid var(--line); border-radius:3px; padding:0 3px; }
p { margin: 8px 0; }`;

const escapeHtml = (s: string): string =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

// 奇数番目の欠片が `…` の中身になる。閉じない ` は字のまま残す。
function inline(s: string): string {
  const parts = s.split("`");
  if (parts.length % 2 === 0) return escapeHtml(s);
  return parts.map((p, i) => (i % 2 === 1 ? `<code>${escapeHtml(p)}</code>` : escapeHtml(p))).join("");
}

const ITEM = /^(\s*)(?:(\d+)\.|-)\s+(.*)$/;

export function parse(md: string): { title: string; blocks: Block[] } {
  let title = "";
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length > 0) blocks.push({ kind: "p", text: para.join("") });
    para = [];
  };
  for (const line of md.split(/\r?\n/)) {
    if (line.trim() === "") {
      flush();
      continue;
    }
    if (line.startsWith("# ")) {
      flush();
      if (title !== "") throw new Error(`# が 2 つある: ${line}`);
      title = line.slice(2).trim();
      continue;
    }
    if (line.startsWith("## ")) {
      flush();
      blocks.push({ kind: "h2", text: line.slice(3).trim() });
      continue;
    }
    const m = ITEM.exec(line);
    if (m !== null) {
      flush();
      const indent = m[1]!;
      const text = m[3]!;
      const ordered = m[2] !== undefined;
      const last = blocks.at(-1);
      if (indent.length > 0) {
        const parent = last?.kind === "list" ? last.items.at(-1) : undefined;
        if (parent === undefined) throw new Error(`入れ子の親が無い: ${line}`);
        parent.sub ??= { ordered, items: [] };
        parent.sub.items.push(text);
      } else if (last?.kind === "list" && last.ordered === ordered) {
        last.items.push({ text });
      } else {
        blocks.push({ kind: "list", ordered, items: [{ text }] });
      }
      continue;
    }
    // 列の項目の続きの行は項目に足す。
    const last = blocks.at(-1);
    if (para.length === 0 && /^\s+/.test(line) && last?.kind === "list") {
      const item = last.items.at(-1)!;
      const target = item.sub?.items;
      if (target !== undefined) target[target.length - 1] += line.trim();
      else item.text += line.trim();
      continue;
    }
    para.push(line.trim());
  }
  flush();
  if (title === "") throw new Error("# の見出しが無い");
  return { title, blocks };
}

function renderList(ordered: boolean, items: Item[]): string {
  const tag = ordered ? "ol" : "ul";
  const lis = items.map((it) => {
    const sub = it.sub === undefined ? "" : renderList(it.sub.ordered, it.sub.items.map((text) => ({ text })));
    return `<li>${inline(it.text)}${sub}</li>`;
  });
  return `<${tag}>\n${lis.join("\n")}\n</${tag}>`;
}

export function render(md: string): string {
  const { title, blocks } = parse(md);
  const head: string[] = [];
  const body: string[] = [];
  const toc: string[] = [];
  for (const b of blocks) {
    if (b.kind === "h2") {
      const id = `s${toc.length + 1}`;
      toc.push(`<li><a href="#${id}">${inline(b.text)}</a></li>`);
      body.push(`<h2 id="${id}">${inline(b.text)}</h2>`);
      continue;
    }
    const html = b.kind === "p" ? `<p>${inline(b.text)}</p>` : renderList(b.ordered, b.items);
    (toc.length === 0 ? head : body).push(html);
  }
  const nav = toc.length === 0 ? "" : `<nav><ol>${toc.join("")}</ol></nav>`;
  return `<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
${STYLE}
</style></head><body><div class="wrap">
<h1>${inline(title)}</h1>
${[...head, nav, ...body].filter((s) => s !== "").join("\n")}
</div></body></html>
`;
}

function main(): number {
  const { values, positionals } = parseArgs({ options: { out: { type: "string" } }, allowPositionals: true });
  if (positionals.length !== 1 || values.out === undefined) {
    process.stderr.write("使い方: node rules/build.ts <in.md> --out <out.html>\n");
    return 2;
  }
  writeFileSync(values.out, render(readFileSync(positionals[0]!, "utf8")));
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main());
}
