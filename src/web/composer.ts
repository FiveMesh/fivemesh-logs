import {
  fields as sqlFields,
  parseCondition,
  sqlOperators,
  type Expression,
} from "./advanced-query.ts";
import { playerName, type PreviewLog } from "./preview-log.ts";

export const searchFields = {
  message: {
    label: "Message",
    shortcut: "message:",
    placeholder: "Text in the log message…",
  },
  level: {
    label: "Severity",
    shortcut: "level:",
    placeholder: "Choose a severity…",
  },
  event_type: {
    label: "Event type",
    shortcut: "event:",
    placeholder: "Event type…",
  },
  resource: {
    label: "Resource",
    shortcut: "resource:",
    placeholder: "Resource name…",
  },
  player_name: {
    label: "Player",
    shortcut: "player:",
    placeholder: "Player name or handle…",
  },
  target_player_name: {
    label: "Target player",
    shortcut: "target:",
    placeholder: "Target player name or handle…",
  },
  identifier: {
    label: "Player identifier",
    shortcut: "identifier:",
    placeholder: "Identifier key:value…",
  },
  target_identifier: {
    label: "Target identifier",
    shortcut: "target-identifier:",
    placeholder: "Target identifier key:value…",
  },
  event_id: {
    label: "Event ID",
    shortcut: "event-id:",
    placeholder: "Exact event ID…",
  },
  trace_id: {
    label: "Trace ID",
    shortcut: "trace:",
    placeholder: "Exact trace ID…",
  },
  sql: {
    label: "SQL condition",
    shortcut: "WHERE",
    placeholder: "e.g. level = 'error'",
  },
  text: { label: "Search text", shortcut: "", placeholder: "Search logs…" },
} as const;
export type SearchField = keyof typeof searchFields;
const fields = (Object.keys(searchFields) as SearchField[]).filter(
  (field) => field !== "text",
);
export function fieldShortcut(field: SearchField): string {
  return searchFields[field].shortcut;
}
const levels = ["debug", "info", "warn", "error", "fatal", "success"];
const identifierKeys = [
  "citizenid",
  "discord",
  "fivem",
  "license",
  "license2",
  "steam",
  "live",
  "xbl",
];
export type SearchContext = { rows?: readonly PreviewLog[]; preview?: boolean };

export type Filter = { id: number; field: SearchField; value: string };
type Entry = {
  field: SearchField | null;
  text: string;
  editing: number | null;
};
export type Composer = {
  items: Filter[];
  entry: Entry;
  open: boolean;
  catalog: boolean;
  selected: number;
  serial: number;
  error: string | null;
};
export type ComposerAction =
  | {
      kind:
        | "open"
        | "catalog"
        | "dismiss"
        | "accept"
        | "clear"
        | "back"
        | "reopen-last";
    }
  | { kind: "input"; value: string }
  | { kind: "move"; direction: 1 | -1 }
  | { kind: "pick"; index: number }
  | { kind: "edit"; filter: Filter }
  | { kind: "remove"; id: number };
type Suggestion = { label: string; hint?: string } & (
  | { type: "field"; field: SearchField }
  | { type: "value" | "prefix"; value: string }
);

const blank: Entry = { field: null, text: "", editing: null };
export const initialComposer: Composer = {
  items: [],
  entry: blank,
  open: false,
  catalog: false,
  selected: -1,
  serial: 0,
  error: null,
};

