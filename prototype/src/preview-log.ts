import type { LogsEvent, LogsLevel } from "../../src/shared/types";

export const DEFAULT_LOOKBACK_MINUTES = 60;

export type PreviewLevel = LogsLevel | "success";
export type PreviewLog = LogsEvent & {
  origin?: "local" | "cloud";
  previewLevel?: "success";
  playerLabel?: string;
  targetLabel?: string;
};

export function playerName(event: PreviewLog, target = false): string | null {
  const label = target
    ? (event.targetLabel ?? event.data?.target_player_name)
    : (event.playerLabel ?? event.data?.player_name);
  return typeof label === "string" && label.trim()
    ? label
    : ((target ? event.target_player_id : event.player_id) ?? null);
}

export function displayLevel(event: PreviewLog): PreviewLevel {
  return event.previewLevel ?? event.level;
}

export function newestFirst(a: LogsEvent, b: LogsEvent): number {
  return (
    b.occurred_at.localeCompare(a.occurred_at) ||
    b.event_id.localeCompare(a.event_id)
  );
}
