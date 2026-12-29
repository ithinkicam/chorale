import { div } from "gpui-kit";
import { h_flex, v_flex, TextareaState, Textarea, TextView } from "gpui-base";
import { agents, spaces, hc, exec, readTextFile, layout, window } from "herdr";
import { glass, candle, scene, followReduceMotion } from "./choir-loft.js";
import { chorister, pixelGrid } from "./chorister.js";
import { stalls, seatName, boardAgent, glance, SIDEBAR_STACK, LOFT_VIEW } from "./loft-view.js";
import { stateWord } from "./pose.js";
import { findNode } from "./sidebar.js";
import { openConversation } from "./open-conversation.js";
import { findClaudeTranscript, readTail } from "./session.js";
import { parseConversation } from "./conversation.js";
import { findAgyTranscript, parseAgyConversation } from "./antigravity.js";
import { readPrompt, answer, cardHeading } from "./permission.js";
import { pressKey } from "./compose.js";

const TAIL_BYTES = 200000;
const RING = "#e0b84f";
const WOOD = "#5a3d2b";
const WOOD_TOP = "#7a5236";

const stateColour = (t, status) => status === "blocked" ? t.blocked : status === "idle" ? t.idle ?? t.muted : t[status] ?? t.dim;
const showing = () => findNode(layout(), SIDEBAR_STACK)?.active === LOFT_VIEW;

export class FullLoft {
  constructor(cx, place) {
    this.place = place;
    this.address = null;
    this.items = [];
    this.screen = [];
    this.promptMsg = null;
    this.liveState = null;
    this.box = TextareaState.new({ placeholder: "Reply to the agent", rows: 1 });
    this.box.set_auto_grow(1, 4);
    this.box.on("submit", (e, cx) => this.submit(e, cx));
    followReduceMotion(this, cx);
    cx.spawn(async cx => {
      this.home = (await exec("/bin/sh", ["-c", 'printf %s "$HOME"'])).stdout;
      let last = 0;
      for (;;) {
        const due = window()?.visible === false ? 30000 : 3000;
        if (showing() && Date.now() - last >= due) { last = Date.now(); await this.refresh(cx); }
        await cx.sleep(3000);
      }
    });
  }

  async refresh(cx) {
    const a = boardAgent(agents());
    if (a?.address !== this.address) { this.items = []; this.screen = []; this.promptMsg = null; }
    this.address = a?.address ?? null;
    if (!a) { cx.notify(); return; }
    try {
      const agy = a.app === "antigravity";
      const found = agy
        ? await findAgyTranscript({ address: a.address, home: this.home, hc, exec })
        : await findClaudeTranscript({ address: a.address, home: this.home, hc, readTextFile });
      if (found.path) {
        const tail = await readTail({ path: found.path, bytes: TAIL_BYTES, exec });
        this.items = (agy ? parseAgyConversation : parseConversation)(tail.text, { truncated: tail.truncated }).items;
      } else this.items = [];
    } catch { this.items = []; }
    if (a.status === "blocked") await this.readScreen(a.address);
    else { this.screen = []; this.promptMsg = null; }
    cx.notify();
  }

  async readScreen(address) {
    const [r, g] = await Promise.all([
      hc(["read", address]).catch(() => null),
      hc(["get", address, "--json"]).catch(() => null),
    ]);
    this.screen = r?.stdout ? r.stdout.split("\n").slice(-40) : [];
    let status = null;
    try { status = JSON.parse(g?.stdout || "{}").status ?? null; } catch {}
    this.promptMsg = status?.msg ?? null;
    this.liveState = status?.state ?? null;
  }

  choose(choice, cx) {
    if (this.answering || !this.address) return;
    const address = this.address;
    this.answering = true;
    cx.notify();
    cx.spawn(async cx => {
      await this.readScreen(address);
      await answer({ choice, status: this.liveState, rows: this.screen, keys: k => hc(["keys", address, ...k]) }).catch(() => false);
      await cx.sleep(600);
      await this.readScreen(address);
      this.answering = false;
      cx.notify();
    });
  }

  submit(e, cx) {
    if (!this.address) return;
    const text = this.box.value();
    const address = this.address;
    cx.spawn(async cx => {
      const result = await pressKey({ key: "Enter", shift: Boolean(e?.shift), text, address, hc });
      if (result.action === "newline") this.box.replace("\n");
      if (result.clear) this.box.set_value("");
      cx.notify();
    });
  }

