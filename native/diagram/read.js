// Reads a Mermaid diagram strictly, and writes it again in the one form the
// drawing library reads whole. A line that isn't recognised is an error, so the
// chat shows the code rather than a drawing with something missing.

const no = (why) => {
  throw Error("Can't draw this: " + why);
};

// These mean something to the library, so labels carry stand-ins until drawn.
const special = '[]{}()|"<>;`*_~%#\\';
export const mask = (text) =>
  text
    .split(/(<br\s*\/?>)/i)
    .map((part, i) =>
      i % 2
        ? "<br/>"
        : [...part].map((c) => (special.includes(c) ? String.fromCharCode(0xe000 + special.indexOf(c)) : c)).join(""),
    )
    .join("");
const entity = { "<": "&lt;", ">": "&gt;", '"': "&quot;" };
export const unmask = (text) =>
  text.replace(/[\ue000-\ue0ff]/g, (c) => {
    const real = special[c.charCodeAt(0) - 0xe000] ?? "";
    return entity[real] ?? real;
  });
/** How a label is compared: without spaces, line breaks or stand-ins. */
export const bare = (text) => mask(text).replace(/<br\/>|\s/g, "");

function label(text) {
  const plain = text.trim();
  if (/[\ue000-\uf8ff]|&#?\w+;|#\w+;/.test(plain)) no("a coded character");
  return plain;
}

const list = (all) => (all.length > 1 ? all.slice(0, -1).join(", ") + " and " + all.at(-1) : (all[0] ?? ""));
const aloud = (text) => text.replace(/<br\s*\/?>/gi, " ").replace(/\s+/g, " ").trim();

const styling =
  /^(?:%%.*|classDef\s+[\w,-]+\s+[\w-]+\s*:.*|style\s+[\w,-]+\s+[\w-]+\s*:.*|linkStyle\s+[\w, ]+\s+[\w-]+\s*:.*|class\s+[\w,-]+\s+\w+\s*;?|click\s+[\w-]+\s+(?:"|href\b|call\b).*)$/;
const word = "[\\p{L}\\p{N}_]+";
const id = `${word}(?:[-.]${word})*`;

/** Names things n1, n2 and so on, whatever they were called. */
function names() {
  const found = new Map();
  return {
    found,
    of(key) {
      if (!found.has(key)) found.set(key, { id: "n" + (found.size + 1), text: key });
      return found.get(key);
    },
  };
}

const shapes = [
  ["(((", ")))"], ["((", "))"], ["([", "])"], ["[(", ")]"], ["[[", "]]"], ["{{", "}}"],
  ["[", "]"], ["(", ")"], ["{", "}"], [">", "]"],
];

function flowchart(lines, head) {
  const way = /^(?:graph|flowchart)(?:\s+(TD|TB|BT|LR|RL))?$/.exec(head);
  if (!way) no("its first line");
  const { found, of } = names();
  const groups = new Map();
  const edges = [];
  const root = { inside: [] };
  let group = root;
  const groupLine = new RegExp(`^subgraph\\s+(?:(${id})\\s*\\[\\s*(?:"([^"]+)"|([^"\\[\\]]+))\\s*\\]|"([^"]+)"|([^"\\[\\]]+))$`, "u");
  const titled = (line) => {
    const m = groupLine.exec(line) ?? no("a group");
    return { key: m[1] ?? (m[4] ?? m[5]).trim(), text: label(m[2] ?? m[3] ?? m[4] ?? m[5]) };
  };
  for (const line of lines.filter((l) => /^subgraph\b/.test(l))) {
    const { key, text } = titled(line);
    if (groups.has(key)) no("two groups with one name");
    groups.set(key, { id: "g" + (groups.size + 1), text, inside: [] });
  }

  function nodes(line, at) {
    const list = [];
    for (;;) {
      const m = new RegExp(`\\s*(${id})`, "uy");
      m.lastIndex = at;
      const key = (m.exec(line) ?? no("a name"))[1];
      at = m.lastIndex;
      const shape = shapes.find(([open]) => line.startsWith(open, at));
      if (groups.has(key)) {
        if (shape) no("a group used as a box");
        list.push(groups.get(key));
      } else {
        const node = of(key);
        if (shape) {
          const [open, close] = shape;
          const inside = /^\s*"([^"]*)"\s*/.exec(line.slice(at + open.length));
          let text;
          at += open.length;
          if (inside) [text, at] = [inside[1], at + inside[0].length];
          else {
            text = /^[^[\](){}|"<>]*(?:<br\s*\/?>[^[\](){}|"<>]*)*/i.exec(line.slice(at))[0];
            if (/^[/\\]|[/\\]$/.test(text)) no("a slanted box");
            at += text.length;
          }
          if (!line.startsWith(close, at) || !text.trim() || text.trim().startsWith("`")) no("a label");
          at += close.length;
          const [next, form] = [label(text), open + " " + close];
          if (node.form && (node.form !== form || node.text !== next)) no("a box with two labels");
          Object.assign(node, { text: next, form });
        }
        if (group !== root) {
          if (node.group && node.group !== group) no("a box in two groups");
          node.group = group;
        }
        list.push(node);
      }
      const tail = /(?::::[\w-]+)?(\s*&(?=\s))?/y;
      tail.lastIndex = at;
      const more = tail.exec(line);
      at = tail.lastIndex;
      if (!more[1]) return [list, at];
    }
  }
  // Each kind of line, with or without words on it.
  const plainLink = /\s*(<)?(-{2,}|={2,}|-\.+-)(>)?(?![-=.>])\s*(?:\|\s*(?:"([^"]*)"|([^|"]*))\s*\|)?/y;
  const wordLink = /\s*(<)?(--|==|-\.)\s+(?:"([^"]*)"|([^"|<>]*?[^"|<>\s=.-]))\s*(-{2,}|={2,}|\.+-)(>)?(?![-=.>])/y;
  const kinds = { "-": ["solid", "--"], "=": ["thick", "=="], ".": ["dotted", "-.-"] };
  function link(line, at) {
    for (const form of [wordLink, plainLink]) {
      form.lastIndex = at;
      const m = form.exec(line);
      if (!m) continue;
      const words = form === wordLink;
      const kind = m[2].includes(".") ? "." : m[2][0];
      const close = words ? m[5] : m[2];
      if (words && (close.includes(".") ? "." : close[0]) !== kind) continue;
      const end = !!(words ? m[6] : m[3]);
      if (!end && !words && kind !== "." && m[2].length < 3) no("a line");
      if (!end && words && kind !== "." && close.length < 3) no("a line");
      if (m[1] && !end) no("a backward arrow");
      // Right after a line, these are a circle or a cross.
      if (!end && /^\s*(?:<|)[-=.]+$/.test(words ? close : m[0]) && /[xo]/.test(line[form.lastIndex] ?? "")) no("a line ending");
      if (words && close.startsWith("..")) no("a dot in a label");
      const text = words ? m[3] ?? m[4] : m[4] ?? m[5];
      return [{ kind, start: !!m[1], end, text: label(text ?? "") }, form.lastIndex];
    }
    return no("a line");
  }

  const open = [];
  for (const line of lines) {
    if (/^subgraph\b/.test(line)) {
      const next = groups.get(titled(line).key);
      group.inside.push(next);
      open.push(group);
      group = next;
    } else if (line === "end") group = open.pop() ?? no("an extra end");
    else if (/^direction\s+(?:TD|TB|BT|LR|RL)$/.test(line)) {
      if (group === root) no("a direction");
      group.way = line;
    } else {
      let [from, at] = nodes(line, 0);
      while (line.slice(at).trim()) {
        const [made, after] = link(line, at);
        const [to, then] = nodes(line, after);
        for (const a of from) for (const b of to) edges.push({ ...made, from: a.id, to: b.id, ends: [a, b] });
        [from, at] = [to, then];
      }
    }
  }
  if (open.length) no("a group without an end");
  const define = (node) => {
    const [a, b] = (node.form ?? "[ ]").split(" ");
    return node.id + a + mask(node.text) + b;
  };
  const all = [...found.values()];
  const write = (g) => [
    ...(g.way ? [g.way] : []),
    ...all.filter((n) => (n.group ?? root) === g).map(define),
    ...g.inside.flatMap((sub) => [`subgraph ${sub.id} [${mask(sub.text)}]`, ...write(sub), "end"]),
  ];
  const arrow = ({ kind, start, end }) => {
    const middle = kind === "." ? "-.-" : kinds[kind][1] + (end ? "" : kind);
    return (start ? "<" : "") + middle + (end ? ">" : "");
  };
  return {
    source: ["flowchart " + (way[1] ?? "TD"), ...write(root),
      ...edges.map((e) => `${e.from} ${arrow(e)}${e.text ? `|${mask(e.text)}|` : ""} ${e.to}`)],
    texts: [...all, ...groups.values(), ...edges].map((x) => x.text),
    lines: edges.map((e) => [e.from, e.to, kinds[e.kind][0], e.start, e.end, bare(e.text)].join(" ")),
    words: [
      ...[...groups.values()].map((g) => `Group ${g.text}: ${list([...all.filter((n) => n.group === g), ...g.inside].map((x) => x.text)) || "empty"}`),
      ...all.filter((n) => !n.group && !edges.some((e) => e.ends.includes(n))).map((n) => n.text),
      ...edges.map(({ ends: [a, b], start, end, kind, text }) =>
        `${a.text} ${start ? "to and from" : end ? "to" : "joined to"} ${b.text}${{ "-": "", "=": ", thick line", ".": ", dotted line" }[kind]}${text ? ": " + text : ""}`),
    ],
  };
}

