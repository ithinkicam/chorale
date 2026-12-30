// Translate only known phone addresses. Never forward an arbitrary query or destination.
export function webEntry(url) {
  const [path, search] = url.split("?", 2);
  if (!["/", "/chorale", "/chorale/"].includes(path)) return;
  const query = new URLSearchParams(search);
  if (query.has("classic")) return;
  const home = "/chorale/react/";
  switch (query.get("view")) {
    case null:
    case "agents":
      return home;
    case "cami":
      return home + "me";
    case "room":
      return home + "room";
    case "projects": {
      const id = query.get("project");
      return home + "projects" + (id && /^[a-z0-9][a-z0-9-]{0,63}$/.test(id) ? "?project=" + id : "");
    }
    case "live":
    case "profile": {
      const agent = query.get("agent");
      if (!query.has("agent")) return home + "?view=" + query.get("view");
      if (!agent || !/^([\w.-]+\/)?t[0-9a-z]+$/.test(agent)) return;
      return home + "?view=" + query.get("view") + "&agent=" + encodeURIComponent(agent) + (query.get("view") === "profile" ? "&profile=true" : "");
    }
  }
}
