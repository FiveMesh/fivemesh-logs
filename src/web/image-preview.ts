export function observeImagePreviews() {
  let preview: HTMLDialogElement | null = null;

  function close() {
    preview?.close();
  }

  function open(event: MouseEvent) {
    if (!(event.target instanceof Element) || preview) return;
    const opener = event.target.closest<HTMLButtonElement>(
      "button[data-image-url]",
    );
    const url = opener?.dataset.imageUrl;
    if (!opener || !url) return;

    const dialog = document.createElement("dialog");
    const path = opener.dataset.imagePath ?? "Event image";
    dialog.className = "image-preview";
    dialog.setAttribute("aria-label", path);
    dialog.addEventListener("click", (click) => {
      if (click.target === dialog) dialog.close();
    });
    dialog.addEventListener(
      "close",
      () => {
        dialog.remove();
        preview = null;
        if (opener.isConnected) opener.focus({ preventScroll: true });
      },
      { once: true },
    );

    const image = document.createElement("img");
    image.alt = path;
    image.referrerPolicy = "no-referrer";
    image.addEventListener(
      "error",
      () => {
        const notice = document.createElement("p");
        notice.setAttribute("role", "status");
        notice.textContent = "The image could not be loaded.";
        image.replaceWith(notice);
      },
      { once: true },
    );
    dialog.append(image);
    document.body.append(dialog);
    preview = dialog;
    dialog.showModal();
    image.src = url;
  }

  document.addEventListener("click", open);
  return {
    close,
    dispose() {
      close();
      document.removeEventListener("click", open);
    },
  };
}
