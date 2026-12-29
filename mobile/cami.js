const text = (tag, words, kind) => {
  const el = document.createElement(tag);
  el.textContent = words;
  el.dir = "auto";
  if (kind) el.className = kind;
  return el;
};
const filled = (value) => typeof value === "string" && !!value.trim();
// What someone wrote about themselves, or null when there is nothing to show.
function storyFrom(value) {
  const { about, keepsake, memories } = value ?? {};
  const story = {
    ...(filled(about) ? { about } : {}),
    ...(filled(keepsake) ? { keepsake } : {}),
    ...(Array.isArray(memories) && memories.some(filled)
      ? { memories: memories.filter(filled) }
      : {}),
  };
  return Object.keys(story).length ? story : null;
}
function storyParts(story) {
  if (!story) return [];
  const { about, keepsake, memories } = story;
  const list = document.createElement("ul");
  list.className = "memories";
  list.append(...(memories ?? []).map((words) => text("li", words)));
  return [
    ...(about ? [text("p", about, "about")] : []),
    ...(keepsake ? [text("h2", "Keepsake"), text("p", keepsake, "keepsake")] : []),
    ...(memories ? [text("h2", "Memories"), list] : []),
  ];
}
const nameParts = (name, pronouns) => [
  text("p", name, "name"),
  ...(pronouns ? [text("p", pronouns, "pronouns")] : []),
];
function factList(pairs) {
  const facts = document.createElement("dl");
  for (const [term, value] of pairs)
    if (value) facts.append(text("dt", term), text("dd", value));
  return facts;
}

const pictureName = (name) =>
  Object.hasOwn(camiPictures, name ?? "") ? name : "usual";
// The last picture the Mac gave is kept here, so it shows before the Mac answers.
const pictureStore = "choraleCamiPicture";
const keptPicture = () => {
  try {
    return pictureName(localStorage.getItem(pictureStore));
  } catch {
    return "usual";
  }
};
// Her saved picture, and her portrait at the top of a page.
let camiFace, camiLink;
function wear(name) {
  cami.picture = name;
  camiFace = camiPictures[name].src;
  camiLink =
    '<a class="mine" aria-label="Your profile" href="?view=cami"><img class="avatar" alt="" draggable="false" src="' +
    camiFace +
    '"></a>';
  try {
    localStorage.setItem(pictureStore, name);
  } catch {}
  for (const img of document.querySelectorAll(".mine img, .by.Cami img"))
    img.src = camiFace;
}

// Edits wait on this device, beside the version they were made from.
const camiDraft = {
  name: "choraleCami",
  read() {
    try {
      const { version, fields } = JSON.parse(localStorage.getItem(this.name));
      const { picture, pronouns, about, keepsake, memories } = fields;
      const words = [version, pronouns, about, keepsake, ...memories];
      return words.every((w) => typeof w === "string")
        ? {
            version,
            fields: {
              // Edits from before there were pictures don't choose one.
              ...(filled(picture) ? { picture: pictureName(picture) } : {}),
              pronouns, about, keepsake, memories,
            },
          }
        : null;
    } catch {
      return null;
    }
  },
  write(edit) {
    try {
      if (edit) localStorage.setItem(this.name, JSON.stringify(edit));
      else localStorage.removeItem(this.name);
    } catch {}
  },
};
const cami = {
  profile: {},
  picture: "usual",
  version: null,
  asked: 0,
  settled: 0,
  offline: "",
  refused: false,
  notice: "",
  edit: camiDraft.read(),
  leaving: false,
  pending: false,
  from: "agents",
  paint: () => {},
};
wear(keptPicture());
const fieldsOf = ({ picture, pronouns, story }) => ({
  picture: pictureName(picture),
  pronouns: pronouns ?? "",
  about: story?.about ?? "",
  keepsake: story?.keepsake ?? "",
  memories: [...(story?.memories ?? [])],
});
const tidy = (words) => words.normalize("NFC").trim();
const profileOf = ({ picture, pronouns, about, keepsake, memories }) => ({
  picture,
  pronouns: tidy(pronouns),
  story: {
    about: tidy(about),
    keepsake: tidy(keepsake),
    memories: memories.map(tidy).filter(Boolean),
  },
});
// The Mac tidies spaces, so they don't count as a difference.
const sameWords = (fields, profile) => {
  const saved = fieldsOf(profile);
  const [mine, kept] = [{ ...saved, ...fields }, saved].map((words) =>
    JSON.stringify(profileOf(words), (_, value) =>
      typeof value === "string" ? value.replace(/\s+/g, " ") : value,
    ),
  );
  return mine === kept;
};
const stale = () =>
  !!cami.edit && cami.version !== null && cami.edit.version !== cami.version;

