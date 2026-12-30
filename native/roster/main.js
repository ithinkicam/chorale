import { View, div, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import {
  agents,
  terminals,
  appHome,
  checking,
  exec,
  home,
  layout,
  run,
  shared,
  setShared,
  setAgentOrder,
  theme,
  watchFolder,
} from "herdr";
import * as fs from "fs/promises";
import { named, personAt, roster } from "./roster.js";
import {
  peopleKey,
  seatsKey,
  legacyKey,
  seat,
  seatOf,
  sessionWatch,
  resumeCommand,
} from "./people.js";
import { storyOf, termsOf } from "./terms.js";
import { answerRequests, requestsIn } from "./requests.js";
import { profile } from "./profile.js";
import { faceFolder, faceId, facePath, faceSvg, poses } from "./faces.js";
import { robeColour } from "./liturgical.js";
import { readConversation, findSession } from "./reader.js";
import { stopWatch, stopped } from "./stops.js";

const meaningful = ({ title, program }) =>
  title !== program && title !== "Session";
const isOpen = (profile, person) =>
  profile?.address === person.address && profile.name === person.name;

function portrait({ name, file }, size, t) {
  return file
    ? image(file).size(size).flex_none()
    : div().size(size).text_size(20).text_color(t.accent).child(name[0]);
}

const focus = ({ address }) => run("agent.focus", { terminal: address });
const summary = ({ name, terms, program, status, title }) =>
  [name, terms?.pronouns, program, status].filter(Boolean).join(" · ") +
  "\n" +
  title;

function narrowRow(person, t) {
  return h_flex()
    .id("singer-" + person.address)
    .flex_none()
    .items_center()
    .justify_center()
    .rounded(7)
    .h(46)
    .cursor_pointer()
    .tooltip(summary(person))
    .role("button")
    .accessibility_label(summary(person))
    .when(person.focused, (el) => el.bg(t.selected))
    .hover((s) => s.bg(t.hover))
    .on_click(() => focus(person))
    .child(portrait(person, 34, t));
}

function row(person, t, toggle) {
  const { address, name, terms, title, program, pose, status, focused } = person;
  const pronouns = terms?.pronouns;
  const height = pronouns ? 80 : 62;
  const color =
    pose === "waiting"
      ? t.blocked
      : pose === "done"
        ? t.done
        : pose === "working"
          ? t.accent
          : t.muted;
  return h_flex()
    .flex_none()
    .items_center()
    .rounded(7)
    .h(height)
    .when(focused, (el) => el.bg(t.selected))
    .child(
      h_flex()
        .id("portrait-" + address)
        .flex_none()
        .w(58)
        .h(height)
        .items_center()
        .justify_center()
        .rounded(7)
        .cursor_pointer()
        .tooltip(name + " profile")
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => toggle(cx))
        .child(portrait(person, 46, t)),
    )
    .child(
      v_flex()
        .id("singer-" + address)
        .flex_1()
        .min_w(0)
        .h(height)
        .pl(2)
        .pr(6)
        .justify_center()
        .gap(2)
        .rounded(7)
        .cursor_pointer()
        .tooltip(summary(person))
        .role("button")
        .accessibility_label(summary(person))
        .hover((s) => s.bg(t.hover))
        .on_click(() => focus(person))
        .child(
          h_flex()
            .items_center()
            .gap(6)
            .child(
              div()
                .flex_1()
                .min_w(0)
                .truncate()
                .text_size(16)
                .font_semibold()
                .text_color(t.foreground)
                .child(name),
            )
            .child(
              div().flex_none().text_size(13).text_color(color).child(status),
            ),
        )
        .when(!!pronouns, (el) =>
          el.child(
            div()
              .text_size(13)
              .truncate()
              .text_color(t.foreground)
              .child(pronouns),
          ),
        )
        .child(
          div()
            .text_size(13)
            .truncate()
            .text_color(t.muted)
            .child(person.meaningful ? title : program),
        ),
    );
}

export default class Roster extends View {
  init(_props, cx) {
    this.asked = new Set();
    this.failed = new Map();
    this.drawn = new Set();
    this.watch = sessionWatch({ find: findSession });
    this.stops = stopWatch({
      read: async (agent) => (await readConversation(agent))?.items,
    });
    if (!checking()) cx.spawn((cx) => this.listen(cx));
  }

  // Singers choose their own words with `chorale me`, and only this mod saves.
  async listen(cx) {
    const folder = requestsIn(home() + "/.local/share/chorale/room");
    await exec("/bin/mkdir", ["-p", "-m", "700", folder]).catch(() => {});
    for (;;) {
      try {
        await answerRequests({
          folder,
          fs,
          read: () => shared(peopleKey),
          write: (next) => setShared(peopleKey, next),
          discard: (paths) => exec("/bin/rm", ["-f", ...paths]),
        });
      } catch (error) {
        console.log("Couldn’t save a singer’s words:", error.message);
      }
      // A request can land just before the watch starts, so look again anyway.
      const change = watchFolder(folder);
      await Promise.race([change.catch(() => cx.sleep(15000)), cx.sleep(15000)]);
      change.cancel();
    }
  }

