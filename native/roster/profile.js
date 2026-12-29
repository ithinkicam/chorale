import { div } from "gpui-kit";
import { h_flex, v_flex, Button } from "gpui-base";

const line = (text, color, size = 13) =>
  div().min_w(0).text_size(size).text_color(color).child(text);

const button = (id, label, t, on) =>
  Button.new(id)
    .py(8)
    .px(10)
    .rounded(6)
    .border_1()
    .border_color(t.border)
    .cursor_pointer()
    .text_size(13)
    .text_color(t.accent)
    .hover((s) => s.bg(t.hover))
    .focus((s) => s.border_color(t.accent))
    .on_click((_e, cx) => on(cx))
    .child(label);

const row = (...items) => h_flex().flex_wrap().gap(6).py(4).children(items);

// Their own words, as plain text. A blank part has no place here.
const told = ({ about, keepsake, memories }, t) =>
  v_flex()
    .gap(10)
    .pt(8)
    .when(!!about, (el) => el.child(line(about, t.foreground, 16)))
    .when(!!keepsake, (el) =>
      el.child(
        v_flex()
          .gap(2)
          .child(line("Keepsake", t.muted))
          .child(line(keepsake, t.foreground, 16)),
      ),
    )
    .when(!!memories, (el) =>
      el.child(
        v_flex()
          .gap(6)
          .child(line("Memories", t.muted))
          .children((memories ?? []).map((text) => line(text, t.foreground, 16))),
      ),
    );

const details = (person, t, { copied, on }) => {
  const { address, title, program, meaningful, terms, resume, earlier } = person;
  return v_flex()
    .gap(2)
    .mt(12)
    .pt(8)
    .border_t_1()
    .border_color(t.border)
    .child(line("Details", t.muted))
    .when(!!terms?.gender, (el) =>
      el
        .child(line("Grammatical gender", t.muted))
        .child(line(terms.gender, t.foreground)),
    )
    .child(line(program, t.foreground))
    .when(meaningful, (el) => el.child(line(title, t.foreground)))
    .child(line(address, t.muted))
    .child(line("Resume", t.muted))
    .child(line(resume ?? "No resume ID yet", t.foreground))
    .when(!!resume, (el) =>
      el.child(
        row(
          button(
            "copy-resume-" + address,
            copied === resume ? "Copied" : "Copy",
            t,
            on.copy,
          ),
        ),
      ),
    )
    .when(earlier.length > 0, (el) =>
      el
        .child(line("Earlier conversations", t.muted))
        .children(earlier.map((id) => line(id, t.foreground))),
    );
};

/** One singer's profile, with the person first and the technical part last. */
export function profile(person, t, { portrait, copied, on }) {
  const { address, name, terms, story } = person;
  return v_flex()
    .flex_none()
    .px(6)
    .py(4)
    .gap(2)
    .child(h_flex().justify_center().py(4).child(portrait))
    .child(
      div().min_w(0).text_size(20).font_semibold().text_color(t.foreground).child(name),
    )
    .when(!!terms?.pronouns, (el) => el.child(line(terms.pronouns, t.foreground, 16)))
    .when(!!story, (el) => el.child(told(story, t)))
    .child(details(person, t, { copied, on }))
    .child(row(button("close-profile-" + address, "Close", t, on.close)));
}
