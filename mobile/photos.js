function photoDraft() {
  const MAX = 3,
    MAX_SOURCE = 20e6,
    MAX_OUTPUT = 2.5e6,
    MAX_EDGE = 2048;
  let images = [],
    pending = 0,
    error = "",
    generation = 0,
    queue = Promise.resolve(),
    tray,
    onChange = () => {};

  function render() {
    tray?.replaceChildren(
      ...images.map((url, i) => {
        const button = document.createElement("button");
        button.type = "button";
        button.setAttribute("aria-label", "Remove image " + (i + 1));
        const img = new Image();
        img.alt = "";
        img.src = url;
        button.append(img, "×");
        button.onclick = () => {
          images.splice(i, 1);
          error = "";
          changed();
        };
        return button;
      }),
    );
  }

  function changed() {
    render();
    onChange();
  }

  async function convert(file) {
    const url = URL.createObjectURL(file);
    try {
      const source = new Image();
      source.src = url;
      await source.decode();
      const { naturalWidth: width, naturalHeight: height } = source;
      if (!width || !height) throw new Error("Empty image");
      const canvas = document.createElement("canvas");
      for (
        let edge = Math.min(MAX_EDGE, Math.max(width, height));
        edge > 0;
        edge = Math.floor(edge * 0.8)
      ) {
        const scale = Math.min(1, edge / Math.max(width, height));
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        const context = canvas.getContext("2d");
        context.fillStyle = "white";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(source, 0, 0, canvas.width, canvas.height);
        const result = canvas.toDataURL("image/jpeg", 0.9);
        if (!result.startsWith("data:image/jpeg;base64,")) break;
        const base64 = result.slice(result.indexOf(",") + 1);
        const bytes =
          (base64.length * 3) / 4 - (base64.match(/=*$/)[0].length || 0);
        if (bytes <= MAX_OUTPUT) return result;
        if (edge <= 256) break;
      }
      throw new Error("Could not encode image");
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function add(files) {
    error = "";
    for (const file of files) {
      if (file.type && !file.type.startsWith("image/")) {
        error = "Only images can be attached.";
      } else if (file.size > MAX_SOURCE) {
        error = "Each photo must be 20 MB or smaller.";
      } else if (images.length + pending >= MAX) {
        error = "You can attach up to 3 photos.";
      } else {
        const started = generation;
        pending++;
        queue = queue.then(async () => {
          if (started !== generation) return;
          let result;
          try {
            result = await convert(file);
          } catch {}
          if (started !== generation) return;
          pending--;
          if (result) images.push(result);
          else error = "A photo could not be read.";
          changed();
        });
      }
    }
    changed();
  }

  return {
    mount(button, input, trayNode, listener) {
      tray = trayNode;
      onChange = listener || (() => {});
      input.type = "file";
      input.multiple = true;
      input.accept = "image/*";
      input.hidden = true;
      button.onclick = () => input.click();
      input.onchange = () => {
        const files = [...input.files];
        input.value = "";
        if (files.length) add(files);
      };
      const box = button.closest("footer")?.querySelector("textarea");
      if (box)
        box.onpaste = (event) => {
          const files = [...(event.clipboardData?.files || [])].filter((file) =>
            file.type.startsWith("image/"),
          );
          if (!files.length) return;
          event.preventDefault();
          if (button.hidden || button.disabled) return;
          add(files);
        };
      render();
    },
    restore(list) {
      images = [...list];
      error = "";
      changed();
    },
    clear() {
      generation++;
      queue = Promise.resolve();
      images = [];
      pending = 0;
      error = "";
      changed();
    },
    get images() {
      return [...images];
    },
    get loading() {
      return pending > 0;
    },
    get error() {
      return error;
    },
  };
}
