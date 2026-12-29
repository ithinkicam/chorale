import { View, div, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, hc, exec, readTextFile, theme } from "herdr";
import { parseClaudeTranscript, claudeProjectDir } from "./transcript.js";
import { spriteFor, pixels } from "./sprite.js";
import { robeColour } from "./liturgical.js";

const PIXEL = 4;
const PREVIEW = [["claude-code", "claude"], ["codex", "codex"], ["antigravity", "antigravity"]];
const TAIL_BYTES = 600000;

function chorister(app, size = PIXEL) {
  const grid = pixels(spriteFor(app), robeColour());
  return v_flex()
    .flex_none()
    .children(grid.map((row) => h_flex().children(row.map((c) => (c ? div().w(size).h(size).bg(c) : div().w(size).h(size))))));
}

async function findTranscript(home, address) {
  const got = await hc(["get", address, "--json"]);
  const info = JSON.parse(got.stdout);
  const pid = info.foreground?.pid;
  if (!pid) return { note: "no program running in the foreground" };
  const session = await readTextFile(`${home}/.claude/sessions/${pid}.json`);
  if (!session) return { note: `no Claude session file for process ${pid}` };
  const { sessionId, cwd } = JSON.parse(session);
  const path = `${home}/.claude/projects/${claudeProjectDir(cwd)}/${sessionId}.jsonl`;
  const tail = await exec("tail", ["-c", String(TAIL_BYTES), path]);
  const text = tail.code === 0 ? tail.stdout : null;
  if (!text) return { note: `session ${sessionId} has no transcript at ${path}` };
  return { path, items: parseClaudeTranscript(text) };
}

export default class ChoraleTest extends View {
  init(_props, cx) {
    this.found = new Map();
    cx.spawn(async (cx) => {
      const home = (await exec("/bin/sh", ["-c", 'printf %s "$HOME"'])).stdout;
      for (;;) {
        for (const a of agents()) {
          if (a.app !== "claude-code") {
            this.found.set(a.address, { note: `transcripts for ${a.app ?? "this agent"} aren't read yet` });
            continue;
          }
          try {
            this.found.set(a.address, await findTranscript(home, a.address));
          } catch (e) {
            this.found.set(a.address, { note: `error: ${e}` });
          }
        }
        cx.notify();
        await cx.sleep(5000);
      }
    });
  }

  render() {
    const t = theme();
    const rows = agents().map((a) => {
      const found = this.found.get(a.address);
      const recent = (found?.items ?? []).slice(-6);
      return v_flex()
        .gap(6)
        .p(10)
        .rounded(8)
        .bg(t.surface)
        .child(
          h_flex()
            .gap(10)
            .items_center()
            .child(chorister(a.app))
            .child(
              v_flex()
                .child(div().text_color(t.foreground).child(`${a.tab_name}  ·  ${a.app ?? "unknown agent"}`))
                .child(div().text_color(t.muted).child(`${a.address}, ${a.status}`))
                .child(div().text_color(t.muted).child(found?.path ? `transcript: ${found.path.split("/").pop()}` : found?.note ?? "looking…")),
            ),
        )
        .children(
          recent.map((item) =>
            item.role === "steps"
              ? div().text_color(t.muted).child(`Ran ${item.steps.length} step${item.steps.length === 1 ? "" : "s"}: ${item.steps.slice(0, 3).join(", ")}${item.steps.length > 3 ? ", …" : ""}`)
              : div()
                  .text_color(item.role === "you" ? t.accent : t.foreground)
                  .child(`${item.role === "you" ? "You" : "Agent"}: ${item.text.length > 400 ? item.text.slice(0, 400) + "…" : item.text}`),
          ),
        );
    });
    return v_flex()
      .size_full()
      .gap(10)
      .p(12)
      .bg(t.background)
      .overflow_y_scroll()
      .child(div().text_color(t.foreground).child("Chorale test: choristers and transcripts"))
      .child(
        v_flex()
          .gap(12)
          .p(12)
          .rounded(8)
          .bg(t.surface)
          .children(
            PREVIEW.map(([app, logo]) =>
              h_flex().gap(24).items_center().child(image(`icons/${logo}.svg`).w(80).h(80)).child(chorister(app, 5)).child(chorister(app, 2)),
            ),
          ),
      )
      .children(rows.length ? rows : [div().text_color(t.muted).child("No agents running.")]);
  }
}
