export type PageName = "logs" | "settings";
export const columns = [
  { id: "time", label: "Time", description: "When the event occurred" },
  { id: "level", label: "Level", description: "Event severity" },
  {
    id: "event",
    label: "Event",
    description: "Event name, such as player.join",
  },
  {
    id: "resource",
    label: "Resource",
    description: "FiveM resource that emitted the log",
  },
  {
    id: "player",
    label: "Player",
    description: "Source player and, when present, target player",
  },
  { id: "message", label: "Message", description: "Human-readable log text" },
] as const;
export type Column = (typeof columns)[number]["id"];
export const layouts = ["Compact", "Spacious"] as const;
export const windowSizes = {
  default: { label: "Default", width: 1200, height: 700 },
  large: { label: "Large", width: 1440, height: 840 },
  extraLarge: { label: "Extra large", width: 1600, height: 940 },
} as const;
export type WindowSize = keyof typeof windowSizes;
export type Preferences = {
  layout: (typeof layouts)[number];
  windowSize: WindowSize;
  columns: Column[];
};

const storageKey = "fivemesh.logs.preview.settings";
export const defaultPreferences: Preferences = {
  layout: "Spacious",
  windowSize: "default",
  columns: ["time", "level", "message"],
};

export function isWindowSize(value: unknown): value is WindowSize {
  return typeof value === "string" && Object.hasOwn(windowSizes, value);
}

export function readPreferences(): Preferences {
  try {
    const saved: Partial<Preferences> | null = JSON.parse(
      localStorage.getItem(storageKey) ?? "null",
    );
    if (!saved) return defaultPreferences;
    const savedColumns = saved.columns;
    const visible = Array.isArray(savedColumns)
      ? columns
          .filter(({ id }) => savedColumns.includes(id))
          .map(({ id }) => id)
      : [];
    return {
      layout:
        saved.layout === "Compact" ? "Compact" : defaultPreferences.layout,
      windowSize: isWindowSize(saved.windowSize)
        ? saved.windowSize
        : defaultPreferences.windowSize,
      columns: visible.length ? visible : defaultPreferences.columns,
    };
  } catch {
    return defaultPreferences;
  }
}

export function savePreferences(preferences: Preferences): boolean {
  try {
    localStorage.setItem(storageKey, JSON.stringify(preferences));
    return true;
  } catch {
    return false;
  }
}