async function askCami(number, body) {
  const res = await fetch("api/cami", {
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
    ...(body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Chorale": "1" },
          body: JSON.stringify(body),
        }
      : {}),
  });
  if (!res.ok) throw res.status;
  const { profile, version } = await res.json();
  if (typeof version !== "string" || typeof profile !== "object" || !profile)
    throw 0;
  // A read may have started before the save that has already answered.
  if (!body && number < cami.settled) return;
  cami.settled = body ? cami.asked + 1 : number;
  const story = storyFrom(profile.story);
  const { pronouns } = profile;
  const picture = pictureName(profile.picture);
  cami.profile = {
    picture,
    ...(filled(pronouns) ? { pronouns } : {}),
    ...(story ? { story } : {}),
  };
  cami.version = version;
  cami.offline = "";
  cami.refused = false;
  wear(picture);
}
function keepEdit(edit) {
  cami.edit = edit;
  cami.leaving = false;
  camiDraft.write(edit);
}
async function loadCami() {
  const number = ++cami.asked;
  try {
    await askCami(number);
    // The save may have worked even though its answer was lost.
    if (stale() && sameWords(cami.edit.fields, cami.profile)) keepEdit(null);
  } catch (error) {
    if (number < cami.settled) return;
    cami.refused = error === 403;
    cami.offline =
      cami.refused
        ? "Access to your profile was refused (403)."
        : "Can’t read your profile from the Mac.";
  }
}
// Her picture may have been changed on another device. Her own page asks for
// itself, and the project shelf doesn't show her. Once refused, only her own
// page asks again.
async function checkPicture() {
  if (document.hidden || cami.refused || current === cami || current === projects) return;
  await loadCami();
  if (current === cami) cami.paint();
}
document.addEventListener("visibilitychange", checkPicture);
function tooLong({ pronouns, about, keepsake, memories }) {
  const over = [
    ["Pronouns", pronouns, storyLimits.pronouns],
    ["About", about, storyLimits.about],
    ["Keepsake", keepsake, storyLimits.keepsake],
    ...memories.map((m, i) => ["Memory " + (i + 1), m, storyLimits.memory]),
  ]
    .map(([name, words, most]) => [name, [...tidy(words)].length - most])
    .find(([, extra]) => extra > 0);
  return over
    ? over[0] + " is " + over[1] + " over the limit. Nothing was saved."
    : "";
}
async function saveCami() {
  const { edit } = cami;
  if (cami.pending || !edit) return;
  cami.notice = tooLong(edit.fields);
  if (cami.notice) return cami.paint();
  cami.pending = true;
  cami.notice = "Saving…";
  cami.paint();
  try {
    await askCami(++cami.asked, {
      version: edit.version,
      profile: profileOf(edit.fields),
    });
    keepEdit(null);
    cami.notice = "Saved.";
  } catch (error) {
    if (error === 409) await loadCami();
    cami.notice = !cami.edit
      ? "Saved."
      : stale()
        ? ""
        : error !== 409 && error >= 400 && error < 500
          ? "Not saved (" + error + "). Your edits are still here."
          : "Save not confirmed. Your edits are still here, so you can try again.";
  } finally {
    cami.pending = false;
    cami.paint();
    // What was saved, or the newer copy, starts at the top.
    if (current === cami && (!cami.edit || stale())) $("main").scrollTop = 0;
  }
}

