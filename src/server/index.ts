import type {
  LogsDetailResult, LogsEvent, LogsQueryFailure, LogsQueryResult, LogsSource,
  ViewerCapabilities, ViewerQueryInput, ViewerReply, ViewerRenderSample,
} from "../shared/types";
import { validateViewerQuery, ViewerQueryValidationError } from "./query-validation";
import { dedupeLogEvents } from "./dedupe";
import { createViewerRequests } from "./requests";
import { enableViewerDiagnostics, recordViewerDiagnostic } from "./diagnostics";

const SDK_RESOURCE = "fivemesh-sdk";
const QUERY_EVENT = "fivemesh-logs:query";
const QUERY_RESULT_EVENT = "fivemesh-logs:query-result";
const OPEN_EVENT = "fivemesh-logs:open";
const CANCEL_EVENT = "fivemesh-logs:cancel";
const METRICS_EVENT = "fivemesh-logs:metrics";

type SdkExports = {
  getLogsCapabilities: () => ViewerCapabilities & {
    version: number;
    mode?: string;
    localHistory?: { asyncDetail: true; retentionMinutes: number };
  };
  queryLogs: (options: ViewerQueryInput & {
    source?: LogsSource;
    projection?: "summary";
    requestToken?: string;
  }) => Promise<LogsQueryResult>;
  getLocalLogsEvent: (id: string) => LogsDetailResult | Promise<LogsDetailResult>;
  getLocalLogsEventAsync: (id: string) => Promise<LogsDetailResult>;
  cancelLocalLogsQuery: (token: string) => boolean;
  getLogsCloudQueryScope: () => string;
};

const command = GetConvar("FIVEMESH_LOGS_VIEWER_COMMAND", "fmlogs").trim();
const acePermission = GetConvar("FIVEMESH_LOGS_VIEWER_ACE", "fivemesh.logs.view").trim();
const requests = createViewerRequests(canViewLogs);
const diagnostics = enableViewerDiagnostics();

const legacyCapabilities: ViewerCapabilities = { offline: false, defaultSource: "cloud", sources: ["cloud"], local: null };
const unavailableCapabilities: ViewerCapabilities = { offline: false, defaultSource: null, sources: [], local: null };

function sdkExports(): SdkExports {
  return exports[SDK_RESOURCE] as SdkExports;
}

function readCapabilities(): ViewerCapabilities {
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
        maxPageSize: local.maxPageSize,
      },
    };
  } catch {
    // Older SDKs expose queryLogs but have no local capability export.
    return legacyCapabilities;
  }
}

RegisterCommand(command, (player: number) => {
  if (player <= 0) {
    console.log(`[FiveMesh Logs] The /${command} command can only be used in game.`);
    return;
  }
  if (!canViewLogs(player)) {
    emitNet("chat:addMessage", player, {
      color: [220, 70, 70],
      args: ["FiveMesh Logs", "You are not allowed to view server logs."],
    });
    return;
  }
  const capabilities = readCapabilities();
  const session = requests.open(player);
  emitNet(OPEN_EVENT, player, { command, session, capabilities: {
    ...capabilities, ...(diagnostics && { diagnostics: true }),
  } });
}, false);

