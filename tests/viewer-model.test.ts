import assert from "node:assert/strict";
import { test } from "node:test";
import type { LogsQueryResult, LogsQuerySuccess } from "../src/shared/types";
import { matchesQuery, parseCondition } from "../src/web/advanced-query.ts";
import { availableRanges, coverageNotice, storageAlert, initial, update, type Model } from "../src/web/model.ts";
import { defaultPreferences } from "../src/web/preferences.ts";
import type { PreviewLog } from "../src/web/preview-log.ts";

const at = Date.parse("2026-12-02T12:00:00Z");
const open = (model: Model) => update(model, { _tag: "Opened", at });
const event = (
  event_id: string,
  origin: "local" | "cloud",
  offset: number,
): PreviewLog => ({
  event_id,
  origin,
  level: "info",
  event_type: "demo.event",
  occurred_at: new Date(at + offset).toISOString(),
  message: event_id,
  resource: null,
  server_id: "demo-server",
  ingested_at: new Date(at).toISOString(),
  player_id: null,
  target_player_id: null,
  player_identifiers: null,
  target_player_identifiers: null,
  trace_id: null,
  environment: null,
  data: null,
});
const reply = (
  events: PreviewLog[],
  nextCursor: string | null = null,
): LogsQuerySuccess => ({
  success: true,
  events,
  pagination: { hasMore: nextCursor !== null, nextCursor },
  range: {
    from: new Date(at - 10_000).toISOString(),
    to: new Date(at).toISOString(),
  },
});
const recent = event("event-recent", "local", 0);
const older = event("event-older", "local", -2000);
const historical = event("event-historical", "cloud", -1000);
const finish = (
  model: Model,
  result: LogsQueryResult | null,
  key = model.work!.job!.key,
) => update(model, { _tag: "Finished", key, result, at });

test("scroll loads one cursor at a time and appends mixed-source rows without duplicates", () => {
  const first = finish(open(initial), reply([recent, historical], "older"));
  const appending = update(first, { _tag: "LoadMore", at });
  assert.equal(appending.work?.job?.kind, "append");
  assert.equal(update(appending, { _tag: "LoadMore", at }), appending);
  if (appending.work?.job?.kind === "append") {
    assert.equal(appending.work.job.input.cursor, "older");
    assert.equal(appending.work.job.input.to, first.search.input?.to);
  }
  const last = finish(appending, reply([historical, older]));
  assert.deepEqual(last.search.rows, [recent, historical, older]);
  assert.equal(last.search.version, first.search.version);
  assert.equal(update(last, { _tag: "LoadMore", at }), last);
});

test("a failed append retains rows and retries the same continuation", () => {
  const first = finish(open(initial), reply([recent, historical], "older"));
  const appending = update(first, { _tag: "LoadMore", at });
  const failed = finish(appending, {
    success: false,
    error: { code: "UNAVAILABLE", message: "Unavailable" },
  });
  assert.deepEqual(failed.search.rows, [recent, historical]);
  assert.equal(update(failed, { _tag: "LoadMore", at }), failed);
  const retry = update(failed, { _tag: "Retry", at });
  assert.equal(retry.work?.job?.kind, "append");
  if (retry.work?.job?.kind === "append")
    assert.equal(retry.work.job.input.cursor, "older");
});

test("a fresh search and a new session ignore stale append replies", () => {
  const first = finish(open(initial), reply([recent], "older"));
  const appending = update(first, { _tag: "LoadMore", at });
  const key = appending.work!.job!.key;
  const draft = update(appending, {
    _tag: "ComposerChanged",
    action: { kind: "input", value: "transfer" },
    at,
  });
  const replacement = update(draft, { _tag: "Search", at });
  assert.equal(finish(replacement, reply([historical]), key), replacement);
  const results = finish(replacement, reply([older]));
  assert.deepEqual(results.search.rows, [older]);
  assert.notEqual(results.search.version, first.search.version);
  const reopened = open(update(appending, { _tag: "Closed", at }));
  assert.equal(finish(reopened, reply([historical]), key), reopened);
});