function states(lines, head) {
  if (!/^stateDiagram(?:-v2)?$/.test(head)) no("its first line");
  const { found, of } = names();
  const [texts, edges, open, moves] = [[], [], [], []];
  const root = { inside: [], edges: [], members: [] };
  let scope = root;
  const state = (key) => {
    if (key === "[*]") return null;
    const one = of(key);
    if (!one.scope) {
      one.scope = scope;
      scope.members.push(one);
    }
    return one;
  };
  const describe = (one, text) => {
    if (one.described) no("a state with two descriptions");
    Object.assign(one, { text: label(text), described: true });
  };
  const end = `(\\[\\*\\]|${id})`;
  const move = new RegExp(`^${end}\\s*-->\\s*${end}\\s*(?::\\s*(.*))?$`, "u");
  const block = new RegExp(`^state\\s+(?:"([^"]+)"\\s+as\\s+)?(${id})\\s*(\\{)?$`, "u");
  const about = new RegExp(`^(${id})\\s*:\\s*(.+)$`, "u");
  for (const line of lines) {
    let m;
    if ((m = move.exec(line))) {
      const [a, b] = [state(m[1]), state(m[2])];
      if (!a && !b) no("an empty change");
      const text = label(m[3] ?? "");
      scope.edges.push(`${a?.id ?? "[*]"} --> ${b?.id ?? "[*]"}${text ? " : " + mask(text) : ""}`);
      moves.push({ scope, a, b, text });
      edges.push([a?.id ?? "*", b?.id ?? "*", "solid", false, true, bare(text)].join(" "));
      texts.push(text);
    } else if ((m = block.exec(line))) {
      const one = state(m[2]);
      if (m[1]) describe(one, m[1]);
      if (m[3]) {
        if (one.members) no("a state opened twice");
        Object.assign(one, { inside: [], edges: [], members: [] });
        open.push(scope);
        scope = one;
      }
    } else if (line === "}") scope = open.pop() ?? no("an extra bracket");
    else if (/^direction\s+(?:TD|TB|BT|LR|RL)$/.test(line)) {
      if (scope !== root) no("a direction");
      scope.way = line;
    } else if ((m = about.exec(line))) describe(state(m[1]), m[2]);
    else if (new RegExp(`^${id}$`, "u").test(line)) state(line);
    else no("a line");
  }
  if (open.length) no("a state without an end");
  const write = (s) => [
    ...(s.way ? [s.way] : []),
    ...s.members.flatMap((one) => {
      const first = `state "${mask(one.text)}" as ${one.id}`;
      return one.members ? [first + " {", ...write(one), "}"] : [first];
    }),
    ...s.edges,
  ];
  for (const one of found.values()) if (one.members && !one.members.length) no("an empty state");
  return {
    source: ["stateDiagram-v2", ...write(root)],
    texts: [...texts, ...[...found.values()].map((x) => x.text)],
    words: [
      ...[...found.values()].filter((s) => s.members).map((s) => `Inside ${s.text}: ${list(s.members.map((x) => x.text))}`),
      ...[...found.values()].filter((s) => !s.members && s.scope === root && !moves.some((m) => m.a === s || m.b === s)).map((s) => s.text),
      ...moves.map(({ scope, a, b, text }) =>
        `${a?.text ?? "Start"} to ${b?.text ?? "end"}${scope === root || (a && b) ? "" : ` of ${scope.text}`}${text ? ": " + text : ""}`),
    ],
    lines: edges,
  };
}

