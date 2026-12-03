import type { LogsQueryResult } from "../../src/shared/types";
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
  [1_440, "Last 24 hours"],
  [10_080, "Last 7 days"],
] as const;
type Lookback = (typeof timeRanges)[number][0];
export function isLookback(value: number): value is Lookback {
  return timeRanges.some(([minutes]) => minutes === value);
}
const BATCH_SIZE = 20;

type Query = { kind: "query" | "append"; input: PreviewQuery };
export type Job = Query & { key: number };
export type Work = {
  key: number;
  job: Job | null;
  close?: true;
  reopen?: true;
};

export type Message =
  | {
      _tag:
        | "Opened"
        | "Closed"
        | "CloseRequested"
        | "ReopenRequested"
        | "HideDetail"
        | "RestoreDefaults";
      at: number;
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
  sequence: number;
  work: Work | null;
  search: {
    rows: PreviewLog[];
    input: PreviewQuery | null;
    next: string | null;
    error: string | null;
    retry: Query | null;
    version: number;
  };
  detail: PreviewLog | null;
};

export const initial: Model = {
  inGame: false,
  open: false,
  page: "logs",
  preferences: defaultPreferences,
  preferenceSaveFailed: false,
  composer: initialComposer,
  lookback: DEFAULT_LOOKBACK_MINUTES,
  sequence: 0,
  work: null,
  search: {
    rows: [],
    input: null,
    next: null,
    error: null,
    retry: null,
    version: 0,
  },
  detail: null,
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

function read(model: Model, request: Query): Model {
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
      search: {
        ...model.search,
        input: null,
        next: null,
        error: null,
        retry: null,
      },
    },
    { kind: "query", input },
  );
}

function enterPage(model: Model, page: PageName, at: number): Model {
  const next = stop({
    ...model,
    page,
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
  if (!job || job.key !== message.key) return model;
  const { result } = message;
  const search = !result?.success
    ? {
        ...model.search,
        error:
          result?.success === false
            ? result.error.message
            : "Logs could not be loaded.",
        retry: { kind: job.kind, input: job.input },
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
      };
  return { ...model, search, work: null };
}

export function update(model: Model, message: Message): Model {
  const { at } = message;
  const active = model.work?.job;
  switch (message._tag) {
    case "Opened":
      return enterPage(
        {
          ...initial,
          inGame: model.inGame,
          sequence: model.sequence,
          preferences: model.preferences,
          preferenceSaveFailed: model.preferenceSaveFailed,
          open: true,
        },
        "logs",
        at,
      );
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
    case "RangeChanged":
      return search({ ...model, lookback: message.minutes }, at);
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
      });
    case "Inspect":
      return {
        ...model,
        detail:
          model.detail?.event_id === message.event.event_id
            ? null
            : message.event,
      };
    case "HideDetail":
      return { ...model, detail: null };
    case "Finished":
      return finish(model, message);
  }
}
