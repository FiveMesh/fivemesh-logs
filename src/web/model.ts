import type {
  LogsDetailResult,
  LogsQueryResult,
  LogsQuerySuccess,
  LogsSource,
  ViewerCapabilities,
} from "../shared/types";
import type { PreviewQuery } from "./advanced-query.ts";
import {
  commitEntry,
  initialComposer,
  makeFilter,
  updateComposer,
  type Composer,
  type ComposerAction,
  type SearchContext,
} from "./composer.ts";
import {
  defaultPreferences,
  type Column,
  type PageName,
  type Preferences,
} from "./preferences.ts";
import {
  DEFAULT_LOOKBACK_MINUTES,
  newestFirst,
  type PreviewLog,
} from "./preview-log.ts";

export const timeRanges = [
  [15, "Last 15 minutes"],
  [60, "Last hour"],
  [180, "Last 3 hours"],
  [360, "Last 6 hours"],
  [720, "Last 12 hours"],
  [1_440, "Last 24 hours"],
  [4_320, "Last 3 days"],
  [10_080, "Last 7 days"],
] as const;
/** Short form shown on the closed picker. */
export const rangeShortLabels: Record<Lookback, string> = {
  15: "15m", 60: "1h", 180: "3h", 360: "6h", 720: "12h", 1_440: "24h", 4_320: "3d", 10_080: "7d",
};
type Lookback = (typeof timeRanges)[number][0];
export function isLookback(value: number): value is Lookback {
  return timeRanges.some(([minutes]) => minutes === value);
}
const BATCH_SIZE = 20;

type Query = { kind: "query" | "append"; input: PreviewQuery; source: LogsSource };
type DetailRequest = { kind: "detail"; eventId: string; source: "local" | "hybrid" };
export type Job = (Query | DetailRequest) & { key: number };

/** Older SDKs and the browser preview only offer Cloud. */
export const cloudOnly: ViewerCapabilities = {
  offline: false,
  defaultSource: "cloud",
  sources: ["cloud"],
  local: null,
};

export const sourceLabels: Record<LogsSource, string> = {
  hybrid: "Hybrid",
  local: "Local server",
  cloud: "FiveMesh Cloud",
};

/** The widest range the selected source can serve. Local is bounded by its retention. */
export function maxLookback(model: Pick<Model, "source" | "capabilities">): number {
  return model.source === "local"
    ? Math.max(model.capabilities.local?.maxAgeMinutes ?? Infinity, timeRanges[0][0])
    : Infinity;
}

/** Time ranges the selected source can serve. */
export function availableRanges(model: Pick<Model, "source" | "capabilities">) {
  const maximum = maxLookback(model);
  return timeRanges.filter(([minutes]) => minutes <= maximum);
}

function clampLookback(model: Model): Model {
  const ranges = availableRanges(model);
  if (ranges.some(([minutes]) => minutes === model.lookback)) return model;
  return { ...model, lookback: ranges[ranges.length - 1]![0] };
}

export type DetailState =
  | { status: "idle" | "loading" }
  | { status: "loaded"; event: PreviewLog }
  | { status: "failed"; error: string };
export type Work = {
  key: number;
  job: Job | null;
  close?: true;
  reopen?: true;
};

export type Message =
  | {
      _tag:
        | "Closed"
        | "CloseRequested"
        | "ReopenRequested"
        | "HideDetail"
        | "RestoreDefaults";
      at: number;
    }
  | { _tag: "Opened"; capabilities?: ViewerCapabilities; at: number }
  | { _tag: "SourceChanged"; source: LogsSource; at: number }
  | { _tag: "LoadDetail"; at: number }
  | {
      _tag: "DetailFinished";
      key: number;
      at: number;
      result: LogsDetailResult | null;
    }
  | { _tag: "Navigate"; page: PageName; at: number }
  | {
      _tag: "SettingsChanged";
      changes: Partial<Omit<Preferences, "columns">>;
      at: number;
    }
  | {
      _tag: "ColumnVisibilityChanged";
      column: Column;
      visible: boolean;
      at: number;
    }
  | {
      _tag: "PreferencesSaved";
      saved: boolean;
      preferences: Preferences;
      at: number;
    }
  | { _tag: "ComposerChanged"; action: ComposerAction; at: number }
  | { _tag: "RangeChanged"; minutes: Lookback; at: number }
  | { _tag: "RangeMenu"; open: boolean; at: number }
  | { _tag: "Inspect"; event: PreviewLog; at: number }
  | { _tag: "Search" | "Retry" | "LoadMore"; at: number }
  | {
      _tag: "Finished";
      key: number;
      at: number;
      result: LogsQueryResult | null;
    };

