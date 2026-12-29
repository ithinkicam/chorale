import { test } from "node:test";
import assert from "node:assert/strict";
import "../../../vendor/marked/marked.umd.js";
import { spokenParts } from "../../../shared/conversation/aloud.js";
import { plainer } from "../../../shared/conversation/plainer.js";

const { marked } = globalThis;
/** The words a reader sees, as the phone finds them. Code keeps its ticks. */
const shown = (text) => {
  const words = (all) => all.map((t) => (t.type === "codespan" ? "`" + t.text + "`" : t.type === "code" ? "```" + t.text + "```" : t.type === "escape" ? t.text : t.tokens ? words(t.tokens) : (t.raw ?? ""))).join("");
  return words(marked.lexer(plainer(text)));
};
const shows = (all) => {
  for (const [from, to] of all) assert.equal(shown(from), to, from);
};
const stays = (all) => {
  for (const text of all) assert.equal(plainer(text), text);
};
const said = (text) => spokenParts(marked.lexer(plainer(text, true))).join(" ");

test("Everyday math is written in plain characters", () => {
  shows([
    ["So $x^2$, $a_1$ and $y$.", "So x², a₁ and y."],
    ["$E = mc^2$, $a^2+b^2=c^2$, $x^{10}$, $x^{-1}$, $x^{n+1}$, $x_{ij}$, $x_1^2$", "E = mc², a² + b² = c², x¹⁰, x⁻¹, xⁿ⁺¹, xᵢⱼ, x₁²"],
    ["\\( \\frac{1}{2} \\) and \\(2\\frac{3}{4}\\)", "½ and 2¾"],
    ["$\\alpha \\leq \\beta$, $\\Delta x \\approx 0$, $A \\cup B$, $x \\in \\mathbb{R}$, $n \\to \\infty$", "α ≤ β, Δx ≈ 0, A ∪ B, x ∈ ℝ, n → ∞"],
    ["$3 \\times 4 = 12$, $90^\\circ$, $f(x) = 2x$, $f'(x)$, $n!$, $-x = 3$", "3 × 4 = 12, 90°, f(x) = 2x, f′(x), n!, −x = 3"],
    ["$\\sin^2 x + \\cos^2 x = 1$, $\\log_2 n$, $\\ln(x)$", "sin² x + cos² x = 1, log₂ n, ln(x)"],
    ["$v = \\frac{d}{t} \\text{ in miles}$, $|x| < 3$", "v = d/t in miles, |x| < 3"],
    ["Then\n\n$$\nE = mc^2\n$$\n\nand \\[ x^2 = 4 \\]", "Then\n\nE = mc²\n\nand x² = 4"],
    ["> $$\n> x = 3\n> $$", "x = 3"],
    ["$\\rightarrow$, $P(A|B) = 1$, $10\\%$, $1{,}000$, $x = 1,000$, $90°$, $x^2.$", "→, P(A|B) = 1, 10%, 1,000, x = 1,000, 90°, x²."],
    ["$\\{1, 2\\}$, $(a+b)(c+d)$, $\\frac{dy}{dx}$, $5\\,\\mathrm{km}$", "{1, 2}, (a + b)(c + d), dy/dx, 5 km"],
    ["$x != 2$, $n >= 1$, $n<=1$, $n! = 120$, $x<-1$, $a = -b$", "x ≠ 2, n ≥ 1, n ≤ 1, n! = 120, x < −1, a = −b"],
    ["$x = 3,14$, $f(1,2)$, $3^2\\frac{1}{2}$", "x = 3,14, f(1,2), 3²(½)"],
    ["$x^2 + [a](b)$", "x² + [a](b)"],
    ["**$x^2$** and $x$-axis", "x² and x-axis"],
  ]);
});

test("Math with a footnote straight after it, or bold words straight before it, is still math", () => {
  shows([
    ["So $x^2$[^1] and $$a_1$$[^Note].\n\n[^1]: One.\n[^note]: Two.", "So x²[1] and a₁[2].\n\n[1] One.\n\n[2] Two."],
    ["**Now:**$x^2$ and **Then:**\\(a_1\\)", "Now: x² and Then: a₁"],
    ["**Now:**$\\sum_{i=1}^{n} i^2$ and **Now:**`x`", "Now:`\\sum_{i=1}^{n} i^2` and Now:`x`"],
  ]);
  assert.equal(said("So $x^2$[^1] is.\n\n[^1]: One."), "So x squared is. Note 1: One.");
  // Without a note of that name, it may be a pattern.
  stays(["$i[a-z]$", "$i$[a-z]", "$i$[^a-z]", "$x^2$[^1]", "$x$[1]"]);
  assert.equal(shown("$i$[^a-z] and x[^1]\n\n[^1]: One."), "$i$[^a-z] and x[1]\n\n[1] One.");
});

test("A fraction or a root keeps the brackets it needs", () => {
  shows([
    ["$\\frac{a+b}{c}$, $\\frac{a}{b+c}$, $\\frac{1}{2a}$, $\\frac{2a}{b}$", "(a + b)/c, a/(b + c), 1/(2a), 2a/b"],
    ["$3\\frac{5}{7}$, $\\frac{a}{b}c$, $\\frac{a}{b}+c$, $-\\frac{a}{b}$", "3(5/7), (a/b)c, a/b + c, −a/b"],
    ["$\\frac{\\frac{a}{b}}{c}$, $\\frac{a}{b}/c$", "(a/b)/c, (a/b)/c"],
    ["$\\sqrt{2}$, $\\sqrt{x+1}$, $\\sqrt{x^2}$, $\\sqrt{2}x$, $\\sqrt[3]{x}$, $\\sqrt{2x}$", "√2, √(x + 1), √(x²), (√2)x, ∛x, √(2x)"],
    ["$x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$", "x = (−b ± √(b² − 4ac))/(2a)"],
    ["$\\left(\\frac{a}{b}\\right)^2$", "(a/b)²"],
  ]);
});

