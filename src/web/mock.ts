import type {
  LogsQueryFailure,
  LogsQuerySuccess,
  ViewerOpenMessage,
} from "../shared/types";
import { matchesQuery } from "./advanced-query.ts";
import { newestFirst, type PreviewLog } from "./preview-log.ts";
import type { Transport } from "./transport.ts";

const minutes = 60_000;
const players: Record<string, string> = {
  "4": "RileyFox",
  "8": "NoahK",
  "12": "Jamie Park",
  "18": "CaseyMoon",
  "19": "AlexRios",
  "24": "DrewLane",
  "27": "Mara Vale",
  "31": "Ellis Ford",
  "42": "AlexRiver",
  "56": "SamVale",
  "87": "MiaStone",
};
const templates = [
  [
    "warn",
    "inventory.transfer.rejected",
    "ox_inventory",
    "Transfer rejected · target inventory is full",
    "18",
    "42",
  ],
  [
    "info",
    "player.connected",
    "fivemesh-sdk",
    "Mara Vale connected to the server",
    "27",
    null,
  ],
  [
    "info",
    "staff.report.claimed",
    "demo_core",
    "Report #218 claimed by staff",
    "4",
    "31",
  ],
  [
    "error",
    "banking.transfer.failed",
    "demo_banking",
    "Bank transfer failed · insufficient funds",
    "31",
    "24",
  ],
  [
    "debug",
    "inventory.stash.opened",
    "ox_inventory",
    "Opened police evidence storage",
    "12",
    null,
  ],
  [
    "info",
    "vehicle.impounded",
    "demo_garage",
    "Test vehicle moved to impound",
    "12",
    "8",
  ],
  [
    "info",
    "character.loaded",
    "demo_core",
    "Character Noah Reed loaded",
    "8",
    null,
  ],
  [
    "warn",
    "staff.player.warned",
    "demo_core",
    "Staff warning issued for combat logging",
    "4",
    "19",
  ],
  [
    "info",
    "banking.deposit.completed",
    "demo_banking",
    "Cash deposit completed · $1,250",
    "24",
    null,
  ],
  [
    "info",
    "player.disconnected",
    "fivemesh-sdk",
    "Ellis Ford disconnected · client quit",
    "19",
    null,
  ],
  [
    "debug",
    "inventory.item.moved",
    "ox_inventory",
    "First aid kit moved to slot 8",
    "18",
    null,
  ],
  [
    "info",
    "staff.report.resolved",
    "demo_core",
    "Report #214 marked as resolved",
    "4",
    "16",
  ],
] as const;
const recentEvents = [
  [0, "info", "player.join", "session", "Player connected", "42", null],
  [15, "success", "vehicle.save", "garage", "Vehicle saved", "87", null],
  [
    83,
    "warn",
    "inventory.sync",
    "inventory",
    "Inventory sync delayed",
    "42",
    null,
  ],
  [
    176,
    "error",
    "resource.start",
    "server-core",
    "Resource failed to start",
    null,
    null,
  ],
  [202, "info", "player.leave", "session", "Player disconnected", "19", null],
  [
    277,
    "success",
    "snapshot.save",
    "persistence",
    "Server snapshot saved",
    null,
    null,
  ],
  [
    359,
    "info",
    "resource.restart",
    "server-core",
    "Resource restarted",
    null,
    null,
  ],
  [387, "info", "player.spawn", "session", "Player spawned", "8", null],
  [470, "success", "vehicle.store", "garage", "Vehicle stored", "87", null],
  [
    546,
    "warn",
    "database.slow",
    "persistence",
    "Slow database response",
    null,
    null,
  ],
  [
    559,
    "info",
    "report.open",
    "admin-tools",
    "Admin opened player report",
    "19",
    "8",
  ],
  [643, "info", "item.transfer", "inventory", "Item transferred", "42", "87"],
  [
    711,
    "success",
    "player.save",
    "persistence",
    "Player data saved",
    "8",
    null,
  ],
  [
    794,
    "error",
    "inventory.request",
    "inventory",
    "Inventory request failed",
    "87",
    null,
  ],
  [866, "info", "player.join", "session", "Player connected", "56", null],
  [
    935,
    "warn",
    "resource.tick",
    "server-core",
    "Resource tick exceeded budget",
    null,
    null,
  ],
  [1017, "info", "player.leave", "session", "Player disconnected", "56", null],
] as const;

function mockIdentifiers(playerId: string | null) {
  return playerId
    ? { citizenid: `demo-${playerId}`, discord: `demo-discord-${playerId}` }
    : null;
}