export type Model = {
  inGame: boolean;
  open: boolean;
  page: PageName;
  preferences: Preferences;
  preferenceSaveFailed: boolean;
  composer: Composer;
  lookback: Lookback;
  rangeMenu: boolean;
  capabilities: ViewerCapabilities;
  source: LogsSource;
  sequence: number;
  work: Work | null;
  search: {
    rows: PreviewLog[];
    input: PreviewQuery | null;
    next: string | null;
    error: string | null;
    retry: Query | null;
    version: number;
    notice: string | null;
    alert: string | null;
  };
  detail: PreviewLog | null;
  detailState: DetailState;
};

export const initial: Model = {
  inGame: false,
  open: false,
  page: "logs",
  preferences: defaultPreferences,
  preferenceSaveFailed: false,
  composer: initialComposer,
  lookback: DEFAULT_LOOKBACK_MINUTES,
  rangeMenu: false,
  capabilities: cloudOnly,
  source: "cloud",
  sequence: 0,
  work: null,
  search: {
    rows: [],
    input: null,
    next: null,
    error: null,
    retry: null,
    version: 0,
    notice: null,
    alert: null,
  },
  detail: null,
  detailState: { status: "idle" },
};

export function searchContext(model: Model): SearchContext {
  return {
    rows: model.search.rows.slice(0, 250),
    preview: !model.inGame,
  };
}

function stop(model: Model, close = false): Model {
  const key = model.sequence + 1;
  return {
    ...model,
    sequence: key,
    work: { key, job: null, ...(close && { close: true }) },
  };
}

function read(model: Model, request: Query | DetailRequest): Model {
  if (!model.open) return model;
  const key = model.sequence + 1;
  return { ...model, sequence: key, work: { key, job: { ...request, key } } };
}

function search(model: Model, at: number): Model {
  const filter = makeFilter(model.composer);
  const input: PreviewQuery = {
    from: new Date(at - model.lookback * 60_000).toISOString(),
    to: new Date(at).toISOString(),
    limit: BATCH_SIZE,
    ...(filter && { filter }),
  };
  return read(
    {
      ...model,
      detail: null,
      detailState: { status: "idle" },
      search: {
        ...model.search,
        input: null,
        next: null,
        error: null,
        retry: null,
        notice: null,
    alert: null,
      },
    },
    { kind: "query", input, source: model.source },
  );
}

/** Local and Hybrid searches return summaries; the full event is fetched on inspection. */
function detailSource(model: Model, event: PreviewLog): "local" | "hybrid" | null {
  if (model.source === "local") return "local";
  if (model.source === "hybrid") return event.origin === "cloud" ? "hybrid" : "local";
  return null;
}

function inspect(model: Model): Model {
  const event = model.detail;
  const source = event && detailSource(model, event);
  if (!event || !source) return { ...model, detailState: { status: "idle" } };
  if (model.work?.job) return { ...model, detailState: { status: "idle" } };
  return read(
    { ...model, detailState: { status: "loading" } },
    { kind: "detail", eventId: event.event_id, source },
  );
}

const DAY_MS = 86_400_000;
function formatTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString(undefined, {
        dateStyle: Date.now() - date.getTime() > DAY_MS ? "medium" : undefined,
        timeStyle: "short",
      });
}

/** A blocking problem with SQLite storage, shown as an error above the results. */
export function storageAlert(result: LogsQuerySuccess): string | null {
  const persistence = result.local?.persistence;
  if (persistence?.state !== "unavailable") return null;
  return persistence.code === "FORBIDDEN"
    ? "The Viewer is not allowed to read SQLite history. Add `add_ace resource.fivemesh-logs fivemesh.logs.query allow` to server.cfg and restart. Only the newest events kept in memory are shown."
    : "SQLite storage is unavailable, so only the newest events kept in memory are shown. Check that fivemesh-logs-storage is started, then search again.";
}

