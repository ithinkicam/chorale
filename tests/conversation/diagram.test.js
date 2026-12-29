import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { renderMermaidSVG } from "beautiful-mermaid";
import { draw } from "../../native/diagram/draw.js";
import { check, read as readDiagram } from "../../native/diagram/read.js";
import { diagramApi } from "../../scripts/phone/diagram.js";
import { temporary } from "../tidy/temporary.js";

// The Mac's rules without the drawing, which only Herdr can load.
const read = (name) => readFileSync(new URL("../../" + name, import.meta.url), "utf8");
const source = read("native/composer/diagrams.js");
const rules = source.slice(source.indexOf("// The drawing program clears"), source.indexOf("export function lookForDiagram"));
const { drawOne, undrawn } = await import(
  "data:text/javascript," + encodeURIComponent(read("shared/conversation/blocks.js") + rules)
);

const labels = (svg) => [...svg.matchAll(/<text[^>]*>([^<]*)/g)].map(([, words]) => words);

test("Each kind of diagram is drawn whole, and needs nothing from outside", () => {
  for (const [source, wanted] of [
    ["flowchart LR\n A[Phone] -->|asks| B{Allowed?}\n B <--> C[(Mac)]", ["Phone", "asks", "Allowed?", "Mac"]],
    ["sequenceDiagram\n participant C as Cami\n C->>June: Hello\n June-->>C: Hi", ["Cami", "June", "Hello", "Hi"]],
    ["stateDiagram-v2\n [*] --> Idle\n Idle --> Working : call", ["Idle", "Working", "call"]],
    ["classDiagram\n class Singer {\n  +String name\n }\n Singer *-- Voice", ["Singer", "Voice", "+ name: String"]],
    ["erDiagram\n CAMI ||--o{ NOTE : writes", ["CAMI", "NOTE", "writes"]],
  ]) {
    const { svg, width, height } = draw(source);
    for (const label of wanted) assert.ok(labels(svg).includes(label), label + " in " + labels(svg));
    assert.doesNotMatch(svg, /url\(|var\(|color-mix|@import|href|<style|<marker|\sdy=|NaN|https?:(?!\/\/www\.w3\.org\/2000\/svg)/);
    assert.ok(width > 0 && height > 0);
  }
});

test("Both ends of a two-way arrow are drawn, over the line", () => {
  const { svg } = draw("flowchart TD\n A <--> B");
  assert.deepEqual([...svg.matchAll(/rotate\(([-\d.]+)\)/g)].map(([, angle]) => Number(angle)).sort((a, b) => a - b), [-90, 90]);
});

// One line each, with " / " for a new line.
const lined = (text) => text.replaceAll(" / ", "\n");
const whole = [
  "graph TD / A[Start]-->B[Mid] / B-->A",
  "graph TD; A-->B; B-->C;",
  "flowchart TD / A --> B / B --> C / A -..-> C / A ===> C",
  "flowchart TD / A --> B; B --> C",
  "flowchart LR / A[Text] / B[Label] / A[Text] --> B / B --> C[500]",
  'flowchart / A["list[0] (x) | #1"] -- asks it --> B{OK?} / B -->|"yes: go"| C([End]) & D[(Db)] / B -. maybe .-> E((Six)) / B == thick ==> F{{Hex}}',
  'flowchart LR / subgraph one ["My group"] / direction TB / a --> b / end / subgraph Two words / c[C<br/>line] / end / one --> c / b <--> c / classDef hot fill:#fff / class a hot / style b fill:#000 / click a "https://x"',
  "flowchart TD / click --> style / A:::hot --> click / A --> A",
  "flowchart LR / Start-->Stop / web-app --> Stop",
  "stateDiagram-v2 / [*] --> A / A --> B : go: now / A : style data / B --> [*]",
  'stateDiagram-v2 / direction LR / state "Outer box" as O { / [*] --> In / In --> [*] / } / [*] --> O / O --> Done',
  "sequenceDiagram / participant Web App / participant App / participant Web / App->>Web: hi / Web App->>App: hi",
  "sequenceDiagram / autonumber / actor C as Cami / C->>+June: Hello [there] / alt is well / June-->>-C: Fine / else not well / June->>June: think / end",
  "sequenceDiagram / A->>B: x / loop every day / B-->>A: y / Note over A,B: both; really / end",
  "classDiagram / A-->B / C --> B / A <|-- D : is",
  'classDiagram / class Singer { / <<interface>> / +name: String / -int age / +sing(song: Song) void / +parts(): List~String~ / } / Singer "1" *-- "many" Voice : has',
  "erDiagram / USER ||--|{ ORDER : has / ORDER }o--|| USER / A ||--o{ USER / LINE-ITEM }|..|| ORDER : \"part of\" / A { / string id PK / int n / }",
];
const unsure = [
  "sequenceDiagram / A->>B: one / loop each file / alt is ok / B->>A: fine / else is bad / B->>A: broken / end / end / A->>B: last",
  "sequenceDiagram / A->>B: one / opt maybe / Note over A: skipped / end / B->>A: two",
  "sequenceDiagram / A->>B: one / alt ok / B->>A: fine / else bad / end / A->>B: next",
  "sequenceDiagram / A->>B: one / loop daily / Note over A: wakes / A->>B: two / end",
  "sequenceDiagram / participant A / participant B / participant C / A->>B: a / Note over A,C: all of us",
  "sequenceDiagram / A->>B: x / activate A",
  "classDiagram / class U { / +name string / }",
  "erDiagram / ORDER }o--|| USER : belongs to",
  "flowchart LR / dev---ops",
  "sequenceDiagram / A->>B: one / loop daily / A->>B: two / end / Note over A: here / A->>B: three",
  "classDiagram / class E { / +date string / }",
  "flowchart LR / A -. etc..-> B",
  "flowchart TD / A <-- B",
  "flowchart TD / A --x B",
  "flowchart TD / A --> B / A o--o B",
  "flowchart TD / A ~~~ B",
  "flowchart TD / A@{ shape: x }",
  "flowchart TD / A --> B / whatever this is",
  "classDiagram / A --> B / A <--> C",
  "classDiagram / A -- B",
  "classDiagram / A .. B",
  "erDiagram / A { / string b PK, FK / }",
  'erDiagram / A { / string id PK "the zebra" / }',
  "erDiagram / A }o--o{ B : x",
  "sequenceDiagram / A->B: Hi",
  "sequenceDiagram / A-->B: Hi",
  "sequenceDiagram / A-xB: lost",
  "sequenceDiagram / A-)B: lost",
  "sequenceDiagram / rect rgb(1,1,1) / A->>B: x / end",
  "sequenceDiagram / critical x / A->>B: x / option y / A->>B: z / end",
  "stateDiagram-v2 / state X { / A --> B / -- / C --> D / }",
  "stateDiagram-v2 / state c <<choice>> / A --> c",
  "pie title Pets",
  "xychart-beta / bar [3]",
  "flowchart TD / A[x] / subgraph g / A / end / subgraph h / A / end",
  "flowchart TD / A[/x/]",
  "flowchart TD / A[one] --> B / A[two] --> B",
  "gantt / title x",
];

test("The words for a diagram say what the picture shows", () => {
  for (const [text, words] of [
    ["flowchart LR / A[Phone] -->|A new file| B[Mac]", "Phone to Mac: A new file"],
    ["flowchart LR / page --> click / click --> handler / a --- b / a <-.-> b", "page to click. click to handler. a joined to b. a to and from b, dotted line"],
    ["flowchart LR / graph --> db / subgraph g [Home] / db / end", "Group Home: db. graph to db"],
    ["erDiagram / USER ||--o{ ORDER : places", "Table USER. Table ORDER. one USER to zero or more ORDER: places"],
    ['classDiagram / Choir "1" *-- "many" Singer / Singer <|-- Alto', "class Choir. class Singer. class Alto. Choir is made of Singer, 1 at Choir, many at Singer. Alto is a kind of Singer"],
    ["stateDiagram-v2 / [*] --> Idle / Idle --> [*] : stop", "Start to Idle. Idle to end: stop"],
    ["sequenceDiagram / A->>B: hi / loop daily / B->>B: think / end", "Between A and B. A to B: hi. Loop, daily. B to itself: think. End of loop"],
  ]) {
    const { words: said, svg } = draw(lined(text));
    assert.equal(said, "Diagram. " + words + ".");
    assert.ok(svg.includes("<desc>Diagram. "));
  }
});

test("Bars on lines of their own are drawn like the marks on a message", () => {
  const apart = draw(lined("sequenceDiagram / A->>B: go / activate B / B-->>A: done / deactivate B")).svg;
  assert.equal(apart, draw(lined("sequenceDiagram / A->>+B: go / B-->>-A: done")).svg);
});

test("Common ways of writing a diagram are drawn with every label and line", () => {
  // The drawing is compared with the source inside draw, which throws on a difference.
  for (const text of whole) assert.ok(draw(lined(text)).svg, text);
  const { svg } = draw("graph TD\n A[Start]-->B[Mid]\n B-->A");
  assert.deepEqual(labels(svg).sort(), ["Mid", "Start"]);
  assert.equal(svg.match(/class="edge"/g).length, 2);
});

test("A diagram that would lose or change something isn't drawn", () => {
  for (const text of [...unsure.map(lined), "", " ", "hello", null, "flowchart TD\n A[" + "x".repeat(4000) + "]"])
    assert.throws(() => draw(text), undefined, String(text));
});

test("A label or line missing from the drawing is noticed", () => {
  const meant = readDiagram("flowchart LR\n A[One] -->|two| B[Three]");
  const drawn = renderMermaidSVG(meant.source);
  check(drawn, meant);
  assert.throws(() => check(drawn.replace(/<polyline[^>]*>/, ""), meant), /line/);
  assert.throws(() => check(drawn.replace(/>Three</, ">Thre<"), meant), /label/);
  assert.throws(() => check(drawn.replace('data-arrow-end="true"', 'data-arrow-end="false"'), meant), /line/);
  assert.throws(() => check(drawn, { ...meant, texts: [...meant.texts, "text"] }), /label/);
});

test("Words that look like markup stay words, and chosen colors never hide them", () => {
  const plain = draw("flowchart TD\n A[Start]").svg;
  const styled = 'flowchart TD\n classDef hot fill:#fff\n A[Start]:::hot\n style A fill:url(https://evil.test/x)\n click A "https://evil.test"';
  assert.equal(draw(styled).svg, plain);
  for (const label of ["<script>x</script>", "<img src=x onerror=y>", "&lt;b&gt;"]) {
    let svg = "";
    try {
      svg = draw(`flowchart TD\n A["${label}"]`).svg;
    } catch {}
    assert.doesNotMatch(svg, /<(?:script|img|b)\b/);
  }
});

test("The Mac's picture of a diagram is private, sharp and never too tall", { skip: process.platform !== "darwin" }, () => {
  const folder = join(temporary("diagram"), "out");
  const [name, width] = execFileSync(process.execPath, ["native/diagram/main.js", "png", "flowchart LR\n A --> B", "{}", folder], { encoding: "utf8" }).split("\n");
  assert.deepEqual(readdirSync(folder), [name]);
  const long = "sequenceDiagram" + "\n A->>B: m".repeat(140);
  const [tall] = execFileSync(process.execPath, ["native/diagram/main.js", "png", long, "{}", folder], { encoding: "utf8" }).split("\n");
  assert.ok(readFileSync(join(folder, tall)).readUInt32BE(20) <= 8001);
  assert.equal(readFileSync(join(folder, name)).readUInt32BE(16), Math.round(width * 3));
});

test("Only Cami's page can ask for a diagram, and each is drawn once", async () => {
  const drawn = [];
  let now = 0;
  const api = diagramApi({ clock: () => now, host: "chorale.test", login: "owner", drawing: async (s) => (drawn.push(s), s === "bad" ? null : "<svg/>") });
  const ask = async (query, { method = "GET", login = "owner" } = {}) => {
    let status, body;
    const res = { writeHead: (code) => ((status = code), res), end: (text) => (body = text) };
    await api({ method, url: "/api/diagram?" + query, headers: { host: "chorale.test", "tailscale-user-login": login } }, res);
    return [status, body];
  };
  assert.deepEqual(await ask("source=good"), [200, "<svg/>"]);
  assert.deepEqual(await ask("source=good"), [200, "<svg/>"]);
  assert.deepEqual(await ask("source=bad"), [422, undefined]);
  assert.deepEqual(await ask("source=bad"), [422, undefined]);
  assert.deepEqual(drawn, ["good", "bad"]);
  now = 61000;
  await ask("source=bad");
  await ask("source=good");
  assert.deepEqual(drawn.splice(2), ["bad"]);
  for (const [query, options, code] of [["source=x", { login: "other" }, 403], ["source=x", { method: "POST" }, 403], ["", {}, 400], ["source=%20", {}, 400], ["source=a&b=c", {}, 400], ["source=" + "x".repeat(4001), {}, 400]])
    assert.equal((await ask(query, options))[0], code);
  assert.equal(drawn.length, 2);
});

test("The Mac draws each diagram once, and tries a failed one three times", async () => {
  const text = "```mermaid\nflowchart LR\n A --> B\n```";
  const source = "flowchart LR\n A --> B";
  const state = { diagrams: new Map(), history: { items: [{ role: "you", text: "```mermaid\nx\n```" }, { role: "agent", text }] } };
  assert.equal(undrawn(state, 0), source);
  let now = 0;
  for (const tries of [1, 2, 3]) {
    const before = state.diagrams.get(source);
    state.diagrams.set(source, await drawOne(source, now, async () => ({ code: 1, stdout: "" }), before));
    assert.equal(state.diagrams.get(source).tries, tries);
    assert.equal(undrawn(state, now), null);
    now += 61000;
  }
  assert.equal(undrawn(state, now), null);
  const name = "29a08f0b-a577-42bc-93cc-4579e99d1560.png";
  state.diagrams.set(source, await drawOne(source, now, async () => ({ code: 0, stdout: name + "\n200\n90.5\n" })));
  assert.equal(state.diagrams.get(source).height, 90.5);
  assert.equal(undrawn(state, now), null);
  assert.equal(undrawn(state, now + 21 * 3600000), source);
  assert.equal((await drawOne(source, now, async () => ({ code: 0, stdout: "../x.png\n1\n1" }))).file, null);
});