  seat(t, a) {
    return v_flex().id(`seat-${a.address}`).w(84).flex_none().items_center().gap(3).pt(6).pb(8).rounded(8).border(2)
      .border_color(a.focused ? RING : t.surface).when(a.focused, el => el.bg(t.selected))
      .cursor_pointer().hover(s => s.bg(t.hover))
      .tooltip(`Open ${seatName(a)}`)
      .on_click(() => openConversation(a))
      .child(chorister(a.app, a.status, this.reduceMotion, 3))
      .child(div().max_w(78).truncate().text_size(12.5).font_semibold().text_color(t.foreground).child(seatName(a)))
      .child(div().text_size(12).text_color(stateColour(t, a.status)).child(stateWord(a.status)));
  }

  stall(t, s) {
    return v_flex().id(`stall-${s.id}`).flex_none().rounded(10).border(2).border_color(s.needs ? t.blocked : t.border)
      .bg(t.surface).overflow_hidden()
      .child(h_flex().px(10).py(6).gap(8).items_center().bg(t.hover)
        .child(div().flex_1().min_w(0).truncate().text_size(13.5).font_semibold().text_color(t.foreground).child(s.name))
        .when(s.needs, el => el.child(div().px(6).rounded(5).bg(t.blocked + "26").text_color(t.blocked).text_size(11.5).font_semibold().child("Needs you"))))
      .child(h_flex().flex_wrap().justify_center().gap(6).pt(10).px(4).children(s.agents.map(a => this.seat(t, a))))
      .child(div().h(14).bg(WOOD).border_t(5).border_color(WOOD_TOP));
  }

  board(t) {
    const a = agents().find(x => x.address === this.address);
    if (!a) return null;
    const { steps, reply } = glance(this.items);
    const blocked = a.status === "blocked";
    const prompt = blocked ? readPrompt(this.screen) : null;
    const choiceButton = (c, i) => div().id(`loft-choice-${i}`).w_full().px(10).py(7).rounded(7).border(i === 0 ? 2 : 1)
      .border_color(i === 0 ? t.accent : t.border).text_size(13.5).text_color(t.foreground)
      .cursor_pointer().hover(s => s.bg(t.hover))
      .when(Boolean(this.answering), el => el.opacity(0.5))
      .on_click((_e, cx) => this.choose(c, cx))
      .child(c.label);
    const question = v_flex().p(10).gap(6).rounded(8).border(1).border_color(t.blocked).bg(t.surface)
      .child(div().text_size(13.5).font_semibold().line_height("19px").text_color(t.foreground).child(cardHeading(this.promptMsg)))
      .when(Boolean(prompt), el => el.children((prompt?.choices ?? []).map(choiceButton)));
    return v_flex().flex_none().mx(10).mb(10).rounded(10).border(1).border_color(t.border).bg(t.background)
      .child(h_flex().px(12).py(8).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().flex_1().min_w(0).truncate().text_size(13.5).font_semibold().text_color(t.foreground).child(seatName(a)))
        .child(div().text_size(12).text_color(stateColour(t, a.status)).child(stateWord(a.status))))
      .child(v_flex().px(12).py(8).gap(8)
        .when(steps > 0, el => el.child(div().text_size(12.5).text_color(t.muted).child(`▸ Ran ${steps} step${steps === 1 ? "" : "s"}`)))
        .when(!blocked && Boolean(reply), el => el.child(div().max_h(80).overflow_hidden().text_size(13.5).text_color(t.foreground)
          .child(TextView.markdown(`loft-reply-${a.address}`, reply ?? ""))))
        .when(blocked, el => el.child(question))
        .child(div().rounded(8).border(1).border_color(t.input).bg(t.surface).p(4).text_size(13.5).child(Textarea.new(this.box))));
  }

  render(t, narrow) {
    const s = scene(new Date(), this.place);
    const glow = 0.35 + 0.65 * s.light.glow;
    if (narrow) return v_flex().size_full().bg(s.light.wall).items_center().pt(12).child(pixelGrid(glass(s.palette), 3).opacity(glow));
    const board = this.board(t);
    return v_flex().size_full().bg(s.light.wall)
      .child(h_flex().flex_none().justify_center().pt(12).pb(8).child(pixelGrid(glass(s.palette), 6).opacity(glow)))
      .child(v_flex().id("loft-stalls").flex_1().min_h(0).overflow_y_scrollbar().px(10).py(8).gap(12)
        .children(stalls(agents(), spaces()).map(st => this.stall(t, st))))
      .when(Boolean(board), el => el.child(board))
      .child(h_flex().flex_none().justify_center().items_end().gap(30).pt(8).pb(10).bg("#3b2a20").border_t(6).border_color(WOOD)
        .children(s.candles.map(candle)));
  }
}