test("settings apply immediately and only the latest save result updates the error", () => {
  const settings = update(open(initial), {
    _tag: "Navigate",
    page: "settings",
    at,
  });
  const changes = { layout: "Compact", windowSize: "large" } as const;
  const changed = update(settings, { _tag: "SettingsChanged", changes, at });
  assert.deepEqual(changed.preferences, { ...defaultPreferences, ...changes });
  assert.equal(open(changed).page, "logs");
  const expanded = update(changed, {
    _tag: "ColumnVisibilityChanged",
    column: "player",
    visible: true,
    at,
  });
  assert.deepEqual(expanded.preferences.columns, [
    ...defaultPreferences.columns,
    "player",
  ]);
  const failed = update(expanded, {
    _tag: "PreferencesSaved",
    saved: false,
    preferences: expanded.preferences,
    at,
  });
  assert.equal(failed.preferenceSaveFailed, true);
  assert.equal(failed.preferences, expanded.preferences);
  const reset = update(failed, { _tag: "RestoreDefaults", at });
  assert.deepEqual(reset.preferences, defaultPreferences);
  assert.equal(
    update(reset, {
      _tag: "PreferencesSaved",
      saved: true,
      preferences: expanded.preferences,
      at,
    }),
    reset,
  );
  const saved = update(reset, {
    _tag: "PreferencesSaved",
    saved: true,
    preferences: reset.preferences,
    at,
  });
  assert.equal(saved.preferenceSaveFailed, false);
});

test("the search bar combines a player filter and a typed SQL condition", () => {
  let model = open(initial);
  for (const value of [
    "player:42",
    "WHERE level = 'warn' OR (level = 'error' AND origin = 'cloud')",
  ]) {
    model = update(model, {
      _tag: "ComposerChanged",
      action: { kind: "input", value },
      at,
    });
    model = update(model, { _tag: "Search", at });
  }
  const job = model.work?.job;
  assert.equal(job?.kind, "query");
  if (job?.kind !== "query") throw new Error("Missing query");
  assert.equal(
    matchesQuery(
      { ...recent, player_id: "42", level: "warn" },
      job.input.filter,
    ),
    true,
  );
  assert.equal(
    matchesQuery(
      { ...historical, player_id: "42", level: "error" },
      job.input.filter,
    ),
    true,
  );
  assert.equal(
    matchesQuery(
      { ...recent, player_id: "42", level: "error" },
      job.input.filter,
    ),
    false,
  );
  assert.equal(
    matchesQuery(
      { ...historical, player_id: "12", level: "error" },
      job.input.filter,
    ),
    false,
  );
  assert.throws(
    () => parseCondition("level = 'error') LIMIT 1"),
    /end of the query/,
  );
});

test("the selected time range applies to committed filters and stays fixed while appending", () => {
  const opened = open(initial);
  const first = opened.work?.job;
  assert.equal(first?.kind, "query");
  if (first?.kind !== "query") throw new Error("Missing query");
  assert.equal(
    Date.parse(first.input.to) - Date.parse(first.input.from),
    60 * 60_000,
  );
  const draft = update(opened, {
    _tag: "ComposerChanged",
    action: { kind: "input", value: "resource:inventory" },
    at,
  });
  const filtered = update(draft, { _tag: "Search", at });
  const wider = update(filtered, { _tag: "RangeChanged", minutes: 360, at });
  const query = wider.work?.job;
  if (query?.kind !== "query") throw new Error("Missing range query");
  assert.equal(
    Date.parse(query.input.to) - Date.parse(query.input.from),
    360 * 60_000,
  );
  assert.equal(
    matchesQuery({ ...recent, resource: "inventory" }, query.input.filter),
    true,
  );
  assert.equal(
    matchesQuery(
      { ...recent, resource: "inventory-extra" },
      query.input.filter,
    ),
    false,
  );
  const append = update(finish(wider, reply([recent], "older")), {
    _tag: "LoadMore",
    at: at + 20_000,
  });
  const continuation = append.work?.job;
  if (continuation?.kind !== "append") throw new Error("Missing continuation");
  assert.deepEqual(continuation.input, { ...query.input, cursor: "older" });
});