function sequence(lines, head) {
  if (head !== "sequenceDiagram") no("its first line");
  const { found, of } = names();
  const [out, texts, edges, open] = [[], [], [], []];
  let [count, lit, numbered, last] = [0, 0, false, null];
  const [said, pairs] = [[], []];
  const who = (text) => {
    const key = text.trim();
    if (!/^[\p{L}\p{N}_](?:[\p{L}\p{N}_ .'/&-]*[\p{L}\p{N}_.'])?$/u.test(key) || /--|-[x)]/.test(key)) no("a name");
    return of(key);
  };
  for (const line of lines) {
    let m;
    if ((m = /^(participant|actor)\s+(.+?)(?:\s+as\s+(.+))?$/.exec(line))) {
      const known = found.has(m[2].trim());
      const one = who(m[2]);
      if (known) no("a person named twice");
      one.kind = m[1];
      if (m[3]) one.text = label(m[3]);
    } else if (line === "autonumber") {
      if (count) no("numbers that start late");
      numbered = true;
    } else if ((m = /^(activate|deactivate)\s+(.+)$/.exec(line))) {
      // The library reads only the marks on a message, so these become marks.
      const one = who(m[2]);
      const on = m[1] === "activate";
      if (!last || last.at !== out.length - 1 || last.mark || (on ? last.b : last.a) !== one) no("a bar away from its message");
      last.mark = on ? "+" : "-";
      out[last.at] = last.write();
      if (on) lit++;
    } else if ((m = /^note\s+(over|left of|right of)\s+([^:]+):\s*(.+)$/i.exec(line))) {
      const by = m[2].split(",").map(who);
      const where = m[1].toLowerCase();
      if (by.length > (where === "over" ? 2 : 1)) no("a note");
      // The library puts these after the message before, wherever that was.
      if (!last || open.at(-1)?.fresh || out.at(-1) === "end") no("a note before a message");
      if (by[1]) pairs.push(by);
      out.push(`Note ${where} ${by.map((p) => p.id).join(",")}: ${mask(label(m[3]))}`);
      said.push(() => `Note ${where} ${list(by.map((p) => p.text))}: ${label(m[3])}`);
      texts.push(label(m[3]));
    } else if ((m = /^(loop|alt|opt|par|break)(?:\s+(.+))?$/.exec(line))) {
      const text = label(m[2] ?? "") || no("a block without words");
      open.push({ kind: m[1], fresh: true });
      said.push(() => `${{ alt: "If", opt: "Optional", loop: "Loop", par: "At the same time", break: "Break" }[m[1]]}, ${text}`);
      out.push(m[1] + " " + mask(text));
      texts.push(`${m[1]} [${text}]`);
    } else if ((m = /^(else|and)(?:\s+(.+))?$/.exec(line))) {
      const block = open.at(-1);
      if (block?.kind !== { else: "alt", and: "par" }[m[1]]) no("a stray " + m[1]);
      if (block.fresh) no("a branch without a message");
      block.fresh = true;
      const text = label(m[2] ?? "") || no("a block without words");
      out.push(m[1] + " " + mask(text));
      said.push(() => `${m[1] === "else" ? "Else" : "And"}, ${text}`);
      texts.push(`[${text}]`);
    } else if (line === "end") {
      const block = open.pop() ?? no("an extra end");
      if (block.fresh) no("a branch without a message");
      out.push("end");
      said.push(() => `End of ${block.kind === "alt" ? "if" : block.kind}`);
    } else if ((m = /^([^:>]+?)\s*(-->>|->>)\s*([+-]?)\s*([^:>]+?)\s*:\s*(.*)$/.exec(line))) {
      const [a, b] = [who(m[1]), who(m[4])];
      const text = (numbered ? ++count + ". " : (count++, "")) + label(m[5]);
      if (!text) no("a message without words");
      if (m[3] === "+") lit++;
      // Labels that start on one message are drawn on top of each other.
      if (open.filter((block) => block.fresh).length > 1) no("two blocks that start together");
      for (const block of open) block.fresh = false;
      const one = { a, b, mark: m[3], at: out.length, write: () => `${a.id}${m[2]}${one.mark}${b.id}: ${mask(text)}` };
      last = one;
      out.push(one.write());
      said.push(() => `${a.text} to ${a === b ? "itself" : b.text}: ${text}`);
      texts.push(text);
      edges.push([a.id, b.id, m[2] === "->>" ? "solid" : "dashed", "filled", bare(text)].join(" "));
    } else no("a line");
  }
  if (open.length) no("a block without an end");
  const people = [...found.values()];
  for (const [a, b] of pairs)
    if (Math.abs(people.indexOf(a) - people.indexOf(b)) !== 1) no("a note over people apart");
  return {
    source: ["sequenceDiagram", ...people.map((p) => `${p.kind ?? "participant"} ${p.id} as ${mask(p.text)}`), ...out],
    texts: [...texts, ...people.map((p) => p.text)],
    lines: edges,
    lit,
    words: ["Between " + list(people.map((p) => p.text)), ...said.map((say) => say())],
  };
}

