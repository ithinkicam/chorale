// Math as singers write it, in plain characters or in words. It gives back
// null for anything that may not be math, and code for math too hard to write
// in a line. Half a formula, or a wrong one, is worse than a raw one.
const small = (from, to) => Object.fromEntries([...from].map((c, i) => [c, [...to][i]]));
const above = small("0123456789+−=()nixkt", "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿⁱˣᵏᵗ");
const below = small("0123456789+−=()aeoxhklmnpstijr", "₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑₒₓₕₖₗₘₙₚₛₜᵢⱼᵣ");
const greek = small("alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi pi rho sigma tau upsilon phi chi psi omega".split(" "), "αβγδεζηθικλμνξπρστυφχψω");
const capitals = small("Gamma Delta Theta Lambda Xi Pi Sigma Phi Psi Omega".split(" "), "ΓΔΘΛΞΠΣΦΨΩ");
const letters = { ...greek, ...capitals, infty: "∞", partial: "∂", nabla: "∇", emptyset: "∅", ldots: "…", dots: "…", cdots: "…" };
const spoken = { infty: "infinity", emptyset: "the empty set", nabla: "del", ldots: "and so on" };
const signs = {
  times: ["×", "times"], cdot: ["·", "times"], div: ["÷", "divided by"], pm: ["±", "plus or minus"], mp: ["∓", "minus or plus"],
  leq: ["≤", "is at most"], geq: ["≥", "is at least"], neq: ["≠", "is not"], approx: ["≈", "is about"], equiv: ["≡", "is equivalent to"],
  sim: ["∼", "is like"], propto: ["∝", "is proportional to"], to: ["→", "to"], Rightarrow: ["⇒", "implies"], iff: ["⇔", "if and only if"], in: ["∈", "in"],
  notin: ["∉", "not in"], subset: ["⊂", "is inside"], subseteq: ["⊆", "is inside or equal to"], cup: ["∪", "union"], cap: ["∩", "intersection"],
  land: ["∧", "and"], lor: ["∨", "or"],
};
const also = { le: "leq", ge: "geq", ne: "neq", rightarrow: "to", implies: "Rightarrow", ast: "times" };
const typed = { "+": ["+", "plus"], "-": ["−", "minus"], "−": ["−", "minus"], "=": ["=", "equals"], "<": ["<", "is less than"], ">": [">", "is more than"], "*": ["×", "times"] };
typed["<="] = signs.leq;
typed[">="] = signs.geq;
for (const [show, say] of Object.values(signs)) typed[show] = [show, say];
const functions = { sin: "sine", cos: "cosine", tan: "tan", log: "log", ln: "natural log", exp: "exp", min: "min", max: "max", gcd: "gcd" };
const sets = { R: "ℝ", N: "ℕ", Z: "ℤ", Q: "ℚ", C: "ℂ" };
const halves = { "1/2": ["½", "one half"], "1/3": ["⅓", "one third"], "2/3": ["⅔", "two thirds"], "1/4": ["¼", "one quarter"], "3/4": ["¾", "three quarters"], "1/5": ["⅕", "one fifth"], "1/8": ["⅛", "one eighth"] };
const roots = { 2: ["√", "the square root of "], 3: ["∛", "the cube root of "], 4: ["∜", "the fourth root of "] };
const others = "frac dfrac tfrac sqrt left right text mathrm mathbb circ quad qquad begin end sum prod int lim hat bar vec dot tilde overline underline binom oint mathbf mathcal overbrace underbrace prime".split(" ");
const known = new Set([...others, ...Object.keys({ ...letters, ...signs, ...also, ...functions })]);
const spaces = /^(?:\s+|\\[,;:! ]|\\q?quad)$/;
const factors = ["number", "letter", "group", "root", "fraction", "function"];
const hard = () => {
  throw hard;
};

