import fs from "node:fs";
import path from "node:path";

/**
 * docs/src の4文書から docs/architecture.html を作る。
 * 図だけでなく本文・表・読みどころも埋め込み、1ファイルで完結させる。
 * 正本は各markdownで、このページはまとめて大きく見るための生成物である。
 */
interface Chapter {
  id: string;
  number: string;
  title: string;
  source: string;
  /** mermaidブロックごとの補足。図の直後に出す。markdown側には書かない編集上の注記 */
  captions: string[];
  /** 縦長の図（シーケンス図）は横幅を抑える */
  tall?: boolean;
}

const CHAPTERS: Chapter[] = [
  {
    id: "components",
    number: "図 1",
    title: "コンポーネント図",
    source: "docs/src/components.md",
    captions: [
      "依存はデータ定義→カタログ→シミュレーション→UI→メインの一方向に流れる。シミュレーションからUI・メインへの import は0本。",
      "箱はタブ11個とファイル16個。タブからパネルへの線は「このタブで出る画面」、パネルから下への線は import である。",
      "命令の入口が領域別の群へ振り分ける。状態の型はほぼ全群から参照されるため太い線だけを描いている。",
    ],
  },
  {
    id: "classes",
    number: "図 2",
    title: "クラス図：モジュールが公開するもの",
    source: "docs/src/module-api.md",
    captions: [
      "接続点の種類は継目または分岐器。接続口を内包し、分岐器の独立した一覧は持たない。",
      "すべての状態変更は executeCommand を通る。UI操作もAI操作も同じ命令を使う。",
      "validateMapState が各領域の validate* を呼ぶ。保存できない状態は作れないという形で不変条件を集約している。",
      "serviceInspection と selectors は状態を変えない。UIが「この操作は今できるか」を出すために使う。",
    ],
  },
  {
    id: "er",
    number: "図 3",
    title: "ER図：保存される実体",
    source: "docs/src/data-model.md",
    captions: [
      "接続点と停車場は地図上の実体。停車区間だけを保存し、止められる範囲は算出する。",
      "全体像から計画・当日の実行・車両の構成を読む。下の6図で各領域の属性と参照を確認する。",
      "運行の停車予定→停車区間→停止位置ルールを同じ図に示す。方向・運行系統・両数・実長を条件にし、一致がなければ編成中央を区間中央へ合わせる。",
      "路線―系統は多対多、系統―運行は1対多。系統には路線1本以上が必要。下書きとして空の系統と未所属運行を許す。",
      "1運用へ同じ単独編成または運転編成を自動充当する。formationIdは両者のいずれか一方を参照する。",
      "ダイヤ上の運行、日付ごとの実施、地図上を動く列車を区別する。運行の実施から使用編成と走行中列車へつながる。",
      "運転編成は核と物理的な連結順を分ける。固定4＋6は一体で配置・充当し、構成編成へ別の運行を持たせない。",
      "実際に連結された車両列は管理編成と独立する。留置・走行・操車から個体列を読み、操車指示は通常運行と分ける。",
    ],
  },
  {
    id: "flows",
    number: "図 4",
    title: "シーケンス図：主要な流れ",
    source: "docs/src/flows.md",
    captions: [
      "executeCommand は最初に structuredClone で複製し、成功時だけ差し替える。途中で例外が出ても元の状態が壊れない。",
      "1刻みの上限は60秒。予約済み運行の出発時刻を跨がないため、1800倍速でも出発判定を飛ばさない。",
      "保存の前にも読込の後にも validateMapState が走る。壊れた状態はファイルにならず、壊れたファイルは状態にならない。",
      "左パネルの切替条件は appMode だけではない。施設タブは選択状態で3画面に分かれる。",
    ],
    tall: true,
  },
];

const esc = (s: string): string => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]!));