function makeEvent(
  index: number,
  date: number,
  origin: "local" | "cloud",
  template: readonly [
    PreviewLog["level"] | "success",
    string,
    string,
    string,
    string | null,
    string | null,
  ] = templates[index % templates.length]!,
): PreviewLog {
  const [level, event_type, resource, message, player_id, target_player_id] =
    template;
  return {
    event_id: `demo_${origin}_${String(index).padStart(6, "0")}`,
    origin,
    level: level === "success" ? "info" : level,
    event_type,
    resource,
    message,
    player_id,
    target_player_id,
    ...(level === "success" && { previewLevel: "success" as const }),
    ...(player_id && players[player_id] && { playerLabel: players[player_id] }),
    ...(target_player_id &&
      players[target_player_id] && { targetLabel: players[target_player_id] }),
    occurred_at: new Date(date).toISOString(),
    ingested_at: new Date(
      date + (origin === "local" ? 16 : 94_000),
    ).toISOString(),
    server_id: "demo-server",
    player_identifiers: mockIdentifiers(player_id),
    target_player_identifiers: mockIdentifiers(target_player_id),
    trace_id: `demo-trace-${index}`,
    environment: "preview",
    data: target_player_id
      ? {
          sourcePlayerId: Number(player_id),
          targetPlayerId: Number(target_player_id),
        }
      : {
          event: event_type,
          ...(player_id && { playerId: Number(player_id) }),
        },
  };
}

type Cursor = { occurredAt: string; eventId: string };
const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));
const failure = (code: string, message: string): LogsQueryFailure => ({
  success: false,
  error: { code, message },
});

export function createMockTransport(): Transport {
  const since = Date.now();
  const events = [
    ...recentEvents.map(([offset, ...template], i) =>
      makeEvent(
        100 + i,
        since - 10_000 - offset * 1_000,
        i < 12 ? "local" : "cloud",
        template,
      ),
    ),
    ...Array.from({ length: 53 }, (_, i) =>
      makeEvent(i, since - (18 + i * 2) * minutes, "cloud"),
    ),
    ...[4, 5, 8, 12, 18, 30, 48, 72, 96, 120, 144].map((hours, i) =>
      makeEvent(200 + i, since - hours * 60 * minutes, "cloud"),
    ),
  ];
  const cursors = new Map<string, Cursor>();
  let nextCursor = 0;
  let arrivals = 0;
  let visible = false;

  function open() {
    visible = true;
    cursors.clear();
    const data: ViewerOpenMessage = {
      type: "open",
      payload: {
        command: "fmlogs",
        session: "00000000-0000-4000-8000-000000000000",
        capabilities: {
          offline: false,
          defaultSource: "hybrid",
          sources: ["hybrid", "local", "cloud"],
          local: {
            asyncDetail: true,
            defaultQueryMinutes: 60,
            maxAgeMinutes: 360,
            maxPageSize: 100,
          },
        },
      },
    };
    window.postMessage(data, location.origin);
  }

  function ingest(until: number) {
    const count = Math.max(0, Math.floor((until - since) / 2_500));
    for (let i = Math.max(arrivals + 1, count - 199); i <= count; i++) {
      events.unshift(makeEvent(1000 + i, since + i * 2_500, "local"));
    }
    arrivals = Math.max(arrivals, count);
    if (events.length > 600) events.length = 600;
  }

  function issue(event: PreviewLog) {
    const id = `mock:${++nextCursor}`;
    cursors.set(id, { occurredAt: event.occurred_at, eventId: event.event_id });
    if (cursors.size > 200) cursors.delete(cursors.keys().next().value!);
    return id;
  }

  return {
    ready: open,
    reopen: open,
    close() {
      visible = false;
      window.postMessage({ type: "close" }, location.origin);
    },
    async detail(eventId) {
      await sleep(80);
      const event = events.find((item) => item.event_id === eventId);
      return event
        ? { success: true, source: "local", event }
        : failure("LOGS_EVENT_UNAVAILABLE", "The event is no longer retained.");
    },
    async query(input, source) {
      if (!visible)
        return failure("VIEWER_CLOSED", "Open the Logs viewer to search.");
      const cursor = input.cursor ? cursors.get(input.cursor) : undefined;
      if (input.cursor && !cursor)
        return failure(
          "LOGS_STALE_CURSOR",
          "Apply filters to reload the events.",
        );
      const { from, to, limit = 20 } = input;
      ingest(Date.now());
      const matches = events
        .filter(
          (event) =>
            event.occurred_at >= from &&
            event.occurred_at <= to &&
            (!cursor ||
              event.occurred_at < cursor.occurredAt ||
              (event.occurred_at === cursor.occurredAt &&
                event.event_id.localeCompare(cursor.eventId) < 0)) &&
            (source === "hybrid" || (event.origin ?? "cloud") === source) &&
            matchesQuery(event, input.filter),
        )
        .sort(newestFirst);
      const batch = matches.slice(0, limit);
      const next = matches.length > limit ? issue(batch.at(-1)!) : null;
      await sleep(140);
      return {
        success: true,
        // Local and Hybrid return summaries; the inspector loads the full event.
        events:
          source === "cloud"
            ? batch
            : batch.map((event) => ({ ...event, data: null })),
        range: { from, to },
        pagination: { hasMore: next !== null, nextCursor: next },
      } satisfies LogsQuerySuccess;
    },
  };
}
