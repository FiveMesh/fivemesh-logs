export type LogsLevel = "debug" | "info" | "warn" | "error" | "fatal";
export type LogsSource = "local" | "cloud" | "hybrid";

export type LogsIdentifierFilter = {
  owner: "player" | "target";
  key: string;
  value: string;
};

export type ViewerQueryInput = {
  from: string;
  to: string;
  level?: LogsLevel;
  eventType?: string;
  resource?: string;
  message?: string;
  playerId?: string;
  targetPlayerId?: string;
  identifier?: LogsIdentifierFilter;
  cursor?: string;
  limit?: number;
};

export type LogsEvent = {
  event_id: string;
  server_id: string | null;
  level: LogsLevel;
  event_type: string;
  occurred_at: string;
  ingested_at: string | null;
  received_at?: string;
  origin?: "local" | "cloud";
  player_id: string | null;
  target_player_id: string | null;
  player_identifiers: Record<string, string> | null;
  target_player_identifiers: Record<string, string> | null;
  resource: string | null;
  trace_id: string | null;
  environment: string | null;
  message: string;
  data: Record<string, unknown> | null;
};

export type LogsQuerySuccess = {
  success: true;
  events: LogsEvent[];
  pagination: {
    hasMore: boolean;
    nextCursor: string | null;
  };
  range: {
    from: string;
    to: string;
  };
  requestId?: string;
  source?: LogsSource;
  local?: {
    version: 1;
    search: "complete" | "scan_limit" | "time_limit";
    pageCursor: string;
    coverage: Array<"before_startup" | "age_expired" | "capacity_evicted" | "admission_dropped" |
      "before_persistence" | "persistent_retention" | "persistence_unavailable">;
    initializedAt: string;
    retentionCutoff: string;
    persistence?: { state: "observed" | "unavailable"; code?: string; continuationBlocked?: true };
  };
  hybrid?: {
    version: 2;
    cutoff: string;
    pageCursor: string;
    phase: "local" | "cloud";
    historical: "outside_range" | "available" | "pending" | "observed" | "failed";
    cloud?: { state: "observed"; range: { from: string; to: string }; retentionClipped: boolean }
      | { state: "failed"; code: string };
  };
};

export type LogsQueryFailure = {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
  requestId?: string;
};

export type LogsQueryResult = LogsQuerySuccess | LogsQueryFailure;
export type LogsDetailResult = { success: true; source: "local" | "hybrid"; event: LogsEvent } | LogsQueryFailure;
export type ViewerReply = LogsQueryResult | LogsDetailResult;

export type ViewerCapabilities = {
  offline: boolean;
  localOnly?: boolean;
  defaultSource: LogsSource | null;
  sources: LogsSource[];
  diagnostics?: true;
  local: null | {
    asyncDetail?: true;
    defaultQueryMinutes: number;
    maxAgeMinutes: number;
    maxPageSize: number;
  };
};

export type ViewerRenderSample = {
  operation: "query" | "history" | "detail";
  receiveToRenderMs: number;
  actionToRenderMs: number;
};

export type ViewerOpenMessage = {
  type: "open";
  payload: {
    command: string;
    session: string;
    capabilities: ViewerCapabilities;
  };
};

export type ViewerCloseMessage = {
  type: "close";
};