function camiView() {
  document.title = "Cami · Chorale";
  app.innerHTML =
    '<header class="chat"><a class="back" aria-label="Back to ' +
    places[cami.from] +
    '" href="?view=' +
    cami.from +
    '">' +
    icon("back") +
    '<small>Back</small></a><div class="title"><h1>Cami</h1></div>' +
    aa +
    '</header><main class="profile" tabindex="0" aria-label="Your profile"></main><footer class="own"><p id="notice" role="status"></p><div class="choices"></div></footer>';
  const main = $("main"),
    notice = $("#notice"),
    choices = $(".choices");
  const portrait = () => {
    const img = new Image();
    img.className = "avatar";
    img.alt = "";
    return img;
  };
  // An unsaved choice shows on this page only.
  function pictured() {
    const name = cami.edit?.fields.picture ?? cami.picture;
    main.querySelector(":scope > .avatar").src = camiPictures[name].src;
    for (const box of main.querySelectorAll("[name=picture]"))
      box.checked = box.value === name;
  }
  function pictureChoices(fields) {
    const box = document.createElement("fieldset");
    box.append(
      text("legend", "Picture"),
      ...Object.entries(camiPictures).map(([name, { words, src }]) => {
        const label = document.createElement("label"),
          input = document.createElement("input"),
          img = new Image();
        input.type = "radio";
        input.name = "picture";
        input.value = name;
        input.onchange = () => {
          fields.picture = name;
          change();
          pictured();
        };
        img.alt = "";
        img.src = src;
        label.append(input, img, text("span", words));
        return label;
      }),
    );
    return box;
  }
  const button = (label, act, kind = "") => {
    const el = text("button", label, kind);
    el.type = "button";
    el.onclick = act;
    return el;
  };
  const grow = (el) => {
    el.style.height = "auto";
    el.style.height = el.scrollHeight + 2 + "px";
  };
  const change = () => {
    camiDraft.write(cami.edit);
    cami.notice = "";
    write(notice, "");
  };
  function field(label, value, set, lines = false) {
    const box = document.createElement("textarea");
    box.rows = lines ? 3 : 1;
    box.value = value;
    box.dir = "auto";
    box.oninput = () => {
      // Pasted line breaks become spaces where only one line is kept.
      if (!lines && /[\r\n]/.test(box.value))
        box.value = box.value.replace(/[\r\n]+/g, " ");
      set(box.value);
      change();
      grow(box);
    };
    const all = document.createElement("label");
    all.append(text("span", label), box);
    return all;
  }
  function memoryFields({ memories }) {
    const box = document.createElement("section");
    box.setAttribute("aria-label", "Memories");
    const again = (focus) => {
      change();
      fill();
      box.querySelectorAll("textarea").forEach(grow);
      box.querySelector(focus)?.focus();
    };
    const row = (words, i) => {
      const el = document.createElement("div");
      el.className = "memory";
      const remove = button("Remove", () => {
        memories.splice(i, 1);
        again("button");
      });
      remove.setAttribute("aria-label", "Remove memory " + (i + 1));
      el.append(
        field("Memory " + (i + 1), words, (value) => (memories[i] = value)),
        remove,
      );
      return el;
    };
    function fill() {
      const most = storyLimits.memories;
      box.replaceChildren(
        text("h2", "Memories"),
        memories.length < most
          ? button("Add a memory", () => {
              memories.unshift("");
              again("textarea");
            })
          : text("p", "Up to " + most + " fit here. Remove one to add another.", "hint"),
        ...memories.map(row),
      );
    }
    fill();
    return box;
  }
  const shown = (profile) => [
    ...nameParts("Cami", profile.pronouns),
    ...storyParts(profile.story),
  ];
  function form({ fields }) {
    const set = (key) => (value) => (fields[key] = value);
    return [
      pictureChoices(fields),
      field("Pronouns", fields.pronouns, set("pronouns")),
      field("About", fields.about, set("about"), true),
      field("Keepsake", fields.keepsake, set("keepsake")),
      memoryFields(fields),
      text("p", "Leave anything blank. This stays on your Mac, and singers aren’t sent it. Unsaved edits wait on this device.", "hint"),
    ];
  }
  function newer() {
    const box = document.createElement("section");
    box.className = "newer";
    box.append(
      text("h2", "Saved on another device"),
      text("p", "This is newer than the copy you started from. Your edits are below, and nothing has been replaced."),
      ...(cami.picture === cami.edit.fields.picture
        ? []
        : [text("p", "Picture: " + camiPictures[cami.picture].words)]),
      ...shown(cami.profile),
    );
    return box;
  }
  function open() {
    cami.notice = "";
    cami.leaving = false;
    cami.edit = { version: cami.version, fields: fieldsOf(cami.profile) };
    paint();
    main.scrollTop = 0;
  }
  function close() {
    keepEdit(null);
    cami.notice = "";
    paint();
  }
  function cancel() {
    if (sameWords(cami.edit.fields, cami.profile)) return close();
    cami.leaving = true;
    paint();
  }
  function actions() {
    if (!cami.edit)
      return cami.version !== null && !cami.offline
        ? [button("Edit", open, "main")]
        : [button("Try again", load, "main")];
    if (cami.leaving)
      return [
        button("Discard edits", close),
        button("Keep editing", () => {
          cami.leaving = false;
          paint();
        }, "main"),
      ];
    if (stale())
      return [
        button("Use the saved one", () => {
          cami.leaving = true;
          paint();
        }),
        button("Save mine instead", () => {
          keepEdit({ ...cami.edit, version: cami.version });
          saveCami();
        }),
      ];
    return [button("Cancel", cancel), button("Save", saveCami, "main")];
  }
  let drawn, boxes, editing;
  function paint() {
    const { edit, profile, version, offline } = cami;
    if (edit?.fields !== editing) {
      editing = edit?.fields;
      boxes = edit && form(edit);
    }
    const next = JSON.stringify([!!edit, stale(), version, offline]);
    if (next !== drawn) {
      drawn = next;
      // An answer from the Mac can arrive while Cami is typing.
      const typing = main.contains(document.activeElement)
        ? document.activeElement
        : null;
      main.replaceChildren(
        ...(offline ? [text("p", offline, "offline")] : []),
        ...(stale() ? [newer()] : []),
        portrait(),
        ...(edit
          ? boxes
          : version !== null
            ? shown(profile)
            : []),
      );
      if (typing !== main && typing?.isConnected) typing.focus();
    }
    pictured();
    main.inert = cami.pending;
    choices.inert = cami.pending;
    const chose = choices.contains(document.activeElement);
    choices.replaceChildren(...actions());
    if (chose) rest(main);
    write(
      notice,
      cami.leaving
        ? "Discard your unsaved edits?"
        : cami.notice || (stale() ? "There’s a newer copy. Which one stays?" : ""),
    );
    main.querySelectorAll("textarea").forEach(grow);
  }
  async function load() {
    await loadCami();
    if (current === cami) cami.paint();
  }
  cami.notice = cami.edit ? "Your unsaved edits are still here." : "";
  cami.leaving = false;
  cami.paint = () => main.isConnected && paint();
  onLayout = () => main.querySelectorAll("textarea").forEach(grow);
  paint();
  load();
}
