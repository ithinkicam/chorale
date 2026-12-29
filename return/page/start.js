export const projectLink = (id) => "?view=projects" + (id ? "&project=" + encodeURIComponent(id) : "");

/** What goes in the message box to talk about a project. The command is left out for an id a shell could misread. */
export function projectWords({ id, title }) {
  return [
    "I’d like to talk about “" + title.replace(/\s+/g, " ").trim() + "”.",
    "The project: " + projectLink(id),
    ...(/^[a-z0-9][\w-]*$/i.test(id) ? ["Notes in its margins: chorale margins " + id] : []),
  ].join("\n") + "\n\n";
}