/** Plain-language coverage of a Local or Hybrid result, or null when complete. */
export function coverageNotice(result: LogsQuerySuccess): string | null {
  const messages: string[] = [];
  const hybrid = result.hybrid;
  if (hybrid?.cloud?.state === "observed" && hybrid.cloud.retentionClipped)
    messages.push("Your plan's Cloud retention covers only part of this range.");
  if (hybrid?.cloud?.state === "failed" || hybrid?.historical === "failed")
    messages.push("Older Cloud history could not be loaded. Search again to retry.");
  const local = result.local;
  if (local) {
    if (local.search !== "complete")
      messages.push(
        local.search === "scan_limit"
          ? "The local search reached its scan limit."
          : "The local search reached its time limit.",
      );
    if (local.persistence?.continuationBlocked)
      messages.push("Search again when SQLite is available to keep browsing.");
    if (local.coverage.includes("before_startup") && !hybrid)
      messages.push(`Events before ${formatTime(local.initializedAt)} may be missing.`);
    if (local.coverage.includes("age_expired") && !hybrid)
      messages.push(`Events before ${formatTime(local.retentionCutoff)} are outside local retention.`);
    else if (local.coverage.includes("persistent_retention") && !hybrid)
      messages.push("Part of this range is outside SQLite retention.");
    if (local.coverage.includes("capacity_evicted"))
      messages.push("Some events in this range were evicted to stay within local limits.");
    if (local.coverage.includes("admission_dropped"))
      messages.push("Some events in this range were dropped by the local store.");
  }
  return messages.length ? messages.join(" ") : null;
}

function enterPage(model: Model, page: PageName, at: number): Model {
  const next = stop({
    ...model,
    page,
    rangeMenu: false,
    detail: null,
    composer: updateComposer(model.composer, { kind: "dismiss" }),
  });
  return page === "logs" && !next.search.input ? search(next, at) : next;
}

export function mergeRows(
  current: PreviewLog[],
  incoming: PreviewLog[],
): PreviewLog[] {
  const rows = new Map(current.map((event) => [event.event_id, event]));
  for (const event of incoming)
    if (!rows.has(event.event_id)) rows.set(event.event_id, event);
  return [...rows.values()].sort(newestFirst);
}

function finish(
  model: Model,
  message: Extract<Message, { _tag: "Finished" }>,
): Model {
  const job = model.work?.job;
  if (!job || job.key !== message.key || job.kind === "detail") return model;
  const { result } = message;
  const search = !result?.success
    ? {
        ...model.search,
        error:
          result?.success === false
            ? result.error.message
            : "Logs could not be loaded.",
        retry: { kind: job.kind, input: job.input, source: job.source },
      }
    : {
        rows: mergeRows(
          job.kind === "append" ? model.search.rows : [],
          result.events,
        ),
        input: job.kind === "query" ? job.input : model.search.input,
        next:
          result.pagination.nextCursor === job.input.cursor
            ? null
            : result.pagination.nextCursor,
        error: null,
        retry: null,
        version: job.kind === "query" ? job.key : model.search.version,
        notice: coverageNotice(result),
        alert: storageAlert(result),
      };
  return { ...model, search, work: null };
}

function finishDetail(
  model: Model,
  message: Extract<Message, { _tag: "DetailFinished" }>,
): Model {
  const job = model.work?.job;
  if (!job || job.key !== message.key || job.kind !== "detail") return model;
  const { result } = message;
  const current = model.detail;
  if (!current || current.event_id !== job.eventId) return { ...model, work: null };
  if (!result?.success)
    return {
      ...model,
      work: null,
      detailState: {
        status: "failed",
        error: result?.success === false ? result.error.message : "Could not load the event details.",
      },
    };
  if (result.event.occurred_at !== current.occurred_at)
    return {
      ...model,
      work: null,
      detailState: {
        status: "failed",
        error: "This event changed. Search again to view its current details.",
      },
    };
  return {
    ...model,
    work: null,
    detailState: {
      status: "loaded",
      event: {
        ...current,
        ...result.event,
        ...(current.origin && { origin: current.origin }),
        ingested_at: current.ingested_at,
      },
    },
  };
}