  draw(ids, cx) {
    const wanted = ids.filter((id) => !this.asked.has(id));
    if (!wanted.length) return;
    for (const id of wanted) this.asked.add(id);
    cx.spawn(async (cx) => {
      for (const id of wanted) {
        try {
          await fs.mkdir(appHome() + "/" + faceFolder, { recursive: true });
          const path = appHome() + "/" + facePath(id),
            svg = faceSvg(id);
          const old = await fs.readFile(path, "utf8").catch(() => null);
          if (old !== svg) await fs.writeFile(path, svg);
          this.drawn.add(id);
        } catch (error) {
          console.log("Couldn’t draw a portrait:", error.message);
          const failures = (this.failed.get(id) ?? 0) + 1;
          this.failed.set(id, failures);
          // Three tries, so a full disk can't loop render and write.
          if (failures < 3) this.asked.delete(id);
        }
      }
      cx.notify();
    });
  }

  render(cx) {
    const t = theme();
    const width =
      layout()?.children?.find((node) => node.id === "sidebar")?.size?.px ??
      268;
    const narrow = width < 160;
    const live = named(agents(), terminals());
    const saved = shared(peopleKey);
    let state = saved;
    if (!checking()) {
      this.watch.see(live, (task) => cx.spawn(task));
      state = seat(live, saved, {
        found: this.watch.found,
        hidden: this.watch.hidden,
        singers: shared(seatsKey),
        legacy: shared(legacyKey),
      });
      // The old keys are never written, so a failed save loses nothing.
      if (state !== saved) setShared(peopleKey, state);
    }
    const robe = robeColour();
    const wanted = [];
    if (!checking()) this.stops.see(live, (task) => cx.spawn(task));
    const now = Date.now();
    const rows = roster(live, state).rows.map((row, i) => {
      const stop = this.stops.at(row.address);
      const hidden = this.watch.hidden(row.address);
      const held = hidden ? null : seatOf(state, row.address);
      const own = hidden ? null : personAt(state, { address: row.address, app: live[i].app, name: live[i].name ?? live[i].pane_name });
      const known = own && (own !== held || held.person);
      const app =
        live[i].program?.key === "codex" ? "codex" : live[i].app;
      const person = {
        ...row,
        ...(hidden ? { name: row.program, face: null } : {}),
        terms: row.face && known ? termsOf(own) : null,
        story: row.face && known ? storyOf(own) : null,
        meaningful: meaningful(row),
        ...(stop && stopped([stop], now)
          ? { pose: "idle", status: "Out of usage" }
          : {}),
        resume: resumeCommand(
          app,
          held?.session,
          this.watch.folder(row.address),
        ),
        earlier: (held?.sessions ?? []).filter((s) => s !== held.session),
      };
      const { face, hood, pose } = person;
      if (!face || !hood) return person;
      wanted.push(...poses.map((p) => faceId(face, hood, p, robe)));
      const id = faceId(face, hood, pose, robe);
      return this.drawn.has(id) ? { ...person, file: facePath(id) } : person;
    });
    if (!checking()) this.draw(wanted, cx);
    if (!checking() && !rows.some((r) => isOpen(this.profile, r)))
      this.profile = null;
    if (!checking()) setAgentOrder(rows.map((row) => row.address));
    const list = v_flex()
      .id("chorale-list")
      .flex_1()
      .min_h(0)
      .gap(3)
      .overflow_y_scrollbar()
      .mode("hover")
      .children(rows.map((p) => (narrow ? narrowRow(p, t) : this.entry(p, t))));
    const root = v_flex()
      .size_full()
      .min_h(0)
      .px(narrow ? 2 : 8)
      .py(5);
    if (narrow) return root.child(list);
    const waiting = rows.filter((r) => r.pose === "waiting").length;
    return root
      .child(
        h_flex()
          .h(30)
          .flex_none()
          .items_center()
          .px(6)
          .gap(8)
          .text_size(14)
          .font_medium()
          .child(
            div()
              .flex_1()
              .min_w(0)
              .truncate()
              .text_color(t.accent)
              .child("Choir · " + rows.length),
          )
          .when(waiting > 0, (el) =>
            el.child(
              div()
                .flex_none()
                .text_color(t.blocked)
                .child(waiting + " waiting"),
            ),
          ),
      )
      .when(!rows.length, (el) =>
        el.child(
          div()
            .px(6)
            .text_size(13)
            .text_color(t.muted)
            .child("No agents reporting yet."),
        ),
      )
      .child(list);
  }

  entry(person, t) {
    const open = isOpen(this.profile, person);
    const toggle = (cx) => {
      if (!open) this.watch.recheck(person.address);
      this.copied = null;
      this.profile = open
        ? null
        : { address: person.address, name: person.name };
      cx.notify();
    };
    const on = {
      close: toggle,
      copy: (cx) => {
        cx.write_to_clipboard(person.resume);
        this.copied = person.resume;
        cx.notify();
      },
    };
    return v_flex()
      .flex_none()
      .child(row(person, t, toggle))
      .when(open, (el) =>
        el.child(
          profile(person, t, {
            portrait: portrait(person, 144, t),
            copied: this.copied,
            on,
          }),
        ),
      );
  }
}
