import type {
  LogsDetailResult,
  LogsLevel,
  LogsQueryResult,
  LogsSource,
  ViewerQueryInput,
} from "../shared/types";
import {
  matchesQuery,
  type Expression,
  type PreviewQuery,
} from "./advanced-query.ts";
import type { Transport } from "./transport.ts";

const levels: readonly LogsLevel[] = [
  "debug",
  "info",
  "warn",
  "error",
  "fatal",
];
const QUERY_INTERVAL_MS = 800;

function conjuncts(filter: Expression): Expression[] {
  return "terms" in filter && filter.operator === "AND"
    ? filter.terms.flatMap(conjuncts)
    : [filter];
}

function planQuery(query: PreviewQuery) {
  const { filter, ...input } = query;
  const request: ViewerQueryInput = input;
  const residual: Expression[] = [];
  for (const term of filter ? conjuncts(filter) : []) {
    if ("identifier" in term) {
      if (request.identifier)
        throw new Error(
          "The Logs bridge supports one exact identifier per search.",
        );
      request.identifier = term.identifier;
      continue;
    }
    if ("field" in term && term.operator === "=") {
      const value = term.values[0];
      if (value && value === value.trim()) {
        if (term.field === "level" && levels.includes(value as LogsLevel))
          request.level ??= value as LogsLevel;
        if (term.field === "event_type") request.eventType ??= value;
        if (term.field === "resource") request.resource ??= value;
        if (term.field === "player_id") request.playerId ??= value;
        if (term.field === "target_player_id") request.targetPlayerId ??= value;
      }
    }
    residual.push(term);
  }
  return { request, residual };
}

export function createNuiTransport(): Transport {
  const hostWindow = window as Window & {
    GetParentResourceName?: () => string;
  };
  const resource = hostWindow.GetParentResourceName?.();
  let queue = Promise.resolve();
  let nextQueryAt = 0;
  let session: string | null = null;
  let requests = 0;

  async function post<A>(
    route: "ready" | "close" | "query" | "history" | "detail" | "cancel",
    body: object = {},
  ): Promise<A> {
    if (!resource) throw new Error("The FiveM NUI bridge is unavailable.");
    const response = await fetch(`https://${resource}/${route}`, {
      method: "POST",
      headers: { "content-type": "application/json; charset=UTF-8" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error("The FiveM NUI callback failed.");
    return (await response.json()) as A;
  }

  /*
   * The client bridge serves one request at a time. Keep the queue occupied
   * until the server replies, even if the viewer has moved on, and cancel the
   * server-side work when the viewer abandons it.
   */
  function send<A>(
    route: "query" | "history" | "detail",
    source: LogsSource,
    input: unknown,
    signal: AbortSignal,
    paced: boolean,
  ): Promise<A> {
    const run = queue.then(async () => {
      signal.throwIfAborted();
      if (paced) {
        const delay = nextQueryAt - performance.now();
        if (delay > 0)
          await new Promise<void>((resolve) => setTimeout(resolve, delay));
        signal.throwIfAborted();
        nextQueryAt = performance.now() + QUERY_INTERVAL_MS;
      }
      const key = `r${(++requests).toString(36)}`;
      const cancel = () =>
        void post("cancel", { session, key }).catch(() => undefined);
      signal.addEventListener("abort", cancel, { once: true });
      try {
        return await post<A>(route, { session, source, key, input });
      } finally {
        signal.removeEventListener("abort", cancel);
      }
    });
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async function queryOnce(
    input: ViewerQueryInput,
    source: LogsSource,
    signal: AbortSignal,
  ): Promise<LogsQueryResult> {
    const first = await send<LogsQueryResult>("query", source, input, signal, true);
    const cursor = first.success && first.hybrid?.historical === "pending"
      ? first.pagination.nextCursor
      : null;
    if (!first.success || !cursor) return first;
    // Hybrid returned the recent Local rows; fill the rest of the page from Cloud.
    const history = await send<LogsQueryResult>(
      "history", "hybrid", { ...input, cursor }, signal, false,
    ).catch(() => null);
    if (!history?.success) {
      return { ...first, hybrid: { ...first.hybrid!, historical: "failed" } };
    }
    const seen = new Set(first.events.map((event) => event.event_id));
    return {
      ...history,
      events: [
        ...first.events,
        ...history.events.filter((event) => !seen.has(event.event_id)),
      ],
    };
  }

  return {
    nui: true,
    ready() {
      void post("ready").catch(() => undefined);
    },
    opened(payload) {
      session = payload.session ?? null;
    },
    close() {
      void post("close", { session }).catch(() => undefined);
      session = null;
    },
    async detail(eventId, source, signal) {
      return send<LogsDetailResult>("detail", source, eventId, signal, false);
    },
    async query(input, source, signal) {
      let plan: ReturnType<typeof planQuery>;
      try {
        plan = planQuery(input);
      } catch (error) {
        return {
          success: false,
          error: {
            code: "LOGS_FILTER_UNAVAILABLE",
            message:
              error instanceof Error
                ? error.message
                : "The Logs filter is unavailable.",
          },
        };
      }
      // Only Local filters on the exact target server-side; others match it below.
      if (source !== "local") delete plan.request.targetPlayerId;
      const result = await queryOnce(plan.request, source, signal);
      if (!result.success) return result;
      const events = result.events.map((event) => ({
        ...event,
        origin: event.origin ?? (source === "local" ? ("local" as const) : ("cloud" as const)),
      }));
      return {
        ...result,
        events: events.filter((event) =>
          plan.residual.every((term) => matchesQuery(event, term)),
        ),
      };
    },
  };
}