export function update(model: Model, message: Message): Model {
  const { at } = message;
  const active = model.work?.job;
  switch (message._tag) {
    case "Opened": {
      const capabilities = message.capabilities ?? cloudOnly;
      const source = capabilities.defaultSource ?? capabilities.sources[0] ?? "cloud";
      return enterPage(
        clampLookback({
          ...initial,
          inGame: model.inGame,
          sequence: model.sequence,
          preferences: model.preferences,
          preferenceSaveFailed: model.preferenceSaveFailed,
          capabilities,
          source,
          open: true,
        }),
        "logs",
        at,
      );
    }
    case "SourceChanged":
      return model.open &&
        model.source !== message.source &&
        model.capabilities.sources.includes(message.source)
        ? search(clampLookback({ ...model, source: message.source }), at)
        : model;
    case "LoadDetail":
      return model.detail && model.detailState.status !== "loading"
        ? inspect(model)
        : model;
    case "DetailFinished":
      return finishDetail(model, message);
    case "CloseRequested":
    case "Closed":
      return stop(
        {
          ...initial,
          inGame: model.inGame,
          sequence: model.sequence,
          preferences: model.preferences,
          preferenceSaveFailed: model.preferenceSaveFailed,
        },
        message._tag === "CloseRequested" && model.open,
      );
    case "ReopenRequested": {
      const next = stop(model);
      return { ...next, work: { key: next.sequence, job: null, reopen: true } };
    }
    case "Navigate":
      return model.open && model.page !== message.page
        ? enterPage(model, message.page, at)
        : model;
    case "SettingsChanged":
      return {
        ...model,
        preferences: { ...model.preferences, ...message.changes },
      };
    case "ColumnVisibilityChanged": {
      const { columns } = model.preferences;
      const shown = columns.includes(message.column);
      if (shown === message.visible || (shown && columns.length === 1))
        return model;
      const next = message.visible
        ? [...columns, message.column]
        : columns.filter((column) => column !== message.column);
      return { ...model, preferences: { ...model.preferences, columns: next } };
    }
    case "RestoreDefaults":
      return { ...model, preferences: { ...defaultPreferences } };
    case "PreferencesSaved": {
      const failed = !message.saved;
      return message.preferences === model.preferences &&
        failed !== model.preferenceSaveFailed
        ? { ...model, preferenceSaveFailed: failed }
        : model;
    }
    case "ComposerChanged": {
      const current = model.composer;
      const composer = updateComposer(
        current,
        message.action,
        searchContext(model),
      );
      if (composer === current) return model;
      const next = { ...model, composer };
      return composer.items !== current.items || message.action.kind === "clear"
        ? search(next, at)
        : next;
    }
    case "RangeMenu":
      return model.rangeMenu === message.open ? model : { ...model, rangeMenu: message.open };
    case "RangeChanged": {
      const closed = { ...model, rangeMenu: false };
      return message.minutes === model.lookback ||
        !availableRanges(model).some(([minutes]) => minutes === message.minutes)
        ? closed
        : search({ ...closed, lookback: message.minutes }, at);
    }
    case "Search": {
      const current = model.composer;
      const composer = commitEntry(current);
      if (composer.error || (composer === current && current.entry.field)) {
        return {
          ...model,
          composer: {
            ...composer,
            error: composer.error ?? "Enter a value for the filter.",
          },
        };
      }
      return search(
        { ...model, composer: updateComposer(composer, { kind: "dismiss" }) },
        at,
      );
    }
    case "Retry":
      return active || !model.search.retry
        ? model
        : read(
            { ...model, search: { ...model.search, error: null, retry: null } },
            model.search.retry,
          );
    case "LoadMore":
      if (
        active ||
        model.page !== "logs" ||
        !model.search.next ||
        !model.search.input ||
        model.search.error
      )
        return model;
      return read(model, {
        kind: "append",
        input: { ...model.search.input, cursor: model.search.next },
        source: model.source,
      });
    case "Inspect": {
      if (model.detail?.event_id === message.event.event_id)
        return { ...model, detail: null, detailState: { status: "idle" } };
      // A detail request in flight belongs to the previous selection.
      const base =
        active?.kind === "detail"
          ? stop({ ...model, detail: message.event })
          : { ...model, detail: message.event };
      return inspect(base);
    }
    case "HideDetail":
      return active?.kind === "detail"
        ? stop({ ...model, detail: null, detailState: { status: "idle" } })
        : { ...model, detail: null, detailState: { status: "idle" } };
    case "Finished":
      return finish(model, message);
  }
}