/** markdownの相対リンクを docs/architecture.html から見た相対パスへ直す。 */
function rewriteLink(href: string, chapterId: string): string {
  if (href.startsWith("#")) return `#${chapterId}-${href.slice(1)}`;
  if (/^[a-z]+:/.test(href)) return href;
  const [target, hash] = href.split("#");
  const chapterOf: Record<string, string> = {
    "components.md": "components",
    "module-api.md": "classes",
    "data-model.md": "er",
    "flows.md": "flows",
  };
  const sameePage = chapterOf[target];
  if (sameePage) return hash ? `#${sameePage}-${hash}` : `#${sameePage}`;
  // markdownは docs/src/ にあり、ページは docs/ にある。
  const resolved = path.posix.normalize(path.posix.join("src", target));
  return hash ? `${resolved}#${hash}` : resolved;
}

function inline(text: string, chapterId: string): string {
  // コード片を先に抜いて、中の記号を装飾として解釈させない。
  // 目印はNUL文字。markdownには現れないため、本文と衝突しない。
  const mark = String.fromCharCode(0);
  const codes: string[] = [];
  let s = text.replace(/`([^`]+)`/g, (_m, code: string) => {
    codes.push(`<code>${esc(code)}</code>`);
    return `${mark}${codes.length - 1}${mark}`;
  });
  s = esc(s);
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label: string, href: string) =>
    `<a href="${rewriteLink(href, chapterId)}">${label}</a>`);
  return s.replace(new RegExp(`${mark}(\\d+)${mark}`, "g"), (_m, index: string) => codes[Number(index)]);
}

/** 見出しのidは章ごとに前置し、同名の見出しには連番を足す。 */
function headingId(chapterId: string, text: string, used: Set<string>): string {
  const base = `${chapterId}-${text.replace(/`/g, "").replace(/\s+/g, "-")}`;
  let id = base;
  for (let n = 2; used.has(id); n += 1) id = `${base}-${n}`;
  used.add(id);
  return id;
}

function renderTable(rows: string[], chapterId: string): string {
  const cells = (row: string): string[] => row.replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
  const header = cells(rows[0]);
  const aligns = cells(rows[1]).map((spec) => (spec.endsWith(":") ? "num" : ""));
  const body = rows.slice(2).map((row) => {
    const values = cells(row);
    const tds = header.map((_h, index) => {
      const value = values[index] ?? "";
      const cls = aligns[index] ? ` class="${aligns[index]}"` : "";
      return index === 0
        ? `<th scope="row">${inline(value, chapterId)}</th>`
        : `<td${cls}>${inline(value, chapterId)}</td>`;
    });
    return `          <tr>${tds.join("")}</tr>`;
  });
  return [
    `      <div class="scroll-x">`,
    `        <table class="md">`,
    `          <thead><tr>${header.map((h) => `<th scope="col">${inline(h, chapterId)}</th>`).join("")}</tr></thead>`,
    `          <tbody>`,
    ...body,
    `          </tbody>`,
    `        </table>`,
    `      </div>`,
  ].join("\n");
}

/** markdown本文をHTMLへ。mermaidブロックは図版として差し込む。 */
function renderBody(markdown: string, chapter: Chapter): { html: string; figures: number } {
  const lines = markdown.split(/\r?\n/);
  const out: string[] = [];
  const usedIds = new Set<string>();
  let paragraph: string[] = [];
  let listItems: string[] = [];
  let listTag: "ul" | "ol" | null = null;
  let figures = 0;
  let index = 0;

  const flushParagraph = (): void => {
    if (paragraph.length === 0) return;
    out.push(`      <p>${inline(paragraph.join(""), chapter.id)}</p>`);
    paragraph = [];
  };
  const flushList = (): void => {
    if (listTag === null) return;
    out.push(`      <${listTag} class="md-list">`);
    out.push(...listItems);
    out.push(`      </${listTag}>`);
    listItems = [];
    listTag = null;
  };
  const flushAll = (): void => { flushParagraph(); flushList(); };

  // 先頭のフロントマターと見出し（章題はCHAPTERS側で出す）を落とす。
  if (lines[0]?.trim() === "---") {
    index = lines.findIndex((line, i) => i > 0 && line.trim() === "---") + 1;
  }

  for (; index < lines.length; index += 1) {
    const line = lines[index];
    const trimmed = line.trim();

    if (trimmed === "```mermaid") {
      flushAll();
      const block: string[] = [];
      for (index += 1; index < lines.length && lines[index].trim() !== "```"; index += 1) block.push(lines[index]);
      const caption = chapter.captions[figures];
      figures += 1;
      out.push(`      <figure>`);
      out.push(`        <div class="plate${chapter.tall ? " plate--tall" : ""}"><pre class="mermaid">`);
      out.push(esc(block.join("\n")));
      out.push(`</pre></div>`);
      if (caption) out.push(`        <figcaption>${inline(caption, chapter.id)}</figcaption>`);
      out.push(`      </figure>`);
      continue;
    }

    if (trimmed.startsWith("```")) {
      flushAll();
      const block: string[] = [];
      for (index += 1; index < lines.length && !lines[index].trim().startsWith("```"); index += 1) block.push(lines[index]);
      out.push(`      <pre class="code"><code>${esc(block.join("\n"))}</code></pre>`);
      continue;
    }

    const heading = /^(#{1,4})\s+(.*)$/.exec(trimmed);
    if (heading) {
      flushAll();
      const depth = heading[1].length;
      if (depth === 1) continue; // 文書題は章見出しで出している
      const text = heading[2];
      const tag = depth === 2 ? "h4" : depth === 3 ? "h5" : "h6";
      out.push(`      <${tag} id="${headingId(chapter.id, text, usedIds)}">${inline(text, chapter.id)}</${tag}>`);
      continue;
    }

    if (trimmed.startsWith("|") && lines[index + 1]?.trim().startsWith("|-")) {
      flushAll();
      const rows: string[] = [];
      for (; index < lines.length && lines[index].trim().startsWith("|"); index += 1) rows.push(lines[index].trim());
      index -= 1;
      out.push(renderTable(rows, chapter.id));
      continue;
    }

    const bullet = /^[-*]\s+(.*)$/.exec(trimmed);
    const numbered = /^\d+\.\s+(.*)$/.exec(trimmed);
    const nested = /^\s{2,}[-*]\s+(.*)$/.exec(line);

    if (nested && listTag !== null && listItems.length > 0) {
      const last = listItems.length - 1;
      const item = listItems[last];
      const inner = `<ul class="md-list md-list--nested"><li>${inline(nested[1], chapter.id)}</li></ul>`;
      listItems[last] = item.endsWith("</li>")
        ? item.replace(/<\/li>$/, `${inner}</li>`)
        : `${item}${inner}`;
      continue;
    }

    if (bullet || numbered) {
      flushParagraph();
      const tag = bullet ? "ul" : "ol";
      if (listTag !== null && listTag !== tag) flushList();
      listTag = tag;
      listItems.push(`        <li>${inline((bullet ?? numbered)![1], chapter.id)}</li>`);
      continue;
    }

    if (trimmed === "") {
      flushAll();
      continue;
    }

    flushList();
    paragraph.push(trimmed);
  }

  flushAll();
  return { html: out.join("\n"), figures };
}

const sections = CHAPTERS.map((chapter) => {
  const markdown = fs.readFileSync(chapter.source, "utf8");
  const { html, figures } = renderBody(markdown, chapter);
  if (figures !== chapter.captions.length) {
    throw new Error(`${chapter.source} のmermaidブロックが${figures}個（注記は${chapter.captions.length}個）`);
  }
  return `    <section id="${chapter.id}">
      <h2>${esc(chapter.number)}</h2>
      <h3>${esc(chapter.title)}</h3>
${html}
      <p class="source">この節の正本は <a href="src/${chapter.source.replace("docs/src/", "")}"><code>${esc(chapter.source)}</code></a>。</p>
    </section>`;
}).join("\n\n");

const nav = CHAPTERS.map((c) => `    <a href="#${c.id}">${esc(c.number.replace("図 ", ""))} ${esc(c.title.split("：")[0])}</a>`).join("\n");

const html = `<!doctype html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Rails on Rail 構造図</title>
<!-- このファイルは npm run generate:architecture-page で docs/src の4文書から生成する。直接編集しない。 -->
<style>
  /* 配色はゲーム本体の src/style.css と PLACE_COLORS に合わせる。 */
  :root {
    --ground: #e7eaec; --panel: #f2f4f4; --paper: #fbfbfa;
    --ink: #17191a; --ink-soft: #4c565c; --ink-faint: #6e787d;
    --rail: #596a79; --accent: #3f6a8a; --data: #244f70;
    --line: #b7c0c5; --line-soft: #d2d9dc;
    --sans: "Yu Gothic UI", "Hiragino Kaku Gothic ProN", Meiryo, Tahoma, system-ui, sans-serif;
    --mono: Consolas, "Courier New", "BIZ UDGothic", monospace;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --ground: #13171a; --panel: #1b2126; --paper: #f7f7f6;
      --ink: #e2e7e9; --ink-soft: #a7b2b8; --ink-faint: #828d93;
      --rail: #93a7b5; --accent: #85b0cd; --data: #9fc6e0;
      --line: #334049; --line-soft: #283137;
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; background: var(--ground); color: var(--ink);
    font-family: var(--sans); font-size: 15px; line-height: 1.8;
  }
  .sheet {
    padding: 30px 20px 56px;
    display: grid; grid-template-columns: 210px minmax(0, 1fr); gap: 36px; align-items: start;
  }
  @media (max-width: 900px) { .sheet { grid-template-columns: minmax(0, 1fr); gap: 24px; } }
  .masthead { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: flex-end; gap: 10px 22px; }
  .masthead h1 { margin: 0; font-size: clamp(26px, 4vw, 38px); font-weight: 700; letter-spacing: -0.015em; }
  .version { font-family: var(--mono); font-size: 12px; font-weight: 600; padding: 3px 9px; color: var(--paper); background: var(--rail); white-space: nowrap; margin-bottom: 7px; }
  .lede { grid-column: 1 / -1; max-width: 76ch; margin: -12px 0 0; color: var(--ink-soft); }
  code { font-family: var(--mono); font-size: .88em; color: var(--data); }
  a { color: var(--accent); }
  nav { position: sticky; top: 20px; display: grid; gap: 2px; }
  @media (max-width: 900px) { nav { position: static; grid-auto-flow: column; grid-auto-columns: max-content; overflow-x: auto; } }
  nav a { padding: 6px 10px; color: var(--ink-soft); text-decoration: none; font-size: 13px; border-left: 3px solid var(--line-soft); white-space: nowrap; }
  @media (max-width: 900px) { nav a { border-left: 0; border-bottom: 3px solid var(--line-soft); } }
  nav a:hover { color: var(--ink); border-color: var(--accent); background: var(--panel); }
  nav .nav-title { font-size: 10px; letter-spacing: .16em; color: var(--ink-faint); padding: 0 10px 6px 13px; }
  @media (max-width: 900px) { nav .nav-title { display: none; } }
  main { display: grid; min-width: 0; }
  section { padding-block: 46px 2px; border-top: 1px solid var(--line-soft); }
  section:first-of-type { padding-top: 0; border-top: 0; }
  section > h2 { margin: 0 0 6px; font-family: var(--mono); font-size: 12px; font-weight: 600; letter-spacing: .1em; color: var(--accent); }
  section > h3 { margin: 0 0 12px; font-size: 27px; font-weight: 700; letter-spacing: -0.022em; line-height: 1.3; }
  section p { margin: 0 0 18px; max-width: 76ch; color: var(--ink-soft); }
  section p strong, .md-list strong, table.md strong { color: var(--ink); font-weight: 700; }
  h4 { margin: 40px 0 12px; font-size: 19px; font-weight: 700; letter-spacing: -0.01em; scroll-margin-top: 16px; }
  h5 { margin: 30px 0 10px; font-size: 15px; font-weight: 700; scroll-margin-top: 16px; }
  h6 { margin: 24px 0 8px; font-size: 14px; font-weight: 700; color: var(--ink-soft); scroll-margin-top: 16px; }
  .md-list { margin: 0 0 20px; padding-left: 22px; display: grid; gap: 8px; max-width: 86ch; color: var(--ink-soft); }
  .md-list--nested { margin: 8px 0 0; gap: 6px; }
  figure { margin: 0 0 14px; }
  /* 図面は白紙に描く。どちらのテーマでもmermaidの既定色が読める。 */
  .plate { background: var(--paper); border: 1px solid var(--line-soft); border-radius: 3px; overflow-x: auto; padding: 26px 24px; display: flex; justify-content: center; }
  /* mermaidの既定パレットは紫寄りで、このページの鋼色とぶつかる。彩度だけ落として馴染ませる。
     書体は変えない。mermaidは自分の書体で文字幅を測って箱の寸法を決めるため、
     あとからCSSで差し替えると文字が箱に収まらず途中で切れる。 */
  /* pre はフレックス項目なので、幅を与えないと内容の実寸（図の素の大きさ）で止まる。
     その中のSVGの max-width: 100% は伸びる先を持たず、図が小さいまま残る。 */
  .plate pre.mermaid { margin: 0 auto; filter: saturate(.66); width: 100%; max-width: 1600px; }
  .plate--tall pre.mermaid { max-width: 1000px; }
  /* 広げるのに外すのは max-width だけ。width や height を上書きすると縦横比が崩れる。 */
  .plate pre.mermaid svg { max-width: min(100%, 1600px) !important; display: block; margin-inline: auto; }
  .plate--tall pre.mermaid svg { max-width: min(100%, 1000px) !important; }
  figcaption { margin-top: 9px; font-size: 12.5px; color: var(--ink-faint); max-width: 76ch; }
  pre.code { margin: 0 0 20px; padding: 14px 16px; background: var(--panel); border: 1px solid var(--line-soft); border-radius: 3px; overflow-x: auto; font-size: 12.5px; line-height: 1.7; }
  pre.code code { color: var(--ink-soft); }
  .scroll-x { overflow-x: auto; margin: 0 0 22px; }
  table.md { width: 100%; border-collapse: collapse; font-size: 13.5px; }
  table.md th, table.md td { text-align: left; padding: 7px 14px 7px 0; border-bottom: 1px solid var(--line-soft); vertical-align: top; }
  table.md thead th { font-size: 11px; letter-spacing: .04em; font-weight: 600; color: var(--ink-faint); border-bottom: 1px solid var(--line); white-space: nowrap; }
  table.md tbody th { font-weight: 600; }
  table.md tbody td { color: var(--ink-soft); }
  table.md td.num { font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; }
  table.md tbody tr:last-child th, table.md tbody tr:last-child td { border-bottom: 0; }
  .source { margin-top: 26px; padding-top: 12px; border-top: 1px solid var(--line-soft); font-size: 13px; color: var(--ink-faint); }
  footer { grid-column: 1 / -1; margin-top: 10px; padding-top: 18px; border-top: 1px solid var(--line-soft); font-size: 12.5px; color: var(--ink-faint); max-width: 80ch; }
  @media (prefers-reduced-motion: reduce) { * { transition: none !important; animation: none !important; } }
</style>
</head>
<body>
<div class="sheet">
  <header class="masthead">
    <h1>Rails on Rail 構造図</h1>
    <span class="version">保存形式 v18</span>
  </header>
  <p class="lede">
    AIへ実装を指示する前に、触る範囲と波及先を決めるための4種・図版13枚。本文・表・読みどころも含めて1ファイルに収めている。
    依存の本数・行数・件数はリポジトリから機械的に数えた実測値である。
  </p>

  <nav aria-label="図の索引">
    <p class="nav-title">4枚の図</p>
${nav}
  </nav>

  <main>
${sections}
  </main>

  <footer>
    このファイルは <code>npm run generate:architecture-page</code> で <code>docs/src/components.md</code>・<code>module-api.md</code>・<code>data-model.md</code>・<code>flows.md</code>
    から生成する。直接編集しても次の生成で消える。直すときは各markdownを直す。
    描画にはmermaidをCDNから読み込むため、開くときは通信が必要である。
  </footer>
</div>
<script type="module">
  import mermaid from "https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs";
  // 図は常に白紙の上に描くため、テーマは既定のまま固定する。
  mermaid.initialize({ startOnLoad: true, theme: "default", securityLevel: "strict", fontFamily: "inherit" });
</script>
</body>
</html>
`;

fs.writeFileSync("docs/architecture.html", html);
const figures = CHAPTERS.reduce((n, c) => n + c.captions.length, 0);
console.log(JSON.stringify({ output: "docs/architecture.html", chapters: CHAPTERS.length, figures, lines: html.split("\n").length }, null, 2));
