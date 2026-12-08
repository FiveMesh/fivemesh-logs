import type {
  LogsDetailResult,
  LogsQueryResult,
  LogsSource,
  ViewerCapabilities,
  ViewerCloseMessage,
  ViewerOpenMessage,
} from "../shared/types";
import type { PreviewQuery } from "./advanced-query.ts";
import type { Message, Work } from "./model.ts";
import { observeImagePreviews } from "./image-preview.ts";

type NuiMessage = ViewerOpenMessage | ViewerCloseMessage;

export interface Transport {
  readonly nui?: boolean;
  ready(): void;
  /** Called with each open message, before the viewer resets. */
  opened?(payload: ViewerOpenMessage["payload"]): void;
  query(
    input: PreviewQuery,
    source: LogsSource,
    signal: AbortSignal,
  ): Promise<LogsQueryResult>;
  detail?(
    eventId: string,
    source: "local" | "hybrid",
    signal: AbortSignal,
  ): Promise<LogsDetailResult>;
  close(): void;
  reopen?(): void;
}

const sources: readonly LogsSource[] = ["local", "cloud", "hybrid"];

/** Accepts the capabilities of an open message, ignoring malformed values. */
export function readCapabilities(value: unknown): ViewerCapabilities | undefined {
  if (!value || typeof value !== "object") return undefined;
  const capabilities = value as ViewerCapabilities;
  if (
    !Array.isArray(capabilities.sources) ||
    !capabilities.sources.every((source) => sources.includes(source)) ||
    (capabilities.defaultSource !== null &&
      !capabilities.sources.includes(capabilities.defaultSource))
  )
    return undefined;
  return capabilities;
}

export function createRunner(transport: Transport) {
  return async (work: Work, signal: AbortSignal): Promise<Message | null> => {
    if (signal.aborted) return null;
    if (work.close) transport.close();
    if (work.reopen) transport.reopen?.();
    const { job } = work;
    if (!job) return null;
    if (job.kind === "detail") {
      const result = transport.detail
        ? await transport.detail(job.eventId, job.source, signal).catch(() => null)
        : null;
      return signal.aborted
        ? null
        : { _tag: "DetailFinished", key: job.key, result, at: Date.now() };
    }
    const result = await transport
      .query(job.input, job.source, signal)
      .catch(() => null);
    return signal.aborted
      ? null
      : { _tag: "Finished", key: job.key, result, at: Date.now() };
  };
}

