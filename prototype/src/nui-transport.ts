import type {
  LogsLevel,
  LogsQueryResult,
  ViewerQueryInput,
} from "../../src/shared/types";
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

  async function post<A>(
    route: "ready" | "close" | "query",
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

  // Keep the queue occupied until the server replies, even if the viewer has moved on.
  function queryOnce(
    input: ViewerQueryInput,
    signal: AbortSignal,
  ): Promise<LogsQueryResult> {
    const run = queue.then(async () => {
      signal.throwIfAborted();
      const delay = nextQueryAt - performance.now();
      if (delay > 0)
        await new Promise<void>((resolve) => setTimeout(resolve, delay));
      signal.throwIfAborted();
      nextQueryAt = performance.now() + QUERY_INTERVAL_MS;
      return post<LogsQueryResult>("query", input);
    });
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  return {
    nui: true,
    ready() {
      void post("ready").catch(() => undefined);
    },
    close() {
      void post("close").catch(() => undefined);
    },
    async query(input, signal) {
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
      const result = await queryOnce(plan.request, signal);
      if (!result.success) return result;
      const events = result.events.map((event) => ({
        ...event,
        origin: "cloud" as const,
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
