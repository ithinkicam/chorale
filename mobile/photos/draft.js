function photoDraft() {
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

  function add(files) {
    error = "";
    for (const file of files) {
      const problem = validatePhotoFile(file, images.length + pending);
      if (problem) {
        error = problem;
      } else {
        const started = generation;
        pending++;
        queue = queue.then(async () => {
          if (started !== generation) return;
          let result;
          try {
            result = await encodePhoto(file, (file) => URL.createObjectURL(file));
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