export function observeViewer(
  transport: Transport,
  send: (message: Message) => void,
) {
  const imagePreviews = observeImagePreviews();

  function receive(event: MessageEvent) {
    const sameWindow =
      event.source === window && event.origin === location.origin;
    const gameMessage =
      transport.nui &&
      ((event.source === window.parent && window.parent !== window) ||
        (event.source === null &&
          (event.origin === "" || event.origin === "null")));
    if (!sameWindow && !gameMessage) return;
    let payload: unknown = event.data;
    if (typeof payload === "string") {
      try {
        payload = JSON.parse(payload);
      } catch {
        return;
      }
    }
    if (!payload || typeof payload !== "object" || !("type" in payload)) return;
    const message = payload as NuiMessage;
    if (
      message.type === "open" &&
      typeof message.payload?.command === "string"
    ) {
      transport.opened?.(message.payload);
      const capabilities = readCapabilities(message.payload.capabilities);
      send({
        _tag: "Opened",
        ...(capabilities && { capabilities }),
        at: Date.now(),
      });
    } else if (message.type === "close") {
      imagePreviews.close();
      send({ _tag: "Closed", at: Date.now() });
    }
  }
  function escape(event: KeyboardEvent) {
    if (
      event.key !== "Escape" ||
      event.defaultPrevented ||
      event.isComposing ||
      !document.querySelector(".shell") ||
      document.querySelector(".image-preview[open]")
    )
      return;
    event.preventDefault();
    if (document.querySelector(".range-button[aria-expanded='true']")) {
      send({ _tag: "RangeMenu", open: false, at: Date.now() });
      document.querySelector<HTMLElement>(".range-button")?.focus();
      return;
    }
    const selected =
      document.querySelector<HTMLElement>("[data-selected-id]")?.dataset
        .selectedId;
    if (selected) {
      const focused = document.activeElement;
      send({ _tag: "HideDetail", at: Date.now() });
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (
            document.activeElement !== focused &&
            document.activeElement !== document.body
          )
            return;
          document
            .querySelector<HTMLElement>(
              `[data-event-id="${CSS.escape(selected)}"]`,
            )
            ?.focus({ preventScroll: true });
        }),
      );
    } else send({ _tag: "CloseRequested", at: Date.now() });
  }
  function dismissRangeMenu(event: Event) {
    if (
      event.target instanceof Element &&
      !event.target.closest("[data-range-picker]") &&
      document.querySelector(".range-button[aria-expanded='true']")
    )
      send({ _tag: "RangeMenu", open: false, at: Date.now() });
  }
  function dismissSuggestions(event: Event) {
    if (
      !(event.target instanceof Element) ||
      event.target.closest("[data-composer]") ||
      !document.querySelector("#advanced-filter[aria-expanded='true']")
    )
      return;
    send({
      _tag: "ComposerChanged",
      action: { kind: "dismiss" },
      at: Date.now(),
    });
  }
  function keepComposerFocus(event: MouseEvent) {
    if (
      event.target instanceof Element &&
      event.target.closest("#filter-suggestions [role='option']")
    )
      event.preventDefault();
  }
  function focusComposer(event: MouseEvent) {
    if (
      event.target instanceof Element &&
      event.target.closest("[data-focus-filter]")
    ) {
      document
        .getElementById("advanced-filter")
        ?.focus({ preventScroll: true });
    }
  }
  function alignSqlHighlight() {
    const input = document.querySelector<HTMLInputElement>(
      ".sql-input #advanced-filter",
    );
    const text = input?.parentElement?.querySelector<HTMLElement>(
      ".sql-highlight > span",
    );
    if (input && text)
      text.style.transform = `translateX(${-input.scrollLeft}px)`;
  }
  function onInputScroll(event: Event) {
    if (
      event.target instanceof HTMLInputElement &&
      event.target.id === "advanced-filter"
    )
      alignSqlHighlight();
  }
  function scrollFilterChips(event: WheelEvent) {
    if (
      event.ctrlKey ||
      event.deltaX ||
      !event.deltaY ||
      !(event.target instanceof Element)
    )
      return;
    const strip = event.target.closest<HTMLElement>("[data-filter-chips]");
    if (!strip || strip.scrollWidth <= strip.clientWidth) return;
    const previous = strip.scrollLeft;
    const unit =
      event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? strip.clientWidth
          : 1;
    strip.scrollLeft += event.deltaY * unit;
    if (strip.scrollLeft !== previous) event.preventDefault();
  }

  let observer: IntersectionObserver | null = null;
  let observedSentinel: Element | null = null;
  function observeScrollEnd() {
    const root = document.getElementById("log-scroll");
    const sentinel = root?.querySelector("[data-load-more]") ?? null;
    if (sentinel === observedSentinel) return;
    observer?.disconnect();
    observedSentinel = sentinel;
    if (!root || !sentinel) return;
    observer = new IntersectionObserver(
      (entries) => {
        if (
          sentinel === observedSentinel &&
          sentinel.isConnected &&
          entries.some((entry) => entry.isIntersecting)
        ) {
          send({ _tag: "LoadMore", at: Date.now() });
        }
      },
      { root, rootMargin: "0px 0px 120px" },
    );
    observer.observe(sentinel);
  }
  const viewerObserver = new MutationObserver((changes) => {
    observeScrollEnd();
    alignSqlHighlight();
    for (const { target, attributeName } of changes) {
      if (!(target instanceof HTMLElement)) continue;
      if (attributeName === "data-search-version") target.scrollTop = 0;
      if (
        attributeName === "aria-activedescendant" &&
        target.id === "advanced-filter"
      ) {
        const activeId = target.getAttribute("aria-activedescendant");
        const option = activeId ? document.getElementById(activeId) : null;
        const menu = option?.parentElement;
        if (!option || !menu) continue;
        if (option.offsetTop < menu.scrollTop)
          menu.scrollTop = option.offsetTop;
        const bottom = option.offsetTop + option.offsetHeight;
        if (bottom > menu.scrollTop + menu.clientHeight)
          menu.scrollTop = bottom - menu.clientHeight;
      }
    }
  });
  viewerObserver.observe(document.body, {
    childList: true,
    subtree: true,
    attributeFilter: ["aria-activedescendant", "data-search-version"],
  });
  window.addEventListener("message", receive);
  document.addEventListener("keydown", escape);
  document.addEventListener("pointerdown", dismissSuggestions);
  document.addEventListener("pointerdown", dismissRangeMenu);
  document.addEventListener("focusin", dismissRangeMenu);
  document.addEventListener("focusin", dismissSuggestions);
  document.addEventListener("mousedown", keepComposerFocus);
  document.addEventListener("click", focusComposer, true);
  document.addEventListener("scroll", onInputScroll, true);
  document.addEventListener("wheel", scrollFilterChips, { passive: false });
  transport.ready();
  return () => {
    imagePreviews.dispose();
    observer?.disconnect();
    viewerObserver.disconnect();
    window.removeEventListener("message", receive);
    document.removeEventListener("keydown", escape);
    document.removeEventListener("pointerdown", dismissSuggestions);
    document.removeEventListener("pointerdown", dismissRangeMenu);
    document.removeEventListener("focusin", dismissRangeMenu);
    document.removeEventListener("focusin", dismissSuggestions);
    document.removeEventListener("mousedown", keepComposerFocus);
    document.removeEventListener("click", focusComposer, true);
    document.removeEventListener("scroll", onInputScroll, true);
    document.removeEventListener("wheel", scrollFilterChips);
  };
}