const known = /^(?:(?:string|str|text|char|int|integer|long|short|byte|float|double|decimal|number|bool|boolean|date|datetime|time|void|any|object|uuid)|(?:list|array|map|set|dict|optional|promise)~.+~)(?:\[\])?$/i;
const means = {
  "inheritance from": (a, b) => `${b} is a kind of ${a}`, "inheritance to": (a, b) => `${a} is a kind of ${b}`,
  "realization from": (a, b) => `${b} implements ${a}`, "realization to": (a, b) => `${a} implements ${b}`,
  "composition from": (a, b) => `${a} is made of ${b}`, "composition to": (a, b) => `${b} is made of ${a}`,
  "aggregation from": (a, b) => `${a} holds ${b}`, "aggregation to": (a, b) => `${b} holds ${a}`,
  "association from": (a, b) => `${b} to ${a}`, "association to": (a, b) => `${a} to ${b}`,
  "dependency from": (a, b) => `${b} depends on ${a}`, "dependency to": (a, b) => `${a} depends on ${b}`,
};
const relations = {
  "<|--": "inheritance from", "--|>": "inheritance to", "<|..": "realization from", "..|>": "realization to",
  "*--": "composition from", "--*": "composition to", "o--": "aggregation from", "--o": "aggregation to",
  "<--": "association from", "-->": "association to", "<..": "dependency from", "..>": "dependency to",
};
function classes(lines, head) {
  if (!/^classDiagram(?:-v2)?$/.test(head)) no("its first line");
  const { found, of } = names();
  const [edges, texts, out, said] = [[], [], [], []];
  let inside = null;
  const one = (key) => {
    const c = of(key);
    c.id = key;
    c.members ??= [];
    return c;
  };
  const types = (text) => text.replace(/~([^~]+)~/g, "<$1>").trim();
  function member(c, line) {
    let m = /^<<([\w ]+)>>$/.exec(line);
    if (m) {
      if (c.note) no("two notes on a class");
      c.note = m[1].trim();
      return texts.push(`<<${c.note}>>`);
    }
    const [, seen, rest] = /^([+#~-]?)\s*(.+)$/.exec(line);
    if (/[$*]$|[={}]/.test(rest)) no("a member");
    const method = /^([\p{L}\p{N}_]+)\(([^()]*)\)\s*:?\s*([^():]*)$/u.exec(rest);
    const typed = /^([\p{L}\p{N}_]+)\s*:\s*([^():]+)$/u.exec(rest);
    const spaced = /^([^\s():]+)\s+([\p{L}\p{N}_]+)$/u.exec(rest);
    // Without a colon, only a known type shows which word is the name.
    if (spaced && (!known.test(spaced[1]) || known.test(spaced[2]))) no("a member");
    const alone = /^[\p{L}\p{N}_]+$/u.test(rest);
    if (!method && !typed && !spaced && !alone) no("a member");
    const name = method ? `${method[1]}(${types(method[2])})` : typed ? typed[1] : spaced ? spaced[2] : rest;
    const type = types(method ? method[3] : typed ? typed[2] : spaced ? spaced[1] : "");
    if (/\s/.test(type) && !method) no("a type of two words");
    // The library needs real brackets to know a method.
    const shown = method ? `${method[1]}(${mask(types(method[2]))})` : name;
    c.members.push(seen + (method ? shown + (type ? " " + mask(type) : "") : (type ? mask(type) + " " : "") + shown));
    texts.push(seen + name + (type ? ": " + type : ""));
    c.said = [...(c.said ?? []), name + (type ? ": " + type : "")];
  }
  const relation = new RegExp(
    `^(${word})\\s*(?:"([^"]+)")?\\s*(<\\|--|--\\|>|<\\|\\.\\.|\\.\\.\\|>|\\*--|--\\*|o--|--o(?=[\\s"])|<--(?!>)|-->|<\\.\\.(?!>)|\\.\\.>)\\s*(?:"([^"]+)")?\\s*(${word})\\s*(?::\\s*(.+))?$`,
    "u",
  );
  for (const line of lines) {
    let m;
    if (inside) {
      if (line === "}") inside = null;
      else member(inside, line);
    } else if ((m = new RegExp(`^class\\s+(${word})\\s*(\\{\\s*\\}?)?$`, "u").exec(line))) {
      const c = one(m[1]);
      if (m[2] && !m[2].endsWith("}")) inside = c;
    } else if (/^direction\s+(?:TD|TB|BT|LR|RL)$/.test(line)) out.push(line);
    else if ((m = relation.exec(line))) {
      const [a, b] = [one(m[1]), one(m[5])];
      const [near, far, text] = [m[2], m[4], m[6]].map((t) => label(t ?? ""));
      out.push(`${a.id} ${near ? `"${mask(near)}" ` : ""}${m[3]} ${far ? `"${mask(far)}" ` : ""}${b.id}${text ? " : " + mask(text) : ""}`);
      edges.push([a.id, b.id, relations[m[3]], ...[text, near, far].map(bare)].join(" "));
      texts.push(near, far, text);
      said.push(means[relations[m[3]]](a.text, b.text) + (near ? `, ${near} at ${a.text}` : "") + (far ? `, ${far} at ${b.text}` : "") + (text ? ": " + text : ""));
    } else if ((m = new RegExp(`^<<([\\w ]+)>>\\s+(${word})$`, "u").exec(line))) member(one(m[2]), `<<${m[1]}>>`);
    else if ((m = new RegExp(`^(${word})\\s*:\\s*(.+)$`, "u").exec(line))) member(one(m[1]), m[2]);
    else no("a line");
  }
  if (inside) no("a class without an end");
  const all = [...found.values()];
  return {
    source: ["classDiagram",
      ...all.flatMap((c) => [`class ${c.id} {`, ...(c.note ? [`<<${c.note}>>`] : []), ...c.members, "}"]), ...out],
    texts: [...texts, ...all.map((c) => c.text)],
    words: [...all.map((c) => `${c.note ?? "class"} ${c.text}${c.said ? " with " + list(c.said) : ""}`), ...said],
    lines: edges,
  };
}

const many = { "||": "one", "|o": "zero-one", "o|": "zero-one", "}|": "many", "|{": "many", "}o": "zero-many", "o{": "zero-many" };
const counts = { one: "one", "zero-one": "zero or one", many: "one or more", "zero-many": "zero or more" };
const mirror = { "||": "||", "|o": "o|", "}|": "|{", "}o": "o{", "o|": "|o", "|{": "}|", "o{": "}o" };
function entities(lines, head) {
  if (head !== "erDiagram") no("its first line");
  const { found, of } = names();
  const [edges, texts, out, said] = [[], [], [], []];
  let inside = null;
  const one = (key) => {
    const e = of(key);
    e.id = key;
    e.rows ??= [];
    return e;
  };
  const relation = new RegExp(`^(${id})\\s*(\\|\\||\\|o|\\}\\||\\}o)(--|\\.\\.)(\\|\\||o\\||\\|\\{|o\\{)\\s*(${id})\\s*(?::\\s*(?:"([^"]*)"|([^"]+)))?$`, "u");
  for (const line of lines) {
    let m;
    if (inside) {
      if (line === "}") inside = null;
      else if ((m = new RegExp(`^(${word})\\s+(${word})(?:\\s+(PK|FK|UK))?$`, "u").exec(line))) {
        inside.rows.push(line);
        texts.push(m[1], m[2], m[3] ?? "");
      } else no("a row");
    } else if ((m = relation.exec(line))) {
      let [a, left, right, b] = [one(m[1]), m[2], m[4], one(m[5])];
      // The library can't read this mark on the left, and the line reads the same either way round.
      if (left === "}o" && (m[6] ?? m[7] ?? "").trim()) no("a label that would turn round");
      if (left === "}o") [a, left, right, b] = [b, mirror[right], mirror[left], a];
      if (left === "}o") no("many to many");
      const text = label(m[6] ?? m[7] ?? "");
      out.push(`${a.id} ${left}${m[3]}${right} ${b.id} : "${mask(text)}"`);
      said.push(`${counts[many[left]]} ${a.text} to ${counts[many[right]]} ${b.text}${m[3] === "--" ? "" : ", dashed line"}${text ? ": " + text : ""}`);
      edges.push([a.id, b.id, many[left], many[right], m[3] === "--", bare(text)].join(" "));
      texts.push(text);
    } else if ((m = new RegExp(`^(${id})\\s*(\\{\\s*\\}?)?$`, "u").exec(line))) {
      const e = one(m[1]);
      if (m[2] && !m[2].endsWith("}")) inside = e;
    } else no("a line");
  }
  if (inside) no("a table without an end");
  const all = [...found.values()];
  return {
    source: ["erDiagram", ...all.flatMap((e) => [`${e.id} {`, ...e.rows, "}"]), ...out],
    texts: [...texts, ...all.flatMap((e) => [e.text, ...(e.rows.length ? [] : ["(no attributes)"])])],
    words: [...all.map((e) => `Table ${e.text}${e.rows.length ? " with " + list(e.rows) : ""}`), ...said],
    lines: edges,
  };
}

const kinds = [[/^(?:graph|flowchart)\b/, flowchart], [/^stateDiagram/, states], [/^sequenceDiagram/, sequence], [/^classDiagram/, classes], [/^erDiagram/, entities]];

/** Splits at line ends, and at semicolons outside quotes and brackets in a flowchart. */
function statements(source) {
  const lines = source.split(/\r?\n/).map((line) => line.trim());
  if (!/^\s*(?:%%.*\n\s*)*(?:graph|flowchart)\b/.test(source)) return lines.map((line) => line.replace(/;$/, "").trim());
  return lines.flatMap((line) =>
    styling.test(line) ? [] : (line.match(/(?:"[^"]*"|\[[^\]]*\]|\([^)]*\)|\{[^}]*\}|\|[^|]*\||[^;])+/g) ?? []).map((s) => s.trim()),
  );
}

/** What to draw, and everything the drawing must then show. */
export function read(source) {
  const lines = statements(source).filter((line) => line && !styling.test(line));
  const head = lines.shift() ?? no("nothing there");
  const [, reader] = kinds.find(([form]) => form.test(head)) ?? no("this kind of diagram");
  const meant = reader(lines, head);
  return { ...meant, source: meant.source.join("\n"), words: "Diagram. " + meant.words.map(aloud).join(". ") + "." };
}

const attribute = (tag, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? "";
const words = (text) =>
  bare(text.replace(/&(lt|gt|quot|amp|#39|apos);/g, (_, n) => ({ lt: "<", gt: ">", quot: '"', amp: "&" })[n] ?? "'"));
const alike = (a, b) => a.length === b.length && a.sort().join("\n") === b.sort().join("\n");

/** Compares every label and line drawn with those that were meant. */
export function check(svg, meant) {
  const shown = [...svg.replace(/<title>[\s\S]*?<\/title>/g, "").matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)]
    .map(([, inside]) => words(inside.replace(/<\/?tspan\b[^>]*>/g, "")))
    .filter(Boolean);
  if (!alike(shown, meant.texts.map(bare).filter(Boolean))) no("a label went missing");
  const lines = [];
  for (const [tag] of svg.matchAll(/<\w+\s[^>]*>/g)) {
    const get = (...all) => all.map((name) => attribute(tag, "data-" + name));
    const text = words(attribute(tag, "data-label"));
    const kind = attribute(tag, "class");
    if (kind === "edge") {
      const [from, to, ...rest] = get("from", "to", "style", "arrow-start", "arrow-end");
      lines.push([from.replace(/^_start\d*$/, "*"), to.replace(/^_end\d*$/, "*"), ...rest, text].join(" "));
    } else if (kind === "message") lines.push([...get("from", "to", "line-style", "arrow-head"), text].join(" "));
    else if (kind === "class-relationship")
      lines.push([...get("from", "to", "type", "marker-at"), text, ...get("from-cardinality", "to-cardinality").map(words)].join(" "));
    else if (kind === "er-relationship")
      lines.push([...get("entity1", "entity2", "cardinality1", "cardinality2", "identifying"), text].join(" "));
  }
  if (!alike(lines, meant.lines)) no("a line went missing");
  if (meant.lit !== undefined && (svg.match(/class="activation"/g) ?? []).length !== meant.lit) no("a bar went missing");
}