test("Math too hard to write in a line is shown whole, as code", () => {
  shows([
    ["See $\\sum_{i=1}^{n} i^2$ now", "See `\\sum_{i=1}^{n} i^2` now"],
    ["$x^{y^2}$, $x^{ab/c}$, $\\hat{x}$, $x^\\alpha$", "`x^{y^2}`, `x^{ab/c}`, `\\hat{x}`, `x^\\alpha`"],
    ["$\\frac{a}{b}^2$, $x^23$, ${a+b}^2$, $\\sqrt{x$", "`\\frac{a}{b}^2`, `x^23`, `{a+b}^2`, `\\sqrt{x`"],
    ["$$\n\\begin{aligned}\na &= 1 \\\\\nb &= 2\n\\end{aligned}\n$$", "```\\begin{aligned}\na &= 1 \\\\\nb &= 2\n\\end{aligned}```"],
    ["$$\\int_0^1 x\\,dx$$", "`\\int_0^1 x\\,dx`"],
  ]);
});

test("Money, shells, paths, patterns and code never turn into math", () => {
  stays([
    "$5 and $10", "It costs $5.", "US$20, A$5 and 3$", "from $5-$10, or $1.50 (was $2)", "$5 or 10$", "between $5$ and $10$", "$5k-6k$ a year", "$20-30$", "$100 + $50 = $150",
    "$HOME and $PATH", "$HOME/bin:$PATH", "$HOME$", "set $FOO=1 and $BAR=2", "echo $$ then $$", "$a and $b", "for $i in $list", "$1, $2 and $@", "C:\\Users\\wren and $x", "$C:\\Users\\wren$",
    "/^a$/ or /^b$/", "^$|^#$", "$('.a') and $(\"b\")$", "$a.b.c$", "$src/lib$", "~/a_1/$x/b_2$", "`$x^2$`", "```\n$$\nx^2\n$$\n```", "https://a.test/$x^2$", "\\$x^2\\$",
    "\\(see below\\) and \\[1\\]", "\\(foo_bar\\)", "\\(a\\)", "| $a | b^2$ |", "$i$(date)", "${FOO}s^2$", "[a-z]$x^2$", "$FOO=1$", "$10^foo$", "$x$.ajax", "$i[a-z]$", "$(ls)$", "$+$", "$|$", "$x \\% 2$", "$x is y$", "$the cat = dog$", "$snake_case$", "$x^2", "a $ b ^ c $ d", "$x\n\n= 2$", "$$x^2\n\n= 3$$",
    "$$ or /: $$", "$$ < 5$$", "PID=1$$ = x$$", "$x+[a-z]$", "$i:[0-9]$", "$(ls -l) = 5$", "$3m = 5$", "$n!=120$", "$a == b$", "$f(x) => y$", "$p->x$", "$i++$", "$a--b$", "$a << 2$", "$5c+6c$", "$ls x=1$", "$a|b$", "$x/a|b$", "5$$x$$2", "$price=5$",
  ]);
});

test("Math is read aloud in words", () => {
  for (const [from, to] of [
    ["$x^2$ and $x^3$", "x squared and x cubed"],
    ["\\(\\frac{1}{2}\\), $\\frac{2}{3}$, $\\frac{a}{b}$", "one half, two thirds, a over b"],
    ["$E = mc^2$", "E equals m c squared"],
    ["$x^{n+1}$, $x^{-1}$, $a_1$", "x to the power open bracket n plus 1 close bracket, x to the power minus 1, a sub 1"],
    ["$\\sqrt{2}$, $\\sqrt[3]{x}$", "the square root of 2, the cube root of x"],
    ["$\\alpha \\leq 3 \\times y$", "alpha is at most 3 times y"],
    ["$f(x) + 1 = 2x$, $f(x+1)$", "f of x plus 1 equals 2 x, f of open bracket x plus 1 close bracket"],
    ["$\\frac{a+b}{c}$", "open bracket a plus b close bracket over c"],
    ["$\\sin^2 x$, $\\log_2 n$, $90^\\circ$, $n!$", "sine squared x, log base 2 of n, 90 degrees, n factorial"],
    ["$a_{n-1} + 2$, $x_{max}$", "a sub open bracket n minus 1 close bracket plus 2, x sub max"],
    ["$P(A|B)$, $\\{1, 2\\}$, $\\frac{dy}{dx}$, $10\\%$, $a \\to b$", "P of A given B, the set 1, 2, d y over d x, 10 percent, a to b"],
    ["$f(x)^2$, $\\sin(x)^2$, $f(x)_1$, $f(x^2)$", "f of open bracket x close bracket squared, sine of open bracket x close bracket squared, f of open bracket x close bracket sub 1, f of x squared"],
    ["$f((x)^2)$", "f of open bracket open bracket x close bracket squared close bracket"],
    ["$2^{n-1}$, $2^n - 1$", "2 to the power open bracket n minus 1 close bracket, 2 to the power n minus 1"],
    ["$a_{ij}$, $a_i j$, $x != 2$", "a sub open bracket i j close bracket, a sub i j, x is not 2"],
    ["$3^2\\frac{1}{2}$, $3\\frac{1}{2}$", "3 squared open bracket one half close bracket, 3 and one half"],
    ["It costs $5 and $10.", "It costs $5 and $10."],
  ])
    assert.equal(said(from), to, from);
});