function read(source) {
  // "n!=120" may be a factorial, so only a space before it makes it "is not".
  source = source.replace(/(?<=\s)!=/g, "≠");
  const tokens = (source.match(/\\[a-zA-Z]+|\\[^]|\d+(?:(?:,|\{,\})\d+)*(?:\.\d+)?|[<>]=(?![=>])|!=|==|=>|->|\+\+|--|\*\*|<<|>>|<>|\s+|[^]/gu) ?? []).filter((token) => !spaces.test(token));
  let at = 0;
  const held = (items) => ({ kind: "group", show: "(" + join(items, "show") + ")", say: `open bracket ${join(items, "say")} close bracket` });
  const only = (items, kinds) => items.length === 1 && kinds.includes(items[0].kind);
  // Words keep their spaces, which the tokens have lost.
  const texts = [...source.matchAll(/\\(?:text|mathrm)(?![a-zA-Z])\s*(?:\{([\p{L}\d ,.'’-]*)\})?/gu)].map(([, said]) => said?.trim());
  const words = () => {
    const said = texts.shift() || hard();
    while (tokens[at++] !== "}") if (at > tokens.length) hard();
    return { kind: "words", show: said, say: said };
  };
  const argument = () => {
    const token = tokens[at++];
    if (token === "{") return list("}");
    // "x^23" is x²3 to TeX, and most likely x²³ to whoever wrote it.
    if (!token || /^(?:\d.+|[\^_}&]|\\(?:frac|sqrt|left|right|text))$/.test(token)) hard();
    return [one(token)];
  };
  function one(token) {
    const name = token[0] === "\\" ? token.slice(1) : "";
    if (/^\d/.test(token)) return { kind: "number", show: token.replace(/[{}]/g, ""), say: token.replace(/[{}]/g, "") };
    if (/^\p{L}$/u.test(token) && /[a-zA-Z\p{Script=Greek}]/u.test(token)) return { kind: "letter", show: token, say: token };
    if (Object.hasOwn(letters, name)) return { kind: "letter", show: letters[name], say: spoken[name] ?? (letters[name] === "…" ? "and so on" : name) };
    if (Object.hasOwn(functions, name)) return { kind: "function", show: name, say: functions[name] };
    const sign = signs[also[name] ?? name] ?? typed[token];
    if (sign && (!name || Object.hasOwn(signs, also[name] ?? name))) return { kind: "sign", show: sign[0], say: sign[1], alone: !!name };
    if (token === "(" || token === "[") {
      const items = list(token === "(" ? ")" : "]");
      const group = held(items);
      if (token === "[") group.show = "[" + group.show.slice(1, -1) + "]";
      // "f(x)", but "a(b + c)" is times.
      return items.length ? { ...group, inside: join(items, "say"), brief: (items.length === 1 && items[0].kind !== "group") || /^\p{L} given \p{L}$/u.test(join(items, "say")) } : hard();
    }
    if (token === "\\{") {
      const items = list("\\}");
      return items.length ? { kind: "group", show: "{" + join(items, "show") + "}", say: "the set " + join(items, "say"), long: true } : hard();
    }
    if (token === "\\%") return { kind: "after", show: "%", say: "percent" };
    if (token === "°") return { kind: "after", show: "°", say: "degrees" };
    if (token === "/") return { kind: "slash", show: "/", say: "over" };
    if (token === "|" || name === "mid") return { kind: "bar", show: "|", say: "bar" };
    if (token === "!") return { kind: "after", show: "!", say: "factorial" };
    if (token === "'") return { kind: "after", show: "′", say: "prime" };
    if (token === "," || token === ":") return { kind: "comma", show: token, say: token };
    if (name === "text" || name === "mathrm") return words();
    if (name === "left" || name === "right") return /^[([|]$/.test(tokens[at]) && (name === "left" || tokens[at] === "|") ? one(tokens[at++]) : hard();
    if (name === "mathbb" && tokens[at] === "{" && sets[tokens[at + 1]] && tokens[at + 2] === "}") return { kind: "letter", show: sets[tokens[(at += 3) - 2]], say: tokens[at - 2] };
    if (/^[dt]?frac$/.test(name)) return fraction(argument(), argument());
    if (name === "sqrt") return root();
    return hard();
  }
  function fraction(top, bottom) {
    if (!top.length || !bottom.length) hard();
    const simple = only(top, ["number"]) && only(bottom, ["number"]) && halves[top[0].show + "/" + bottom[0].show];
    if (simple) return { kind: "number", part: true, show: simple[0], say: simple[1] };
    // As in "dy/dx", which nobody writes with brackets.
    const slope = /^d\p{L}?$/u.test(join(top, "show")) && /^d\p{L}$/u.test(join(bottom, "show"));
    if (!top.every(({ kind, part }) => ["number", "letter", "root"].includes(kind) && !part) && !only(top, ["group"])) top = [held(top)];
    if (!slope && !only(bottom, ["number", "letter", "group", "root"]) || bottom[0].part) bottom = [held(bottom)];
    return { kind: "fraction", show: join(top, "show") + "/" + join(bottom, "show"), say: join(top, "say") + " over " + join(bottom, "say") };
  }
  function root() {
    let which = "2";
    if (tokens[at] === "[") {
      which = tokens[at + 1];
      if (tokens[at + 2] !== "]") hard();
      at += 3;
    }
    const inside = argument(), [sign, say] = roots[which] ?? hard();
    if (!inside.length) hard();
    const bare = only(inside, ["number", "letter"]) && !inside[0].raised && !inside[0].part;
    return { kind: "root", show: sign + (bare ? inside[0].show : held(inside).show), say: say + (bare ? inside[0].say : held(inside).say) };
  }
  /** The small characters after ^ or _, once their mark has been read. */
  function script(mark, item) {
    if (!item || !["number", "letter", "group", "function"].includes(item.kind) || item.part || (mark === "_" ? item.raised || item.lowered : item.raised)) hard();
    const degrees = tokens.slice(at, at + 3).join("").match(/^(?:\{\\circ\}|\\circ)/);
    if (mark === "^" && degrees) {
      at += degrees[0][0] === "{" ? 3 : 1;
      return { ...item, raised: true, show: item.show + "°", say: item.say + " degrees" };
    }
    const items = argument(), map = mark === "^" ? above : below;
    const show = join(items, "show").replaceAll(" ", ""), inner = join(items, "say");
    const brief = items.length === 1 || (items.length === 2 && items[0].kind === "sign");
    // "2 to the power n minus 1" would be 2ⁿ − 1.
    const say = /^[a-z]{3,}$/.test(show) ? show : brief ? inner : held(items).say;
    if (!show || [...show].some((c) => !Object.hasOwn(map, c))) hard();
    const said = mark === "_" ? (item.show === "log" ? " base " + say + " of" : " sub " + say) : ({ 2: " squared", 3: " cubed" }[show] ?? " to the power " + say);
    return { ...item, [mark === "^" ? "raised" : "lowered"]: true, brief: false, show: item.show + [...show].map((c) => map[c]).join(""), say: item.say + said };
  }
  function list(end) {
    const items = [];
    for (;;) {
      const token = tokens[at++];
      if (token === end) return items;
      if (token === undefined) hard();
      if (token === "\\right" && end && tokens[at] === end) return at++, items;
      if (token === "{") {
        const inside = list("}");
        // In "{a+b}^2" the power is for all of it.
        if (inside.length !== 1 && /^[\^_]$/.test(tokens[at])) hard();
        items.push(...inside);
      }
      else if (token === "^" || token === "_") items.push(script(token, items.pop()));
      else items.push(one(token));
    }
  }
  return list(undefined);
}

/** Puts the parts side by side, with the spaces and brackets that keep their meaning. */
function join(items, how) {
  let out = "", open = false;
  // "a|b" is "a given b". Otherwise bars come in twos, around something.
  const bars = items.filter(({ kind }) => kind === "bar").length, given = bars === 1 && items[0].kind !== "bar" && items.at(-1).kind !== "bar";
  if (bars % 2 && !given) hard();
  if (items.length === 1 && items[0].kind === "sign" && items[0].alone) return items[0][how];
  items.forEach((item, i) => {
    const before = items[i - 1], after = items[i + 1], { kind } = item;
    const beside = (other) => other && (factors.includes(other.kind) || other.kind === "slash");
    if (kind === "number" && (before?.kind === "number" && !item.part || before?.part)) hard();
    if (["after", "comma", "slash"].includes(kind) && (!before || !beside(before) && !["after", "bar"].includes(before.kind))) hard();
    if ((kind === "slash" || (kind === "function" && how === "show")) && !after) hard();
    if (kind === "sign" && (!after || after.kind === "comma" || (before?.kind === "sign" && after.kind === "sign"))) hard();
    if (kind === "sign" && !before && /[×·÷]/.test(item.show)) hard();
    // "x % 2" is what is left over, not a percentage.
    if ((item.show === "%" && after && factors.includes(after.kind)) || (item.show === "!" && before.kind === "fraction")) hard();
    let said = kind === "bar" && given && how === "say" ? "given" : item[how];
    if ((kind === "fraction" && (beside(before) || beside(after))) || (item.part && (before?.raised || before?.lowered)) || (kind === "root" && after && factors.includes(after.kind)))
      said = how === "show" ? `(${said})` : `open bracket ${said} close bracket`;
    if (how === "say") {
      const called = before && (before.kind === "function" || /^[fghOP]′?$/.test(before.show) || (before.show === "′" && /^[fgh]$/.test(items[i - 2]?.show)));
      if (kind === "group" && called) said = (/ of$/.test(before.say) ? "" : "of ") + (item.brief ? item.inside : said);
      if (item.part && before?.kind === "number" && !before.raised) said = "and " + said;
      // A pause, so that what comes next isn't heard as part of the set.
      out += (kind === "comma" || !out ? "" : " ") + said + (item.long && after && after.kind !== "comma" ? "," : "");
      return;
    }
    // A sign with nothing to its left belongs to what follows, as in "−x".
    const lone = kind === "sign" && (!before || before.kind === "sign" || before.kind === "comma" || (before.kind === "bar" && open));
    if (kind === "sign") out += lone && /[−+±∓]/.test(said) ? said : (out && !/[ ]$/.test(out) ? " " : "") + said + " ";
    else if (kind === "comma") out += said + " ";
    else if (kind === "words") out += (out && !/ $/.test(out) ? " " : "") + said + (after ? " " : "");
    else out += (out && !/[ (|−+±∓/]$/.test(out) && (kind === "function" || (before?.kind === "function" && kind !== "group")) ? " " : "") + said;
    if (kind === "bar") open = !open;
  });
  return out;
}

/** Whether this may only be money, a shell's names, a path or a pattern. */
function doubtful(body, firm) {
  const bare = body.replace(/\\(?:text|begin|end|mathrm|mathbf)\s*\{[^{}]*\}|\\[a-zA-Z]+|\\./g, "\\"), tex = /[\\^°]|\{,\}/.test(body);
  if (/[a-zA-Z]{4,}|[a-zA-Z]{2,}_|[a-zA-Z\d)]\s+[a-zA-Z]{2,}|[a-zA-Z]{2,}\s+[a-zA-Z\d]|[a-zA-Z]\.[a-zA-Z]|[a-zA-Z]:[a-zA-Z\\]/.test(bare)) return true;
  // "${NAME}", "$NAME=1" and "^name" belong to a shell or a pattern.
  if (!firm && /^\{\w+\}|^[A-Z]{2,}\w*=|\^[a-zA-Z]{2,}/.test(body)) return true;
  // "\(a - b\)" can be brackets someone kept from Markdown, which show as they are.
  if (firm) return !/[\\^_=<>]|[a-zA-Z]'?\(/.test(body);
  if (/(?:^|\s)(?:and|as|at|by|for|if|is|of|on|or|the|to|vs)(?=\s|$)/i.test(bare)) return true;
  // Prices, patterns and a shell's pipes, unless TeX's own marks say otherwise.
  if (!tex && (!/[a-zA-Z]|[^\x00-\x7F]/.test(body) || /[[\]]|^\d[\d.,]*[kKmMbB]\b|^\([^]*[a-zA-Z]{2}|^[^(|]*\|[^|]*$/.test(body))) return true;
  if (!tex && /^\d/.test(body) && !/^\d+[nxyz]/.test(body) && !/^\d[^=]*[a-zA-Z][^=]*=/.test(body)) return true;
  if (!tex && !/^\((?![^]*[a-zA-Z]{2})[^]*[+*]/.test(body) && /^[([]|\/.*\/|[a-zA-Z]{2,}[/-]|[/-][a-zA-Z]{2,}/.test(body) && !/=/.test(body)) return true;
  return !/^[a-zA-Z]'?$|[\\^_=<>+*/-]|[a-zA-Z]'?\(|[a-zA-Z]!|\{,\}|,\s*[a-zA-Z]|^\|.+\|$|[^\x00-\x7F]/.test(body);
}

/** Math as Markdown, or null when it should stay as written. `firm` is for \( \) and \[ \]. */
export function math(body, { firm = false, aloud = false } = {}) {
  body = body.trim();
  const [, end] = body.match(/([.,;]?)$/);
  if (end) body = body.slice(0, -1);
  if (!body || /^[+*<>=|-]$/.test(body) || doubtful(body, firm)) return null;
  try {
    const items = read(body);
    const text = join(items, "show") && join(items, aloud ? "say" : "show").trim();
    return text.replace(/[\\`*_[\]<>|~#]/g, "\\$&").replace(/^[+=]/, "\\$&") + end;
  } catch (error) {
    if (error !== hard) throw error;
    const sure = /[\w)}]\^|[_^]\{/.test(body) || [...body.matchAll(/\\([a-zA-Z]+)/g)].some(([, name]) => known.has(name));
    const strange = [...body.matchAll(/\\([a-zA-Z]{2,})/g)].every(([, name]) => !known.has(name)) && /\\[a-zA-Z]{2,}/.test(body);
    return sure && !strange ? "`" + body.replace(/\s*\n\s*/g, " ") + "`" + end : null;
  }
}