onNet(QUERY_EVENT, async (
  session: unknown, requestId: unknown, source: unknown, operation: unknown, payload: unknown,
) => {
  const player = Number(global.source);
  if (!Number.isInteger(player) || player <= 0 ||
      typeof session !== "string" || session.length !== 36 ||
      typeof requestId !== "string" || requestId.length < 8 || requestId.length > 128 ||
      (source !== "local" && source !== "cloud" && source !== "hybrid") ||
      (operation !== "query" && operation !== "detail" && operation !== "history") ||
      (operation === "history" && source !== "hybrid")) return;

  const detail = operation === "detail";
  const historyCursor = operation === "history" ? safeText((payload as ViewerQueryInput | null)?.cursor, 4096) ?? "" : undefined;
  let cloudDetails: LogsEvent[] = [];
  let cloudScope: string | undefined;
  const started = diagnostics ? performance.now() : 0;
  await requests.run<ViewerReply>(
    player, session, requestId, detail,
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
          return event ? { success: true, source, event }
            : failure("LOGS_EVENT_UNAVAILABLE", "Cloud details expired. Run the search again.");
        }
        const sdkStarted = diagnostics ? performance.now() : 0;
        const result = await (capabilities.local?.asyncDetail
          ? sdk.getLocalLogsEventAsync(payload) : sdk.getLocalLogsEvent(payload));
        if (diagnostics) recordViewerDiagnostic("detail.sdkResponseMs", performance.now() - sdkStarted);
        return result?.success ? result : sanitizeFailure(result);
      }

      let query: ViewerQueryInput;
      try {
        query = validateViewerQuery(payload);
        if (source !== "local" && query.targetPlayerId) {
          throw new ViewerQueryValidationError("Exact target filtering requires local Logs.");
        }
      } catch (error) {
        return failure("VALIDATION_ERROR", error instanceof ViewerQueryValidationError
          ? error.message
          : "The Logs query is invalid.");
      }

      if (source !== "cloud") {
        query.limit = Math.min(query.limit ?? 100, capabilities.local?.maxPageSize ?? 100);
      }
      request.cancel = () => {
        try {
          sdk.cancelLocalLogsQuery(request.token);
        } catch {
          // The SDK may have stopped while this request was active.
        }
      };
      const sdkStarted = diagnostics ? performance.now() : 0;
      if (source === "hybrid") cloudScope = sdk.getLogsCloudQueryScope();
      const result = await sdk.queryLogs(source !== "cloud"
        ? { ...query, source, projection: "summary", requestToken: request.token }
        : { ...query, source, requestToken: request.token });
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
        events: source === "hybrid" ? events.map((event) => event.origin === "cloud"
          ? { ...event, data: null, player_identifiers: null, target_player_identifiers: null }
          : event) : events,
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
            state: result.local.persistence.state, code: result.local.persistence.code,
            continuationBlocked: result.local.persistence.continuationBlocked,
          },
        },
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
    historyCursor,
  );
});

if (diagnostics) onNet(METRICS_EVENT, (session: unknown, sample: Partial<ViewerRenderSample> | null) => {
  const player = Number(global.source);
  if (!Number.isInteger(player) || player <= 0 || typeof session !== "string" ||
      !sample || (sample.operation !== "query" && sample.operation !== "history" && sample.operation !== "detail") ||
      ![sample.receiveToRenderMs, sample.actionToRenderMs].every(
        (value) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 60_000,
      ) || sample.receiveToRenderMs! > sample.actionToRenderMs! ||
      !requests.acceptDiagnostic(player, session)) return;
  recordViewerDiagnostic(`${sample.operation}.nuiReceiveToRenderMs`, sample.receiveToRenderMs!);
  recordViewerDiagnostic(`${sample.operation}.staffActionToRenderMs`, sample.actionToRenderMs!);
});

onNet(CANCEL_EVENT, (session: unknown, requestId: unknown) => {
  const player = Number(global.source);
  if (player <= 0 || !Number.isInteger(player) || typeof session !== "string" || session.length !== 36) return;
  if (requestId === undefined || requestId === null) requests.close(player, session);
  else if (typeof requestId === "string" && requestId.length <= 128) requests.cancel(player, session, requestId);
});

for (const event of ["playerJoining", "playerDropped"]) {
  on(event, () => requests.close(Number(global.source)));
}

on("onResourceStart", (resourceName: string) => {
  if (resourceName !== GetCurrentResourceName()) return;
  if (GetResourceState(SDK_RESOURCE) !== "started") {
    console.error(`[FiveMesh Logs] Required resource "${SDK_RESOURCE}" is not started.`);
    return;
  }
  console.log(`[FiveMesh Logs] Ready. Command: /${command}. ACE: ${acePermission}.`);
});

function canViewLogs(player: number): boolean {
  return Boolean(acePermission && GetPlayerName(String(player)) &&
    IsPlayerAceAllowed(String(player), acePermission));
}

function failure(code: string, message: string): LogsQueryFailure {
  return { success: false, error: { code, message } };
}

function sanitizeFailure(result: LogsQueryFailure | null | undefined): LogsQueryFailure {
  return {
    ...failure(
      safeText(result?.error?.code, 64) ?? "QUERY_FAILED",
      safeText(result?.error?.message, 300) ?? "FiveMesh Logs search failed.",
    ),
    requestId: safeText(result?.requestId, 128),
  };
}

function safeText(value: unknown, maximum: number): string | undefined {
  return typeof value === "string" && value ? value.slice(0, maximum) : undefined;
}
