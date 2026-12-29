import { View, div } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle, TextareaState, Textarea, TextView } from "gpui-base";
import { agents, hc, exec, readTextFile, watchFolder, theme, props, run, focused, shared, setShared } from "herdr";
import { STACK, CHAT, TERMINAL, followAgent, viewOf, views, setView } from "./view-toggle.js";
import { toggleControl } from "./toggle-control.js";
import { findClaudeTranscript, readTail } from "./session.js";
import { parseConversation } from "./conversation.js";
import { findAgyTranscript, parseAgyConversation } from "./antigravity.js";
import { header, waitingCard, stepsLine } from "./model.js";
import { pressKey } from "./compose.js";
import { readPrompt, answer, cardHeading } from "./permission.js";
import { spriteFor, pixels } from "./sprite.js";
import { robeColour } from "./liturgical.js";

const TAIL_BYTES = 600000;
const TEXT = 15;

function chorister(app, size) {
  const grid = pixels(spriteFor(app), robeColour());
  return v_flex().flex_none()
    .children(grid.map((row) => h_flex().children(row.map((c) => (c ? div().w(size).h(size).bg(c) : div().w(size).h(size))))));
}

function button(t, id, label, onClick) {
  return div().id(id).flex_none().px(10).py(4).rounded(6).border(1).border_color(t.border)
    .text_color(t.foreground).cursor_pointer().hover((s) => s.bg(t.hover))
    .on_click(onClick).child(label);
}

export default class Conversation extends View {
  init(_props, cx) {
    this.fixed = props()?.terminal ?? null;
    this.terminal = this.fixed;
    this.selected = null;
    this.items = [];
    this.truncated = false;
    this.note = null;
    this.path = null;
    this.screen = [];
    this.opened = new Set();
    this.scroll = ScrollHandle.new();
    this.box = TextareaState.new({ placeholder: "Reply to the agent", rows: 2 });
    this.box.set_auto_grow(2, 8);
    this.box.on("submit", (e, cx) => this.submit(e, cx));

    cx.spawn(async (cx) => {
      this.home = (await exec("/bin/sh", ["-c", 'printf %s "$HOME"'])).stdout;
      for (;;) {
        await this.refresh(cx);
        const dir = this.path ? this.path.slice(0, this.path.lastIndexOf("/")) : `${this.home}/.claude/sessions`;
        this.watch = watchFolder(dir);
        try {
          await this.watch;
        } catch {
          await cx.sleep(3000);
        }
      }
    });

    if (!this.fixed) {
      cx.spawn(async (cx) => {
        for (;;) {
          this.follow(cx);
          await cx.sleep(300);
        }
      });
    }

    cx.spawn(async (cx) => {
      for (;;) {
        if (this.agent()?.status === "blocked") {
          await this.readScreen();
          cx.notify();
        }
        await cx.sleep(2000);
      }
    });
  }

  follow(cx) {
    const next = followAgent({ focused: focused(), agents: agents(), previous: this.terminal });
    if (next !== this.terminal) {
      this.terminal = next;
      this.items = [];
      this.truncated = false;
      this.screen = [];
      this.opened = new Set();
      this.path = null;
      this.watch?.cancel();
      cx.notify();
    }
    const want = viewOf(views(shared), next) === "chat" ? CHAT : TERMINAL;
    if (want !== this.selected) {
      run("layout.select", { stack: STACK, child: want });
      this.selected = want;
    }
  }

  agent() {
    return agents().find((a) => a.address === this.terminal) ?? null;
  }

  atEnd() {
    const o = this.scroll.offset();
    const v = this.scroll.viewport_size();
    const c = this.scroll.content_size();
    return c.height === 0 || o.y + v.height >= c.height - 1;
  }

  async refresh(cx) {
    if (!this.terminal) {
      this.items = [];
      this.note = "There's no agent in this tab.";
      cx.notify();
      return;
    }
    const stick = this.atEnd();
    try {
      const agy = this.agent()?.app === "antigravity";
      const found = agy
        ? await findAgyTranscript({ address: this.terminal, home: this.home, hc, exec })
        : await findClaudeTranscript({ address: this.terminal, home: this.home, hc, readTextFile });
      if (found.note) {
        this.note = found.note;
        this.path = null;
      } else {
        this.path = found.path;
        const tail = await readTail({ path: found.path, bytes: TAIL_BYTES, exec });
        const parsed = (agy ? parseAgyConversation : parseConversation)(tail.text, { truncated: tail.truncated });
        this.items = parsed.items;
        this.truncated = parsed.truncated;
        this.note = null;
      }
    } catch (e) {
      this.note = `The conversation couldn't be read: ${e}`;
    }
    cx.notify();
    if (stick && this.items.length) this.scroll.scroll_to_item(this.items.length + (this.truncated ? 0 : -1));
  }

  async readScreen() {
    const [r, g] = await Promise.all([
      hc(["read", this.terminal]).catch(() => null),
      hc(["get", this.terminal, "--json"]).catch(() => null),
    ]);
    this.screen = r?.stdout ? r.stdout.split("\n").slice(-40) : [];
    let status = null;
    try {
      status = JSON.parse(g?.stdout || "{}").status ?? null;
    } catch {
      status = null;
    }
    this.promptMsg = status?.msg ?? null;
    this.liveState = status?.state ?? null;
  }

