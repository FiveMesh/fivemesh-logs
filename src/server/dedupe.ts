import type { LogsEvent } from "../shared/types";

export function dedupeLogEvents(events: LogsEvent[]): LogsEvent[] {
  const seen = new Set<string>();
  return events.filter((event) => {
    const key = JSON.stringify([event.server_id, event.event_id]);
    if (!event.event_id || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
