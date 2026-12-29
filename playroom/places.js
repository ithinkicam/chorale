// The rooms in the bar at the bottom of the phone. This is the only place the
// Playroom is named.
export const playroom = "Playroom";
export const places = { agents: "Agents", room: "Green Room", previews: playroom };

const drawings = {
  agents:
    "M12 4v11m0-10 9-2v11M3 6l9 2m-9-2v11M3 17a3 2.5 0 1 0 .1 0M12 15a3 2.5 0 1 0 .1 0M21 14a3 2.5 0 1 0 .1 0",
  room: "M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6 4V6a2 2 0 0 1 2-2ZM8 10h8m-8 4h5",
  previews: "M12 2l6 7-6 8-6-8ZM12 2v15M6 9h12M12 17c3 1-2 3 1 5",
};
export const iconFrom = (path) =>
  '<svg aria-hidden="true" class="icon" viewBox="0 0 24 24"><path d="' + path + '"/></svg>';

/** The bar. `home` leads from the page it is on back to the phone page. */
export const nav = (here, home = "") =>
  '<nav aria-label="Main">' +
  Object.entries(places)
    .map(
      ([id, label]) =>
        '<a href="' + home + (id === "previews" ? "previews/" : "?view=" + id) + '"' +
        (here === id ? ' aria-current="page"' : "") + ">" + iconFrom(drawings[id]) + label + "</a>",
    )
    .join("") +
  "</nav>";