  choose(choice, cx) {
    if (this.answering) return;
    this.answering = true;
    cx.notify();
    cx.spawn(async (cx) => {
      await this.readScreen();
      await answer({
        choice,
        status: this.liveState,
        rows: this.screen,
        keys: (k) => hc(["keys", this.terminal, ...k]),
      }).catch(() => false);
      await cx.sleep(600);
      await this.readScreen();
      this.answering = false;
      cx.notify();
    });
  }

  submit(e, cx) {
    const text = this.box.value();
    cx.spawn(async (cx) => {
      const result = await pressKey({ key: "Enter", shift: Boolean(e?.shift), text, address: this.terminal, hc });
      if (result.action === "newline") this.box.replace("\n");
      if (result.clear) this.box.set_value("");
      cx.notify();
    });
  }

  showTerminal() {
    if (!this.terminal) return;
    if (this.fixed) {
      run("terminal.peek", { terminal: this.terminal });
      return;
    }
    setView({ address: this.terminal, view: "terminal", shared, setShared, run });
    this.selected = TERMINAL;
    run("pane.focus", { terminal: this.terminal });
  }

  item(t, it, i) {
    if (it.role === "you") {
      return h_flex().gap(10).items_start()
        .child(div().w(4).flex_none().self_stretch().rounded(2).bg(t.accent))
        .child(v_flex().flex_1().min_w(0).gap(2)
          .child(div().text_size(12).font_semibold().text_color(t.accent).child("You"))
          .child(div().text_size(TEXT).text_color(t.foreground).child(it.text)));
    }
    if (it.role === "agent") {
      return v_flex().gap(4)
        .child(div().text_size(TEXT).text_color(t.foreground).child(TextView.markdown(`reply-${i}`, it.text)))
        .when(Boolean(it.interrupted), (el) => el.child(div().text_size(12).text_color(t.muted).child("Interrupted")));
    }
    const open = this.opened.has(i);
    return v_flex().gap(4)
      .child(div().id(`steps-${i}`).text_size(13).text_color(t.muted).cursor_pointer().hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => {
          if (open) this.opened.delete(i);
          else this.opened.add(i);
          cx.notify();
        })
        .child(`${open ? "▾" : "▸"} ${stepsLine(it.steps)}`))
      .when(open, (el) => el.children(it.steps.map((s) => v_flex().pl(18).gap(2)
        .child(div().text_size(13).text_color(t.foreground).child(s.description))
        .when(Boolean(s.result), (r) => r.child(div().text_size(12).text_color(t.dim).child(s.result))))));
  }

  render() {
    const t = theme();
    const a = this.agent();
    const title = (a?.title ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim();
    const h = header({ name: title || a?.tab_name || this.terminal || "Agent", status: a?.status ?? "idle" });
    const card = waitingCard({ status: a?.status, rows: this.screen });

    const top = h_flex().flex_none().gap(10).px(16).py(10).items_center().border_b(1).border_color(t.border)
      .child(chorister(a?.app, 2))
      .child(v_flex().flex_1().min_w(0)
        .child(div().text_size(TEXT).font_semibold().truncate().text_color(t.foreground).child(h.name))
        .child(div().text_size(12).text_color(a?.status === "blocked" ? t.blocked : t.muted).child(h.status ?? "")))
      .child(this.fixed
        ? button(t, "show-terminal", "Terminal", () => this.showTerminal())
        : toggleControl(t, "view-toggle", "chat", (view) => view === "terminal" && this.showTerminal()));

    const body = this.note
      ? [div().text_size(TEXT).text_color(t.muted).child(this.note)]
      : [
          ...(this.truncated ? [div().text_size(12).text_color(t.dim).child("Earlier messages aren't shown.")] : []),
          ...this.items.map((it, i) => this.item(t, it, i)),
        ];

    const list = v_flex().id("conversation").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll)
      .px(20).py(16).gap(16).children(body);

    const prompt = card ? readPrompt(this.screen) : null;
    const choiceButton = (c, i) => div().id(`choice-${i}`).w_full().px(14).py(10).rounded(8).border(1)
      .border_color(i === 0 ? t.accent : t.border).text_size(TEXT).text_color(t.foreground)
      .cursor_pointer().hover((s) => s.bg(t.hover))
      .when(Boolean(this.answering), (el) => el.opacity(0.5))
      .on_click((_e, cx) => this.choose(c, cx))
      .child(c.label);
    const waiting = card
      ? v_flex().flex_none().mx(16).mb(8).p(12).gap(8).rounded(8).border(1).border_color(t.blocked).bg(t.surface)
        .child(h_flex().items_center().gap(10)
          .child(div().flex_1().min_w(0).text_size(TEXT).font_semibold().text_color(t.blocked).child(cardHeading(this.promptMsg)))
          .child(button(t, "go-to-terminal", "Go to terminal", () => this.showTerminal())))
        .when(Boolean(prompt), (el) => el.children(prompt.choices.map(choiceButton)))
        .when(!prompt, (el) => el.child(v_flex().children(card.lines.map((l) => div().text_size(12).text_color(t.foreground).child(l)))))
      : null;

    const compose = div().flex_none().px(16).pb(14).pt(6)
      .child(div().rounded(8).border(1).border_color(t.input).bg(t.background).p(6).text_size(TEXT).child(Textarea.new(this.box)));

    return v_flex().size_full().bg(t.background)
      .child(top)
      .child(list)
      .when(Boolean(waiting), (el) => el.child(waiting))
      .child(compose);
  }
}