function sqlSuggestions(text: string): Suggestion[] {
  if (text.trim()) {
    try {
      parseCondition(text);
      return [
        ["AND", "Require both conditions"],
        ["OR", "Match either condition"],
      ].map(([label, hint]) => ({
        type: "prefix",
        label: label!,
        hint,
        value: `${text.trimEnd()} ${label} `,
      }));
    } catch {
      /* An incomplete condition can still have suggestions. */
    }
  }
  const masked = text.replace(/'(?:''|[^'])*(?:'|$)/g, (literal) =>
    "·".repeat(literal.length),
  );
  const tail =
    /(^|\b(?:AND|OR)\s+|\(\s*)([a-z_][a-z0-9_]*)?(?:\s+([!<>=a-z][!<>=a-z ]*))?\s*$/i.exec(
      masked,
    );
  if (
    !tail ||
    (tail[1]?.startsWith("(") && /\bIN\s*$/i.test(masked.slice(0, tail.index)))
  )
    return [];
  const prefix = text.slice(0, tail.index + tail[1]!.length);
  const field = tail[2]?.toLowerCase() ?? "";
  const operator = tail[3]?.trim().toUpperCase() ?? "";
  if (!sqlFields.some((candidate) => candidate === field))
    return sqlFields
      .filter((name) => name.startsWith(field))
      .map((label) => ({ type: "prefix", label, value: `${prefix}${label} ` }));
  return sqlOperators
    .filter(([label]) => label.startsWith(operator))
    .map(([label, hint]) => ({
      type: "prefix",
      label,
      hint,
      value: `${prefix}${field} ${label} ${label.endsWith("IN") ? "(" : ""}`,
    }));
}

export function suggestions(
  { entry: { field, text }, catalog }: Composer,
  context: SearchContext = {},
): Suggestion[] {
  const query = text.trim().toLowerCase();
  if (catalog || !field)
    return fields
      .filter(
        (name) =>
          catalog ||
          [fieldShortcut(name), searchFields[name].label, name].some((value) =>
            value.toLowerCase().startsWith(query),
          ),
      )
      .map((name) => ({
        type: "field",
        field: name,
        label: searchFields[name].label,
        hint: fieldShortcut(name),
      }));
  if (field === "sql") return sqlSuggestions(text);
  if (field === "identifier" || field === "target_identifier") {
    return query.includes(":")
      ? []
      : identifierKeys
          .filter((key) => key.startsWith(query))
          .map((key) => ({
            type: "prefix",
            value: `${key}:`,
            label: key,
            hint: "Identifier key",
          }));
  }
  const rows = context.rows ?? [];
  const selectValue =
    field === "event_type" || field === "resource"
      ? (row: PreviewLog) => row[field]
      : field === "player_name" || field === "target_player_name"
        ? (row: PreviewLog) => playerName(row, field === "target_player_name")
        : null;
  const values =
    field === "level"
      ? context.preview
        ? levels
        : levels.slice(0, -1)
      : selectValue
        ? [
            ...new Set(
              rows.map(selectValue).filter((value): value is string => !!value),
            ),
          ].sort()
        : [];
  return values
    .filter(
      (value) =>
        value.toLowerCase().includes(query) ||
        (field === "level" && value === "warn" && "warning".startsWith(query)),
    )
    .slice(0, 8)
    .map((value) => ({
      type: "value",
      value,
      label: field === "level" && value === "warn" ? "Warning" : value,
    }));
}

function expression({ field, value }: Filter): Expression {
  if (field === "text") return { text: value };
  if (field === "sql") return parseCondition(value);
  if (field === "identifier" || field === "target_identifier") {
    const pair = /^([a-z][a-z0-9_]{0,31}):(.+)$/i.exec(value);
    const exact = pair?.[2]?.trim();
    if (!pair || !exact || exact.length > 256)
      throw new Error(
        "Enter an identifier as key:value, with a value up to 256 characters.",
      );
    return {
      identifier: {
        owner: field === "identifier" ? "player" : "target",
        key: pair[1]!.toLowerCase(),
        value: exact,
      },
    };
  }
  if (field === "player_name" || field === "target_player_name") {
    const idField = field === "player_name" ? "player_id" : "target_player_id";
    return {
      operator: "OR",
      terms: ([field, idField] as const).map((candidate) => ({
        field: candidate,
        operator: "=",
        values: [value],
      })),
    };
  }
  if (field === "level" && !levels.includes(value))
    throw new Error("Choose a severity from the list.");
  return {
    field,
    operator: field === "message" ? "CONTAINS" : "=",
    values: [value],
  };
}

export function makeFilter({ items }: Composer): Expression | undefined {
  const terms = items.map(expression);
  return terms.length > 1 ? { operator: "AND", terms } : terms[0];
}