test("SQL comparisons, missing fields, and exclusions can be combined", () => {
  const transfer = {
    ...recent,
    resource: "inventory",
    target_player_id: "87",
    message: "Item transferred",
  };
  const filter = parseCondition(
    "target_player_id BETWEEN 80 AND 90 AND message NOT LIKE '%rejected%' AND resource NOT IN ('garage', 'session')",
  );
  assert.equal(matchesQuery(transfer, filter), true);
  assert.equal(
    matchesQuery({ ...transfer, message: "Transfer rejected" }, filter),
    false,
  );
  assert.equal(
    matchesQuery({ ...transfer, target_player_id: "792" }, filter),
    false,
  );
  assert.equal(
    matchesQuery(
      recent,
      parseCondition("resource IS NULL AND target_player_id IS NULL"),
    ),
    true,
  );
  assert.equal(
    matchesQuery(recent, parseCondition("resource NOT IN ('garage')")),
    false,
  );
  assert.equal(
    matchesQuery(
      transfer,
      parseCondition("target_player_id >= 87 AND target_player_id < 88"),
    ),
    true,
  );
  assert.equal(
    matchesQuery(
      transfer,
      parseCondition("occurred_at >= '2026-12-02T13:00:00+01:00'"),
    ),
    true,
  );
});

const localCapabilities = {
  offline: false,
  defaultSource: "hybrid" as const,
  sources: ["hybrid" as const, "local" as const, "cloud" as const],
  local: { defaultQueryMinutes: 60, maxAgeMinutes: 180, maxPageSize: 100 },
};

test("opens on the SDK's default source and keeps Cloud for older bridges", () => {
  const legacy = open(initial);
  assert.equal(legacy.source, "cloud");
  assert.equal(legacy.work?.job?.kind === "query" && legacy.work.job.source, "cloud");
  const hybrid = update(initial, { _tag: "Opened", capabilities: localCapabilities, at });
  assert.equal(hybrid.source, "hybrid");
  assert.equal(hybrid.work?.job?.kind === "query" && hybrid.work.job.source, "hybrid");
});

test("switching to Local searches again within its retention", () => {
  let model = update(initial, { _tag: "Opened", capabilities: localCapabilities, at });
  model = update(model, { _tag: "RangeChanged", minutes: 10_080, at });
  model = update(model, { _tag: "SourceChanged", source: "local", at });
  assert.equal(model.source, "local");
  assert.equal(model.lookback, 180);
  const job = model.work?.job;
  assert.equal(job?.kind, "query");
  if (job?.kind === "query") {
    assert.equal(job.source, "local");
    assert.equal(Date.parse(job.input.to) - Date.parse(job.input.from), 180 * 60_000);
  }
  assert.equal(update(model, { _tag: "SourceChanged", source: "local", at }), model);
});

test("inspecting a Local summary loads and checks the full event", () => {
  let model = update(initial, { _tag: "Opened", capabilities: localCapabilities, at });
  model = finish(model, reply([recent, historical]));
  model = update(model, { _tag: "Inspect", event: historical, at });
  const job = model.work?.job;
  assert.equal(model.detailState.status, "loading");
  assert.equal(job?.kind === "detail" && job.source, "hybrid");
  const full = { ...historical, data: { amount: 5 } };
  model = update(model, {
    _tag: "DetailFinished",
    key: job!.key,
    result: { success: true, source: "hybrid", event: full },
    at,
  });
  assert.equal(model.work, null);
  assert.deepEqual(
    model.detailState.status === "loaded" && model.detailState.event.data,
    { amount: 5 },
  );

  model = update(model, { _tag: "Inspect", event: recent, at });
  const local = model.work!.job!;
  assert.equal(local.kind === "detail" && local.source, "local");
  model = update(model, {
    _tag: "DetailFinished",
    key: local.key,
    result: { success: true, source: "local", event: { ...recent, occurred_at: new Date(at + 5).toISOString() } },
    at,
  });
  assert.equal(model.detailState.status, "failed");
});

