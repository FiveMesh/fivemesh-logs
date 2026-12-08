"use strict";

// src/server/query-validation.ts
var LEVELS = /* @__PURE__ */ new Set([
  "debug",
  "info",
  "warn",
  "error",
  "fatal"
]);
var MAX_RANGE_MS = 7 * 24 * 60 * 60 * 1e3;
var MAX_FUTURE_SKEW_MS = 5 * 60 * 1e3;
var ViewerQueryValidationError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "ViewerQueryValidationError";
  }
};
function validateViewerQuery(value, now = /* @__PURE__ */ new Date()) {
  const input = asRecord(value);
  rejectUnknownKeys(input, [
    "from",
    "to",
    "level",
    "eventType",
    "resource",
    "message",
    "playerId",
    "targetPlayerId",
    "identifier",
    "cursor",
    "limit"
  ]);
  const from = requiredDate(input.from, "from");
  const to = requiredDate(input.to, "to");
  if (from > to || to.getTime() > now.getTime() + MAX_FUTURE_SKEW_MS || to.getTime() - from.getTime() > MAX_RANGE_MS) {
    throw new ViewerQueryValidationError("The Logs time range is invalid.");
  }
  const level = optionalString(input.level, "level", 16);
  if (level && !LEVELS.has(level)) {
    throw new ViewerQueryValidationError("The Logs level is invalid.");
  }
  const limit = input.limit === void 0 ? 100 : Number(input.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new ViewerQueryValidationError(
      "The Logs result limit must be between 1 and 100."
    );
  }
  const query = {
    from: from.toISOString(),
    to: to.toISOString(),
    limit
  };
  const eventType = optionalString(input.eventType, "eventType", 256);
  const resource = optionalString(input.resource, "resource", 256);
  const message = optionalString(input.message, "message", 512);
  const playerId = optionalString(input.playerId, "playerId", 128);
  const targetPlayerId = optionalString(input.targetPlayerId, "targetPlayerId", 128);
  const identifier = validateIdentifier(input.identifier);
  const cursor = optionalString(input.cursor, "cursor", 4096);
  if (level) query.level = level;
  if (eventType) query.eventType = eventType;
  if (resource) query.resource = resource;
  if (message) query.message = message;
  if (playerId) query.playerId = playerId;
  if (targetPlayerId) query.targetPlayerId = targetPlayerId;
  if (identifier) query.identifier = identifier;
  if (cursor) query.cursor = cursor;
  return query;
}
function validateIdentifier(value) {
  if (value === void 0 || value === null) return void 0;
  const input = asRecord(value);
  rejectUnknownKeys(input, ["owner", "key", "value"]);
  const owner = optionalString(input.owner, "identifier.owner", 16);
  const key = optionalString(input.key, "identifier.key", 32);
  const identifierValue = optionalString(
    input.value,
    "identifier.value",
    256
  );
  if (!owner && !key && !identifierValue) return void 0;
  if (owner !== "player" && owner !== "target" || !key || !/^[a-z][a-z0-9_]{0,31}$/.test(key) || !identifierValue) {
    throw new ViewerQueryValidationError(
      "The exact identifier filter is invalid."
    );
  }
  return { owner, key, value: identifierValue };
}
function asRecord(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ViewerQueryValidationError("The Logs query body is invalid.");
  }
  return value;
}
function rejectUnknownKeys(value, allowed) {
  const allowedKeys = new Set(allowed);
  const unknown = Object.keys(value).find((key) => !allowedKeys.has(key));
  if (unknown) {
    throw new ViewerQueryValidationError(
      `The Logs query field "${unknown}" is not allowed.`
    );
  }
}
function requiredDate(value, label) {
  if (typeof value !== "string") {
    throw new ViewerQueryValidationError(`${label} is required.`);
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new ViewerQueryValidationError(
      `${label} must be an RFC 3339 timestamp.`
    );
  }
  return date;
}
function optionalString(value, label, maximum) {
  if (value === void 0 || value === null || value === "") return void 0;
  if (typeof value !== "string") {
    throw new ViewerQueryValidationError(`${label} must be a string.`);
  }
  const normalized = value.trim();
  if (!normalized) return void 0;
  if (normalized.length > maximum) {
    throw new ViewerQueryValidationError(
      `${label} must be ${maximum} characters or less.`
    );
  }
  return normalized;
}