export function commitEntry(state: Composer): Composer {
  const { entry } = state;
  if (!entry.text.trim()) return state;
  const field = entry.field ?? "text";
  let value =
    field === "sql"
      ? entry.text.trim()
      : entry.text
          .trim()
          .replace(
            /^(?:"([^"]*)"|'([^']*)')$/,
            (_, double, single) => double ?? single,
          );
  if (!value) return { ...state, error: "Enter a value for the filter." };
  if (field === "level")
    value = value.toLowerCase() === "warning" ? "warn" : value.toLowerCase();
  const filter = { id: entry.editing ?? state.serial + 1, field, value };
  try {
    expression(filter);
  } catch (error) {
    return {
      ...state,
      error:
        error instanceof Error
          ? error.message
          : "The condition could not be read.",
    };
  }
  return {
    ...state,
    entry: blank,
    open: false,
    catalog: false,
    selected: -1,
    error: null,
    serial: Math.max(state.serial, filter.id),
    items: entry.editing
      ? state.items.map((item) => (item.id === filter.id ? filter : item))
      : [...state.items, filter],
  };
}

export function updateComposer(
  state: Composer,
  action: ComposerAction,
  context: SearchContext = {},
): Composer {
  const { entry } = state;
  switch (action.kind) {
    case "open":
      return state.open ? state : { ...state, open: true, selected: -1 };
    case "catalog":
      return state.open && state.catalog
        ? updateComposer(state, { kind: "dismiss" })
        : { ...state, open: true, catalog: true, selected: -1 };
    case "dismiss":
      return state.open
        ? { ...state, open: false, catalog: false, selected: -1 }
        : state;
    case "input": {
      const explicit = !entry.field
        ? /^\s*(WHERE\s+|[a-z][a-z-]*:)\s*/i.exec(action.value)
        : null;
      const prefix = explicit?.[1]?.trim().toLowerCase();
      const field =
        prefix === "where"
          ? "sql"
          : prefix === "source:"
            ? "event_type"
            : fields.find((name) => fieldShortcut(name) === prefix);
      const text =
        field && explicit
          ? action.value.slice(explicit[0].length)
          : action.value;
      return {
        ...state,
        entry: { ...entry, ...(field && { field }), text },
        open: true,
        catalog: false,
        selected: -1,
        error: null,
      };
    }
    case "move": {
      const count = suggestions(state, context).length;
      const selected = !count
        ? -1
        : !state.open || state.selected < 0
          ? action.direction === 1
            ? 0
            : count - 1
          : (state.selected + action.direction + count) % count;
      return { ...state, open: true, selected };
    }
    case "accept":
    case "pick": {
      const picked = suggestions(state, context)[
        action.kind === "pick" ? action.index : state.selected
      ];
      if (picked?.type === "field") {
        const base =
          state.catalog && entry.text.trim()
            ? commitEntry(state)
            : { ...state, error: null };
        if (base.error) return base;
        return {
          ...base,
          entry: { ...blank, field: picked.field },
          open: true,
          catalog: false,
          selected: -1,
          error: null,
        };
      }
      if (picked?.type === "prefix")
        return {
          ...state,
          entry: { ...entry, text: picked.value },
          selected: -1,
          error: null,
        };
      if (picked?.type === "value")
        return commitEntry({
          ...state,
          entry: { ...entry, text: picked.value },
        });
      return state;
    }
    case "back":
      return {
        ...state,
        entry: blank,
        open: true,
        catalog: false,
        selected: -1,
        error: null,
      };
    case "edit":
      return {
        ...state,
        entry: {
          field: action.filter.field,
          text: action.filter.value,
          editing: action.filter.id,
        },
        open: true,
        catalog: false,
        selected: -1,
        error: null,
      };
    case "reopen-last": {
      const filter = state.items.at(-1);
      return filter ? updateComposer(state, { kind: "edit", filter }) : state;
    }
    case "remove":
      return {
        ...state,
        items: state.items.filter((item) => item.id !== action.id),
        ...(entry.editing === action.id && { entry: blank }),
        open: false,
        catalog: false,
        selected: -1,
        error: null,
      };
    case "clear":
      return initialComposer;
  }
}