test("Local and Hybrid coverage gaps are shown with the results", () => {
  let model = update(initial, { _tag: "Opened", capabilities: localCapabilities, at });
  model = finish(model, {
    ...reply([recent]),
    local: {
      version: 1,
      search: "complete",
      pageCursor: "page",
      coverage: ["persistence_unavailable"],
      initializedAt: new Date(at - 60_000).toISOString(),
      retentionCutoff: new Date(at - 3_600_000).toISOString(),
      persistence: { state: "unavailable", code: "STORAGE_UNAVAILABLE" },
    },
    hybrid: {
      version: 2,
      cutoff: new Date(at - 3_600_000).toISOString(),
      pageCursor: "page",
      phase: "cloud",
      historical: "observed",
      cloud: { state: "observed", range: { from: "a", to: "b" }, retentionClipped: true },
    },
  });
  assert.match(model.search.notice ?? "", /Cloud retention covers only part/);
  assert.match(model.search.alert ?? "", /SQLite storage is unavailable/);
});

test("a local store younger than the range does not show a notice", () => {
  const result = {
    ...reply([recent]),
    local: {
      version: 1,
      search: "complete",
      pageCursor: "page",
      coverage: ["before_persistence"],
      initializedAt: new Date(at - 60_000).toISOString(),
      retentionCutoff: new Date(at - 3_600_000).toISOString(),
    },
  } as LogsQuerySuccess;
  assert.equal(coverageNotice(result), null);
});

test("the range menu offers up to 7 days, bounded by Local retention", () => {
  let model = update(initial, { _tag: "Opened", capabilities: localCapabilities, at });
  assert.deepEqual(
    availableRanges(model).map(([minutes]) => minutes),
    [15, 60, 180, 360, 720, 1_440, 4_320, 10_080],
  );
  model = update(model, { _tag: "RangeMenu", open: true, at });
  assert.equal(model.rangeMenu, true);
  model = update(model, { _tag: "RangeChanged", minutes: 4_320, at });
  assert.equal(model.rangeMenu, false);
  assert.equal(model.lookback, 4_320);
  const job = model.work?.job;
  assert.equal(job?.kind === "query" && Date.parse(job.input.to) - Date.parse(job.input.from), 4_320 * 60_000);

  const week = { ...localCapabilities, local: { ...localCapabilities.local, maxAgeMinutes: 10_080 } };
  let local = update(initial, { _tag: "Opened", capabilities: { ...week, defaultSource: "local" as const }, at });
  assert.equal(availableRanges(local).at(-1)?.[0], 10_080);
  local = update(local, { _tag: "RangeChanged", minutes: 10_080, at });
  assert.equal(local.lookback, 10_080);
  const short = update(initial, { _tag: "Opened", capabilities: { ...localCapabilities, defaultSource: "local" as const }, at });
  const before = short.work;
  const refused = update(short, { _tag: "RangeChanged", minutes: 10_080, at });
  assert.equal(refused.lookback, short.lookback);
  assert.equal(refused.work, before);
});

test("a missing query grant names the ACE line to add", () => {
  const result = {
    ...reply([recent]),
    local: {
      version: 1, search: "complete", pageCursor: "page", coverage: ["persistence_unavailable"],
      initializedAt: new Date(at).toISOString(), retentionCutoff: new Date(at).toISOString(),
      persistence: { state: "unavailable", code: "FORBIDDEN" },
    },
  } as LogsQuerySuccess;
  assert.match(storageAlert(result) ?? "", /add_ace resource\.fivemesh-logs fivemesh\.logs\.query allow/);
  assert.equal(coverageNotice(result), null);
});