// src/server/dedupe.ts
function dedupeLogEvents(events) {
  const seen = /* @__PURE__ */ new Set();
  return events.filter((event) => {
    const key = JSON.stringify([event.server_id, event.event_id]);
    if (!event.event_id || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// src/server/requests.ts
var import_node_crypto = require("node:crypto");
var MAX_ACTIVE_REQUESTS = 5;
var DETAIL_LIFETIME_MS = 5 * 6e4;
function createViewerRequests(canView, now = () => performance.now()) {
  const sessions = /* @__PURE__ */ new Map();
  const activePlayers = /* @__PURE__ */ new Set();
  const cloudDetails = /* @__PURE__ */ new Map();
  function close(player, sessionId) {
    const session = sessions.get(player);
    if (!session || sessionId !== void 0 && session.id !== sessionId) return;
    if (sessionId === void 0) sessions.delete(player);
    if (session.id) cloudDetails.delete(session.id);
    session.id = null;
    session.request?.cancel?.();
    delete session.request;
  }
  return {
    open(player) {
      const previous = sessions.get(player);
      close(player);
      const id = (0, import_node_crypto.randomUUID)();
      sessions.set(player, {
        id,
        lastSearch: previous?.lastSearch ?? -Infinity,
        lastDetail: previous?.lastDetail ?? -Infinity,
        lastDiagnostic: previous?.lastDiagnostic ?? -Infinity
      });
      return id;
    },
    close,
    allowHistory(player, sessionId, cursor) {
      const session = sessions.get(player);
      if (session?.id === sessionId) session.historyCursor = cursor;
    },
    rememberCloudDetails(sessionId, scope, events) {
      cloudDetails.delete(sessionId);
      if (!scope || !events.length) return;
      if (cloudDetails.size >= MAX_ACTIVE_REQUESTS) cloudDetails.delete(cloudDetails.keys().next().value);
      cloudDetails.set(sessionId, {
        scope,
        expiresAt: now() + DETAIL_LIFETIME_MS,
        events: new Map(events.map((event) => [event.event_id, event]))
      });
    },
    cloudDetail(sessionId, scope, id) {
      const page = cloudDetails.get(sessionId);
      if (!page) return void 0;
      if (page.scope !== scope || page.expiresAt <= now()) {
        cloudDetails.delete(sessionId);
        return void 0;
      }
      return page.events.get(id);
    },
    acceptDiagnostic(player, sessionId) {
      const session = sessions.get(player);
      const at = now();
      if (!session || session.id !== sessionId || at - session.lastDiagnostic < 100 || !canView(player)) return false;
      session.lastDiagnostic = at;
      return true;
    },
    cancel(player, sessionId, requestId) {
      const session = sessions.get(player);
      const request = session?.request;
      if (session?.id !== sessionId || !request || request.id !== requestId) return;
      delete session.request;
      request.cancel?.();
    },
    async run(player, sessionId, requestId, detail, execute, send, fail, historyCursor) {
      const session = sessions.get(player);
      if (!session || session.id !== sessionId) return;
      if (!canView(player)) {
        close(player, sessionId);
        fail("FORBIDDEN", "You are not allowed to view server logs.");
        return;
      }
      const at = now();
      const history = historyCursor !== void 0;
      if (history && (!historyCursor || historyCursor !== session.historyCursor)) {
        fail("LOGS_STALE_CURSOR", "The historical continuation changed. Start a new search.");
        return;
      }
      const throttleKey = detail ? "lastDetail" : "lastSearch";
      if (activePlayers.has(player) || !history && at - session[throttleKey] < (detail ? 200 : 750)) {
        fail("QUERY_RATE_LIMITED", "Wait for the current Logs request to finish.");
        return;
      }
      if (activePlayers.size >= MAX_ACTIVE_REQUESTS) {
        fail("QUERY_BUSY", "The Logs viewer is busy. Try again shortly.");
        return;
      }
      const request = { id: requestId, token: (0, import_node_crypto.randomUUID)() };
      if (!detail) delete session.historyCursor;
      session.request = request;
      session[throttleKey] = at;
      activePlayers.add(player);
      const canReply = () => sessions.get(player) === session && session.request === request;
      try {
        const result = await execute(request);
        if (!canReply()) return;
        if (canView(player)) send(result);
        else {
          close(player, sessionId);
          fail("FORBIDDEN", "You are not allowed to view server logs.");
        }
      } catch {
        if (canReply()) {
          if (canView(player)) fail("QUERY_FAILED", "FiveMesh Logs is temporarily unavailable.");
          else {
            close(player, sessionId);
            fail("FORBIDDEN", "You are not allowed to view server logs.");
          }
        }
      } finally {
        activePlayers.delete(player);
        if (session.request === request) delete session.request;
      }
    }
  };
}

// src/server/diagnostics.ts
var SAMPLE_LIMIT = 1024;
var samples = /* @__PURE__ */ new Map();
function recordViewerDiagnostic(name, value) {
  let series = samples.get(name);
  if (!series) {
    series = { values: [], count: 0, max: 0 };
    samples.set(name, series);
  }
  series.values[series.count++ % SAMPLE_LIMIT] = value;
  series.max = Math.max(series.max, value);
}
function enableViewerDiagnostics() {
  if (GetConvar("fm_logs_diagnostics", "0") !== "1") return false;
  RegisterCommand("fm_logs_viewer_diagnostics", (source, args) => {
    if (source !== 0) return;
    const metrics = Object.fromEntries([...samples].map(([name2, series]) => {
      const values = [...series.values].sort((a, b) => a - b);
      const percentile = (fraction) => values[Math.ceil(values.length * fraction) - 1];
      return [name2, {
        count: series.count,
        samples: values.length,
        p50: percentile(0.5),
        p95: percentile(0.95),
        p99: percentile(0.99),
        max: series.max
      }];
    }));
    const resource = GetCurrentResourceName();
    const name = "fm-logs-viewer-diagnostics.json";
    const saved = SaveResourceFile(resource, name, JSON.stringify({ at: (/* @__PURE__ */ new Date()).toISOString(), metrics }), -1);
    console.log(`[FiveMesh Logs] Viewer diagnostics ${saved ? "saved to " + name : "could not be saved"}.`);
    if (args[0] === "reset" && saved) samples.clear();
  }, true);
  return true;
}

// src/server/index.ts
var SDK_RESOURCE = "fivemesh-sdk";
var QUERY_EVENT = "fivemesh-logs:query";
var QUERY_RESULT_EVENT = "fivemesh-logs:query-result";
var OPEN_EVENT = "fivemesh-logs:open";
var CANCEL_EVENT = "fivemesh-logs:cancel";
var METRICS_EVENT = "fivemesh-logs:metrics";
var command = GetConvar("FIVEMESH_LOGS_VIEWER_COMMAND", "fmlogs").trim();
var acePermission = GetConvar("FIVEMESH_LOGS_VIEWER_ACE", "fivemesh.logs.view").trim();
var requests = createViewerRequests(canViewLogs);
var diagnostics = enableViewerDiagnostics();
var legacyCapabilities = { offline: false, defaultSource: "cloud", sources: ["cloud"], local: null };
var unavailableCapabilities = { offline: false, defaultSource: null, sources: [], local: null };
function sdkExports() {
  return exports[SDK_RESOURCE];
}
function readCapabilities() {
  if (GetResourceState(SDK_RESOURCE) !== "started") return unavailableCapabilities;
  try {
    const capabilities = sdkExports().getLogsCapabilities();
    if (capabilities?.version !== 1) return unavailableCapabilities;
    const { defaultSource, sources, local, offline, localHistory, mode } = capabilities;
    return {
      offline,
      localOnly: mode === "local",
      defaultSource,
      sources: sources.filter((source) => source === "local" || source === "cloud" || source === "hybrid"),
      local: local && {
        asyncDetail: localHistory?.asyncDetail,
        defaultQueryMinutes: local.defaultQueryMinutes,
        maxAgeMinutes: Math.max(local.maxAgeMinutes, localHistory?.retentionMinutes ?? 0),
        maxPageSize: local.maxPageSize
      }
    };
  } catch {
    return legacyCapabilities;
  }
}
RegisterCommand(command, (player) => {
  if (player <= 0) {
    console.log(`[FiveMesh Logs] The /${command} command can only be used in game.`);
    return;
  }
  if (!canViewLogs(player)) {
    emitNet("chat:addMessage", player, {
      color: [220, 70, 70],
      args: ["FiveMesh Logs", "You are not allowed to view server logs."]
    });
    return;
  }
  const capabilities = readCapabilities();
  const session = requests.open(player);
  emitNet(OPEN_EVENT, player, { command, session, capabilities: {
    ...capabilities,
    ...diagnostics && { diagnostics: true }
  } });
}, false);
onNet(QUERY_EVENT, async (session, requestId, source, operation, payload) => {
  const player = Number(global.source);
  if (!Number.isInteger(player) || player <= 0 || typeof session !== "string" || session.length !== 36 || typeof requestId !== "string" || requestId.length < 8 || requestId.length > 128 || source !== "local" && source !== "cloud" && source !== "hybrid" || operation !== "query" && operation !== "detail" && operation !== "history" || operation === "history" && source !== "hybrid") return;
  const detail = operation === "detail";
  const historyCursor = operation === "history" ? safeText(payload?.cursor, 4096) ?? "" : void 0;
  let cloudDetails = [];
  let cloudScope;
  const started = diagnostics ? performance.now() : 0;
  await requests.run(
    player,
    session,
    requestId,
    detail,
    async (request) => {
      if (GetResourceState(SDK_RESOURCE) !== "started") {
        return failure("SDK_UNAVAILABLE", "The FiveMesh SDK is not running.");
      }
      const capabilities = readCapabilities();
      if (!capabilities.sources.includes(source)) {
        return failure("LOGS_SOURCE_UNAVAILABLE", "This Logs source is unavailable. Reopen the viewer to refresh its settings.");
      }
      const sdk = sdkExports();
      if (detail) {
        if (source === "cloud" || typeof payload !== "string" || !/^[A-Za-z0-9:_-]{8,64}$/.test(payload)) {
          return failure("VALIDATION_ERROR", "The Logs event ID is invalid.");
        }
        if (source === "hybrid") {
          const event = requests.cloudDetail(session, sdk.getLogsCloudQueryScope(), payload);
          return event ? { success: true, source, event } : failure("LOGS_EVENT_UNAVAILABLE", "Cloud details expired. Run the search again.");
        }
        const sdkStarted2 = diagnostics ? performance.now() : 0;
        const result2 = await (capabilities.local?.asyncDetail ? sdk.getLocalLogsEventAsync(payload) : sdk.getLocalLogsEvent(payload));
        if (diagnostics) recordViewerDiagnostic("detail.sdkResponseMs", performance.now() - sdkStarted2);
        return result2?.success ? result2 : sanitizeFailure(result2);
      }
      let query;
      try {
        query = validateViewerQuery(payload);
        if (source !== "local" && query.targetPlayerId) {
          throw new ViewerQueryValidationError("Exact target filtering requires local Logs.");
        }
      } catch (error) {
        return failure("VALIDATION_ERROR", error instanceof ViewerQueryValidationError ? error.message : "The Logs query is invalid.");
      }
      if (source !== "cloud") {
        query.limit = Math.min(query.limit ?? 100, capabilities.local?.maxPageSize ?? 100);
      }
      request.cancel = () => {
        try {
          sdk.cancelLocalLogsQuery(request.token);
        } catch {
        }
      };
      const sdkStarted = diagnostics ? performance.now() : 0;
      if (source === "hybrid") cloudScope = sdk.getLogsCloudQueryScope();
      const result = await sdk.queryLogs(source !== "cloud" ? { ...query, source, projection: "summary", requestToken: request.token } : { ...query, source, requestToken: request.token });
      if (diagnostics) recordViewerDiagnostic("query.sdkResponseMs", performance.now() - sdkStarted);
      if (!result?.success) return sanitizeFailure(result);
      const events = dedupeLogEvents(result.events);
      if (source === "hybrid" && result.hybrid?.phase === "cloud") {
        if (cloudScope !== sdk.getLogsCloudQueryScope()) {
          return failure("LOGS_STALE_CURSOR", "Cloud Logs configuration changed. Start a new search.");
        }
        cloudDetails = events.filter((event) => event.origin === "cloud");
      }
      return {
        success: true,
        source,
        events: source === "hybrid" ? events.map((event) => event.origin === "cloud" ? { ...event, data: null, player_identifiers: null, target_player_identifiers: null } : event) : events,
        range: result.range,
        pagination: result.pagination,
        requestId: safeText(result.requestId, 128),
        hybrid: result.hybrid,
        local: result.local && {
          version: 1,
          search: result.local.search,
          pageCursor: result.local.pageCursor,
          coverage: result.local.coverage,
          initializedAt: result.local.initializedAt,
          retentionCutoff: result.local.retentionCutoff,
          persistence: result.local.persistence && {
            state: result.local.persistence.state,
            code: result.local.persistence.code,
            continuationBlocked: result.local.persistence.continuationBlocked
          }
        }
      };
    },
    (result) => {
      if (!detail && result.success && "pagination" in result) {
        requests.rememberCloudDetails(session, cloudScope, cloudDetails);
        if (result.hybrid?.historical === "pending" && result.pagination.nextCursor) {
          requests.allowHistory(player, session, result.pagination.nextCursor);
        }
      }
      if (diagnostics) {
        recordViewerDiagnostic(`${operation}.serverResponseMs`, performance.now() - started);
        recordViewerDiagnostic(`${operation}.responseBytes`, Buffer.byteLength(JSON.stringify(result)));
      }
      emitNet(QUERY_RESULT_EVENT, player, requestId, result);
    },
    (code, message) => emitNet(QUERY_RESULT_EVENT, player, requestId, failure(code, message)),
    historyCursor
  );
});
if (diagnostics) onNet(METRICS_EVENT, (session, sample) => {
  const player = Number(global.source);
  if (!Number.isInteger(player) || player <= 0 || typeof session !== "string" || !sample || sample.operation !== "query" && sample.operation !== "history" && sample.operation !== "detail" || ![sample.receiveToRenderMs, sample.actionToRenderMs].every(
    (value) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 6e4
  ) || sample.receiveToRenderMs > sample.actionToRenderMs || !requests.acceptDiagnostic(player, session)) return;
  recordViewerDiagnostic(`${sample.operation}.nuiReceiveToRenderMs`, sample.receiveToRenderMs);
  recordViewerDiagnostic(`${sample.operation}.staffActionToRenderMs`, sample.actionToRenderMs);
});
onNet(CANCEL_EVENT, (session, requestId) => {
  const player = Number(global.source);
  if (player <= 0 || !Number.isInteger(player) || typeof session !== "string" || session.length !== 36) return;
  if (requestId === void 0 || requestId === null) requests.close(player, session);
  else if (typeof requestId === "string" && requestId.length <= 128) requests.cancel(player, session, requestId);
});
for (const event of ["playerJoining", "playerDropped"]) {
  on(event, () => requests.close(Number(global.source)));
}
on("onResourceStart", (resourceName) => {
  if (resourceName !== GetCurrentResourceName()) return;
  if (GetResourceState(SDK_RESOURCE) !== "started") {
    console.error(`[FiveMesh Logs] Required resource "${SDK_RESOURCE}" is not started.`);
    return;
  }
  console.log(`[FiveMesh Logs] Ready. Command: /${command}. ACE: ${acePermission}.`);
});
function canViewLogs(player) {
  return Boolean(acePermission && GetPlayerName(String(player)) && IsPlayerAceAllowed(String(player), acePermission));
}
function failure(code, message) {
  return { success: false, error: { code, message } };
}
function sanitizeFailure(result) {
  return {
    ...failure(
      safeText(result?.error?.code, 64) ?? "QUERY_FAILED",
      safeText(result?.error?.message, 300) ?? "FiveMesh Logs search failed."
    ),
    requestId: safeText(result?.requestId, 128)
  };
}
function safeText(value, maximum) {
  return typeof value === "string" && value ? value.slice(0, maximum) : void 0;
}
