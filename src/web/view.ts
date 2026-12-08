import { View } from "@effect/ui";
import { extractImageUrls } from "./image-urls.ts";
import { highlightSql } from "./advanced-query.ts";
import type { Html } from "@effect/ui/html";
import {
  maxLookback,
  rangeShortLabels,
  sourceLabels as sources,
  timeRanges,
  searchContext,
  type DetailState,
  type Message,
  type Model,
} from "./model.ts";
import type { LogsSource } from "../shared/types";
import { searchFields, suggestions, type ComposerAction } from "./composer.ts";
import {
  columns,
  defaultPreferences,
  isWindowSize,
  layouts,
  windowSizes,
  type Column,
  type PageName,
  type Preferences,
} from "./preferences.ts";
import {
  displayLevel,
  playerName,
  type PreviewLevel,
  type PreviewLog,
} from "./preview-log.ts";
import logo from "./fivemesh-mark.png";

type Tag =
  | "aside"
  | "button"
  | "code"
  | "dd"
  | "div"
  | "dl"
  | "dt"
  | "footer"
  | "form"
  | "h1"
  | "h2"
  | "header"
  | "img"
  | "input"
  | "kbd"
  | "label"
  | "li"
  | "main"
  | "nav"
  | "option"
  | "p"
  | "path"
  | "pre"
  | "section"
  | "select"
  | "small"
  | "span"
  | "strong"
  | "svg"
  | "table"
  | "tbody"
  | "td"
  | "th"
  | "thead"
  | "time"
  | "tr"
  | "ul";
type Attrs = {
  key?: string;
  attrs?: Record<string, string>;
  class?: string;
  click?: () => Message;
  change?: (value: string) => Message;
  check?: (checked: boolean) => Message;
  focus?: () => Message;
  keyDown?: (key: Html.KeyPayload) => Message | undefined;
  submit?: () => Message;
  value?: string;
  checked?: boolean;
  disabled?: boolean;
};
type Element = (
  tag: Tag,
  props: Attrs | null,
  ...children: View.Input<Message>[]
) => View.Element<Message>;

function elements(h: Html.H<Message>): Element {
  return (tag, props, ...children) => {
    const change = props?.change;
    const check = props?.check;
    let input = h.input;
    if (tag === "input") {
      if (change)
        input = input
          .value(props.value ?? "")
          .on("input", ({ value }) => change(value));
      if (check)
        input = input
          .checked(props.checked ?? false)
          .on("change", ({ checked }) => check(checked));
      if (props?.click) input = input.on("click", props.click);
      if (props?.focus) input = input.on("focus", props.focus);
      if (props?.keyDown)
        input = input.on("keydown", props.keyDown, { preventDefault: true });
    }
    const node: View.ElementBuilder<Message, never, any, any> =
      tag === "input"
        ? input
        : tag === "select" && change
          ? h.select
              .value(props.value ?? "")
              .on("change", ({ value }) => change(value))
          : tag === "button" && props?.click
            ? h.button.on("click", props.click)
            : tag === "div" && props?.click
              ? h.div.on("click", props.click)
              : tag === "form" && props?.submit
                ? h.form.on("submit", props.submit)
                : h[tag];
    return View.build(
      View.withFields(node, {
        elementKey: props?.key,
        elementAttrs: {
          ...props?.attrs,
          ...(props?.class && { class: props.class }),
          ...(props?.disabled && { disabled: "" }),
        },
      }),
      children,
    );
  };
}

const pageNames: Record<PageName, string> = {
  logs: "Logs Explorer",
  settings: "Settings",
};
const time = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
const utc = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
});
const now = () => Date.now();
const option = (el: Element, value: string, label: string) =>
  el("option", { key: value, attrs: { value } }, label);
const levelLabel = (level: PreviewLevel) =>
  level === "warn" ? "Warning" : level[0]!.toUpperCase() + level.slice(1);
const iconPaths = {
  logs: "M4 5h16M4 12h16M4 19h16",
  search: "M20 20l-4.1-4.1M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z",
  filter: "M4 6h16M7 12h10M10 18h4",
  clock: "M12 9v4l2.5 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
  clear: "m6 6 12 12M18 6 6 18",
  next: "m9 6 6 6-6 6",
  settings:
    "M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
  restore: "M3 12a9 9 0 1 1 2.7 6.4M3 12V6m0 6h6",
  chevron: "m6 9 6 6 6-6",
  check: "m5 12 5 5 9-10",
} as const;

function icon(el: Element, name: keyof typeof iconPaths) {
  return el(
    "svg",
    {
      class: "icon",
      attrs: {
        viewBox: "0 0 24 24",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "1.65",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "aria-hidden": "true",
      },
    },
    el("path", { attrs: { d: iconPaths[name] } }),
  );
}

function severity(el: Element, row: PreviewLog) {
  const level = displayLevel(row);
  return el("span", { class: `level ${level}` }, levelLabel(level));
}

function settingsPage(el: Element, model: Model) {
  const { preferences } = model;
  const change = (changes: Partial<Omit<Preferences, "columns">>): Message => ({
    _tag: "SettingsChanged",
    changes,
    at: now(),
  });
  return el(
    "main",
    { key: "settings", class: "workspace settings-page" },
    el("h1", { class: "settings-title" }, "Settings"),
    el(
      "div",
      { class: "settings-content" },
      el(
        "div",
        { class: "settings-layout" },
        el(
          "section",
          { class: "settings-section" },
          el("h2", { class: "settings-category" }, "General"),
          el(
            "div",
            { class: "setting-row" },
            el(
              "div",
              { class: "setting-copy" },
              el("span", { attrs: { id: "layout-label" } }, "Layout"),
              el(
                "p",
                { attrs: { id: "layout-help" } },
                "Compact fits more log rows on screen. Spacious keeps the current spacing.",
              ),
            ),
            el(
              "div",
              {
                class: "layout-options",
                attrs: {
                  role: "radiogroup",
                  "aria-labelledby": "layout-label",
                  "aria-describedby": "layout-help",
                },
              },
              ...layouts.map((layout) =>
                el(
                  "label",
                  { key: layout },
                  el("input", {
                    class: "visually-hidden",
                    attrs: { type: "radio", name: "layout" },
                    checked: preferences.layout === layout,
                    check: () => change({ layout }),
                  }),
                  el("span", null, layout),
                ),
              ),
            ),
          ),
          el(
            "div",
            { class: "setting-row" },
            el(
              "div",
              { class: "setting-copy" },
              el("label", { attrs: { for: "window-size" } }, "Window size"),
              el(
                "p",
                { attrs: { id: "window-size-help" } },
                "Choose Default (1200 × 700), Large (1440 × 840), or Extra large (1600 × 940).",
              ),
            ),
            el(
              "select",
              {
                attrs: {
                  id: "window-size",
                  "aria-describedby": "window-size-help",
                },
                value: preferences.windowSize,
                change: (value) =>
                  change({
                    windowSize: isWindowSize(value)
                      ? value
                      : defaultPreferences.windowSize,
                  }),
              },
              ...Object.entries(windowSizes).map(
                ([id, { label, width, height }]) =>
                  option(el, id, `${label} · ${width} × ${height}`),
              ),
            ),
          ),
        ),
        el(
          "section",
          { class: "settings-section" },
          el("h2", { class: "settings-category" }, "Logs Explorer"),
          el(
            "div",
            { class: "columns-heading" },
            el("span", null, "Visible columns"),
            el(
              "span",
              { class: "settings-category" },
              `${preferences.columns.length} of ${columns.length} shown`,
            ),
          ),
          ...columns.map(({ id, label, description }) => {
            const checked = preferences.columns.includes(id);
            return el(
              "label",
              { key: id, class: "column-setting" },
              el("input", {
                checked,
                disabled: checked && preferences.columns.length === 1,
                attrs: {
                  type: "checkbox",
                  "aria-label": label,
                  "aria-describedby": `column-help-${id}`,
                },
                check: (visible) => ({
                  _tag: "ColumnVisibilityChanged",
                  column: id,
                  visible,
                  at: now(),
                }),
              }),
              el(
                "span",
                null,
                el("span", null, label),
                el(
                  "small",
                  { attrs: { id: `column-help-${id}` } },
                  description,
                ),
              ),
            );
          }),
        ),
      ),
      el(
        "p",
        {
          class: model.preferenceSaveFailed ? "notice" : "visually-hidden",
          attrs: { role: "status" },
        },
        model.preferenceSaveFailed
          ? "Settings could not be saved for your next visit."
          : "",
      ),
      el(
        "footer",
        { class: "settings-actions" },
        el(
          "button",
          {
            class: "restore-defaults",
            attrs: { type: "button" },
            click: () => ({ _tag: "RestoreDefaults", at: now() }),
          },
          icon(el, "restore"),
          "Restore defaults",
        ),
      ),
    ),
  );
}

function searchBar(el: Element, model: Model) {
  const { composer } = model;
  const { entry } = composer;
  const context = searchContext(model);
  const matches = composer.open ? suggestions(composer, context) : [];
  const choosingField = composer.catalog || !entry.field;
  const menuName = choosingField
    ? "Search filters"
    : entry.field === "sql"
      ? "SQL suggestions"
      : "Suggested values";
  const active = matches[composer.selected]
    ? `filter-choice-${composer.selected}`
    : undefined;
  const action = (action: ComposerAction): Message => ({
    _tag: "ComposerChanged",
    action,
    at: now(),
  });
  const search = (): Message => ({ _tag: "Search", at: now() });
  const sqlText = (text: string) =>
    highlightSql(text).map(({ value, kind }) =>
      kind ? el("span", { class: `sql-${kind}` }, value) : value,
    );
  const chips = composer.items
    .filter((item) => item.id !== entry.editing)
    .map((filter) => {
      const { label, shortcut } = searchFields[filter.field];
      return el(
        "span",
        { key: String(filter.id), class: "filter-chip" },
        el(
          "button",
          {
            class: "chip-edit",
            attrs: {
              type: "button",
              "data-focus-filter": "",
              title: filter.value,
              "aria-label": `Edit ${label}`,
            },
            click: () => action({ kind: "edit", filter }),
          },
          shortcut
            ? el(
                "strong",
                { class: filter.field === "sql" ? "sql-keyword" : "" },
                shortcut,
              )
            : null,
          el(
            "span",
            {
              class:
                filter.field === "sql"
                  ? "chip-value sql-chip-value"
                  : "chip-value",
            },
            ...(filter.field === "sql"
              ? sqlText(filter.value)
              : [filter.value]),
          ),
        ),
        el(
          "button",
          {
            class: "chip-remove",
            attrs: { type: "button", "aria-label": `Remove ${label}` },
            click: () => action({ kind: "remove", id: filter.id }),
          },
          "×",
        ),
      );
    });
  const field = entry.field ? searchFields[entry.field] : null;
  const isSql = entry.field === "sql";
  const placeholder = field?.placeholder ?? "Search logs…";
  function keyDown(key: Html.KeyPayload): Message | undefined {
    if (key.composing) return;
    if (key.key === "ArrowDown" || key.key === "ArrowUp") {
      return action({
        kind: "move",
        direction: key.key === "ArrowDown" ? 1 : -1,
      });
    }
    if (key.key === "Escape" && composer.open)
      return action({ kind: "dismiss" });
    if (key.key === "Tab" && !key.shift) {
      if (active) return action({ kind: "accept" });
      if (matches.length && entry.text.trim())
        return action({ kind: "pick", index: 0 });
    }
    if (key.key === "Backspace" && entry.field && !entry.text)
      return action({ kind: "back" });
    if (
      key.key === "Backspace" &&
      !entry.field &&
      !entry.text &&
      composer.items.length
    )
      return action({ kind: "reopen-last" });
    if (key.key === "Enter")
      return active ? action({ kind: "accept" }) : search();
  }
  return el(
    "form",
    { class: "query-editor", submit: search },
    el(
      "div",
      { class: "composer-toolbar" },
      el(
        "div",
        { class: "composer-input", attrs: { "data-composer": "" } },
        el(
          "div",
          { class: "composer-bar" },
          icon(el, "search"),
          el(
            "div",
            { class: "composer-fields" },
            chips.length
              ? el(
                  "div",
                  {
                    key: "chips",
                    class: "composer-chips",
                    attrs: { "data-filter-chips": "" },
                  },
                  ...chips,
                )
              : null,
            el(
              "div",
              { key: "entry", class: "filter-entry" },
              field?.shortcut
                ? el(
                    "span",
                    {
                      class: isSql ? "entry-field sql-keyword" : "entry-field",
                    },
                    field.shortcut,
                  )
                : null,
              el(
                "div",
                {
                  class: isSql ? "composer-value sql-input" : "composer-value",
                },
                isSql && entry.text
                  ? el(
                      "div",
                      {
                        class: "sql-highlight",
                        attrs: { "aria-hidden": "true" },
                      },
                      el("span", null, ...sqlText(entry.text)),
                    )
                  : null,
                el("input", {
                  key: "filter-value",
                  class: isSql && entry.text ? "sql-highlighted" : "",
                  value: entry.text,
                  change: (value) => action({ kind: "input", value }),
                  focus: () => action({ kind: "open" }),
                  click: () => action({ kind: "open" }),
                  keyDown,
                  attrs: {
                    id: "advanced-filter",
                    role: "combobox",
                    "aria-label": "Search logs",
                    "aria-autocomplete": "list",
                    "aria-expanded": String(matches.length > 0),
                    "aria-controls": "filter-suggestions",
                    ...(active && { "aria-activedescendant": active }),
                    ...(composer.error && {
                      "aria-invalid": "true",
                      "aria-describedby": "composer-error",
                    }),
                    placeholder,
                    autocomplete: "off",
                    spellcheck: "false",
                    maxlength: "450",
                  },
                }),
              ),
            ),
          ),
          el(
            "div",
            { class: "composer-actions" },
            composer.items.length || entry.text || entry.field
              ? el(
                  "button",
                  {
                    class: "clear-search",
                    attrs: {
                      type: "button",
                      "data-focus-filter": "",
                      "aria-label": "Clear search",
                      title: "Clear search",
                    },
                    click: () => action({ kind: "clear" }),
                  },
                  icon(el, "clear"),
                )
              : null,
            el(
              "button",
              {
                class: "filter-browse",
                attrs: {
                  type: "button",
                  "data-focus-filter": "",
                  "aria-label": "Filters",
                  title: "Filters",
                  "aria-expanded": String(choosingField && matches.length > 0),
                  "aria-controls": "filter-suggestions",
                  "aria-haspopup": "listbox",
                },
                click: () => action({ kind: "catalog" }),
              },
              icon(el, "filter"),
              el("span", null, "Filters"),
            ),
          ),
        ),
        el(
          "div",
          {
            class: "composer-menu",
            attrs: {
              id: "filter-suggestions",
              role: "listbox",
              "aria-label": menuName,
              ...(matches.length === 0 && { hidden: "" }),
            },
          },
          el(
            "div",
            { class: "suggestion-heading", attrs: { "aria-hidden": "true" } },
            choosingField ? "Add a filter" : menuName,
          ),
          ...matches.map(({ label, hint }, index) =>
            el(
              "div",
              {
                key: `filter-choice-${index}`,
                class: "suggestion",
                attrs: {
                  role: "option",
                  id: `filter-choice-${index}`,
                  "aria-selected": String(index === composer.selected),
                  "data-focus-filter": "",
                },
                click: () => action({ kind: "pick", index }),
              },
              el("span", null, label),
              hint ? el("code", null, hint) : null,
              index === composer.selected
                ? el("kbd", { attrs: { "aria-hidden": "true" } }, "↵")
                : null,
            ),
          ),
        ),
      ),
      rangePicker(el, model),
      el(
        "button",
        { class: "primary apply", attrs: { type: "submit" } },
        "Search",
      ),
    ),
    composer.error
      ? el(
          "p",
          {
            class: "sql-error",
            attrs: { id: "composer-error", role: "alert" },
          },
          composer.error,
        )
      : null,
  );
}

function showValue(el: Element, row: PreviewLog, column: Column) {
  switch (column) {
    case "time":
      return el(
        "time",
        { class: "occurred", attrs: { datetime: row.occurred_at } },
        time.format(new Date(row.occurred_at)),
      );
    case "level":
      return severity(el, row);
    case "event":
      return el("span", { class: "column-value" }, row.event_type);
    case "resource":
      return el("span", { class: "column-value" }, row.resource ?? "—");
    case "player": {
      const source = playerName(row);
      const target = playerName(row, true);
      const players = target ? `${source ?? "—"} → ${target}` : (source ?? "—");
      return el(
        "span",
        { class: "column-value player-cell", attrs: { title: players } },
        players,
      );
    }
    case "message":
      return el("span", { class: "column-value" }, row.message);
  }
}

function rangePicker(el: Element, model: Model) {
  const open = model.rangeMenu;
  const maximum = maxLookback(model);
  const current = timeRanges.find(([minutes]) => minutes === model.lookback);
  const limited = timeRanges.some(([minutes]) => minutes > maximum);
  return el(
    "div",
    { class: "range-control", attrs: { "data-range-picker": "" } },
    el(
      "button",
      {
        class: "range-picker range-button",
        attrs: {
          type: "button",
          "aria-label": "Time range",
          title: current?.[1] ?? "Time range",
          "aria-haspopup": "listbox",
          "aria-expanded": String(open),
          "aria-controls": "range-menu",
          "data-lookback": String(model.lookback),
        },
        click: () => ({ _tag: "RangeMenu", open: !open, at: now() }),
      },
      icon(el, "clock"),
      el("span", { class: "range-value" }, current?.[1] ?? rangeShortLabels[model.lookback]),
      icon(el, "chevron"),
    ),
    el(
      "div",
      {
        class: "range-menu",
        attrs: {
          id: "range-menu",
          role: "listbox",
          "aria-label": "Time range",
          ...(!open && { hidden: "" }),
        },
      },
      ...timeRanges.map(([minutes, label]) => {
        const selected = minutes === model.lookback;
        const unavailable = minutes > maximum;
        return el(
          "button",
          {
            key: `range-${minutes}`,
            class: "range-option",
            attrs: {
              type: "button",
              role: "option",
              "aria-selected": String(selected),
              ...(unavailable && { "aria-disabled": "true", title: "Beyond local retention" }),
            },
            disabled: unavailable,
            click: () => ({ _tag: "RangeChanged", minutes, at: now() }),
          },
          el("span", { class: "range-check" }, selected ? icon(el, "check") : null),
          el("span", null, label),
          el("code", null, rangeShortLabels[minutes]),
        );
      }),
      limited
        ? el(
            "p",
            { class: "range-note" },
            `Local history keeps ${formatSpan(maximum)}.`,
          )
        : null,
    ),
  );
}

function formatSpan(minutes: number) {
  if (minutes % 1_440 === 0) return minutes === 1_440 ? "1 day" : `${minutes / 1_440} days`;
  if (minutes % 60 === 0) return minutes === 60 ? "1 hour" : `${minutes / 60} hours`;
  return `${minutes} minutes`;
}

function sourcePicker(el: Element, model: Model) {
  if (model.capabilities.sources.length < 2) return null;
  return el(
    "label",
    { class: "range-picker source-picker" },
    el(
      "select",
      {
        attrs: { "aria-label": "Logs source" },
        value: model.source,
        change: (value) => ({
          _tag: "SourceChanged",
          source: model.capabilities.sources.includes(value as LogsSource)
            ? (value as LogsSource)
            : model.source,
          at: now(),
        }),
      },
      ...(["hybrid", "local", "cloud"] as const)
        .filter((source) => model.capabilities.sources.includes(source))
        .map((source) => option(el, source, sources[source])),
    ),
  );
}

function logsPage(el: Element, model: Model) {
  const { detail, search } = model;
  const active = model.work?.job;
  const busy = Boolean(active);
  const visible = columns.filter(({ id }) =>
    model.preferences.columns.includes(id),
  );
  const content = el(
    "section",
    { class: "result explorer-list" },
    searchBar(el, model),
    search.alert && !search.error
      ? el(
          "div",
          { class: "notice storage-alert", attrs: { role: "alert" } },
          search.alert,
          el(
            "button",
            {
              class: "secondary",
              attrs: { type: "button" },
              click: () => ({ _tag: "Search", at: now() }),
            },
            "Search again",
          ),
        )
      : null,
    search.notice && !search.error
      ? el(
          "p",
          { class: "coverage-note", attrs: { role: "status" } },
          search.notice,
        )
      : null,
    search.error
      ? el(
          "div",
          { class: "notice", attrs: { role: "status" } },
          search.error,
          el(
            "button",
            {
              class: "secondary",
              attrs: { type: "button" },
              click: () => ({ _tag: "Retry", at: now() }),
            },
            "Retry",
          ),
        )
      : null,
    el(
      "div",
      {
        class: "table-scroll",
        attrs: {
          id: "log-scroll",
          role: "region",
          "aria-label": "Search results",
          "aria-busy": String(busy),
          tabindex: "0",
          "data-search-version": String(search.version),
        },
      },
      search.rows.length
        ? el(
            "table",
            { class: `log-table columns-${visible.length}` },
            el(
              "thead",
              null,
              el(
                "tr",
                null,
                ...visible.map(({ id, label }) =>
                  el(
                    "th",
                    {
                      key: id,
                      class: `col-${id}`,
                      attrs: { scope: "col" },
                    },
                    id === "player" ? "Player · Source → Target" : label,
                  ),
                ),
              ),
            ),
            el(
              "tbody",
              null,
              ...search.rows.map((row) => {
                const selected = row.event_id === detail?.event_id;
                return el(
                  "tr",
                  { key: row.event_id, class: selected ? "selected" : "" },
                  ...visible.map(({ id }, index) => {
                    const value = showValue(el, row, id);
                    return el(
                      "td",
                      { key: id, class: `col-${id}` },
                      index + 1 === visible.length
                        ? el(
                            "button",
                            {
                              class: "event-button",
                              attrs: {
                                type: "button",
                                "data-event-id": row.event_id,
                                "aria-label": `Inspect ${row.message}`,
                                "aria-pressed": String(selected),
                              },
                              click: () => ({
                                _tag: "Inspect",
                                event: row,
                                at: now(),
                              }),
                            },
                            value,
                            icon(el, "next"),
                          )
                        : value,
                    );
                  }),
                );
              }),
            ),
          )
        : search.input && !busy
          ? el("p", { class: "empty" }, "No matching events.")
          : null,
      search.next && !active && !search.error
        ? el("div", {
            key: search.next,
            class: "scroll-end",
            attrs: { "data-load-more": "", "aria-hidden": "true" },
          })
        : null,
    ),
  );
  return el(
    "main",
    { key: "logs", class: "workspace logs-page" },
    el("h1", { class: "visually-hidden" }, "Logs Explorer"),
    el(
      "div",
      { class: detail ? "workbench has-detail" : "workbench" },
      content,
      detail
        ? detailPane(
            el,
            detail,
            model.detailState,
            model.source !== "cloud",
            // Offline servers never contact remote image hosts. Local mode only
            // keeps logs off the Cloud, so previews work as they did in v1.
            !model.capabilities.offline,
          )
        : null,
    ),
  );
}

function detailStatus(el: Element, state: DetailState) {
  if (state.status === "loading")
    return el(
      "p",
      { class: "detail-status muted", attrs: { role: "status" } },
      "Loading full details…",
    );
  if (state.status === "loaded") return null;
  return el(
    "div",
    { class: "detail-status notice", attrs: { role: "status" } },
    state.status === "failed"
      ? state.error
      : "Structured data and identifiers load on request.",
    el(
      "button",
      {
        class: "secondary",
        attrs: { type: "button" },
        click: () => ({ _tag: "LoadDetail", at: now() }),
      },
      state.status === "failed" ? "Retry" : "Load details",
    ),
  );
}

function detailPane(
  el: Element,
  summary: PreviewLog,
  state: DetailState,
  summaries: boolean,
  remoteImages: boolean,
) {
  const event = state.status === "loaded" ? state.event : summary;
  // Cloud rows carry the whole event; Local and Hybrid rows are summaries.
  const needsDetail = summaries && state.status !== "loaded";
  const data =
    event.data &&
    `{ ${Object.entries(event.data)
      .map(([key, value]) => `${JSON.stringify(key)}: ${JSON.stringify(value)}`)
      .join(", ")} }`;
  const images = remoteImages ? extractImageUrls(event.data) : [];
  const field = (label: string, value: string | null) =>
    el(
      "div",
      { class: "detail-field" },
      el("dt", null, label),
      el("dd", null, value ?? "—"),
    );
  const playerWithId = (target: boolean) => {
    const id = target ? event.target_player_id : event.player_id;
    const name = playerName(event, target);
    return name && name !== id ? `${name} · #${id}` : id ? `#${id}` : null;
  };
  const identifierSection = (
    label: string,
    identifiers: Record<string, string> | null,
  ) =>
    identifiers && Object.keys(identifiers).length > 0
      ? el(
          "section",
          { class: "detail-context" },
          el("h2", null, label),
          el(
            "dl",
            null,
            ...Object.entries(identifiers).map(([key, value]) =>
              field(key, value),
            ),
          ),
        )
      : null;
  return el(
    "aside",
    {
      class: "inspector",
      attrs: {
        "aria-label": "Event details",
        "data-selected-id": event.event_id,
      },
    },
    el(
      "header",
      { class: "inspector-heading" },
      el("h2", null, "Event details"),
      severity(el, event),
    ),
    el(
      "div",
      { class: "inspector-scroll", attrs: { tabindex: "0" } },
      el("p", { class: "detail-message" }, event.message),
      needsDetail ? detailStatus(el, state) : null,
      el("dl", { class: "detail-source" }, field("Event", event.event_type)),
      data
        ? el(
            "section",
            { class: "payload", attrs: { "aria-label": "Structured data" } },
            el(
              "pre",
              null,
              data.length <= 42 ? data : JSON.stringify(event.data, null, 2),
            ),
            images.length
              ? el(
                  "ul",
                  {
                    class: "image-evidence",
                    attrs: { "aria-label": "Event images" },
                  },
                  ...images.map(({ url, path }) =>
                    el(
                      "li",
                      { key: path },
                      el(
                        "button",
                        {
                          class: "secondary",
                          attrs: {
                            type: "button",
                            "data-image-url": url,
                            "data-image-path": path,
                            "aria-label": `Load image from ${path}`,
                            "aria-haspopup": "dialog",
                          },
                        },
                        "Load image",
                      ),
                      el(
                        "span",
                        { class: "muted" },
                        new URL(url).hostname || path,
                      ),
                    ),
                  ),
                )
              : null,
          )
        : null,
      el(
        "section",
        { class: "detail-context" },
        el("h2", null, "Event context"),
        el(
          "dl",
          null,
          field("Timestamp", `${utc.format(new Date(event.occurred_at))} UTC`),
          event.target_player_id
            ? field("Source player", playerWithId(false))
            : event.player_id
              ? field("Player ID", event.player_id)
              : null,
          event.resource ? field("Resource", event.resource) : null,
          event.target_player_id
            ? field("Target player", playerWithId(true))
            : null,
          field("Event ID", event.event_id),
          event.trace_id ? field("Trace ID", event.trace_id) : null,
        ),
      ),
      identifierSection("Player identifiers", event.player_identifiers),
      identifierSection("Target identifiers", event.target_player_identifiers),
    ),
  );
}

export function viewer(h: Html.H<Message>, model: Model) {
  const el = elements(h);
  if (!model.open && model.inGame) return el("div", { attrs: { hidden: "" } });
  if (!model.open)
    return el(
      "main",
      null,
      el(
        "button",
        {
          class: "primary",
          click: () => ({ _tag: "ReopenRequested", at: now() }),
        },
        "Open viewer",
      ),
    );

  const { width, height } = windowSizes[model.preferences.windowSize];
  return el(
    "div",
    {
      class: "shell",
      attrs: {
        "data-layout": model.preferences.layout.toLowerCase(),
        "data-window-size": model.preferences.windowSize,
        style: `--window-width: ${width}px; --window-height: ${height}px`,
      },
    },
    el(
      "header",
      { class: "topbar" },
      el(
        "div",
        { class: "brand" },
        el("img", { attrs: { src: logo, alt: "", width: "32", height: "32" } }),
        el("strong", null, "FiveMesh"),
        el("span", { class: "brand-product" }, "/  Logs"),
      ),
      el(
        "nav",
        { class: "page-nav", attrs: { "aria-label": "Viewer pages" } },
        ...(Object.keys(pageNames) as PageName[]).map((page) =>
          el(
            "button",
            {
              key: page,
              class: model.page === page ? "page-link current" : "page-link",
              attrs: {
                type: "button",
                ...(model.page === page && { "aria-current": "page" }),
              },
              click: () => ({ _tag: "Navigate", page, at: now() }),
            },
            icon(el, page),
            pageNames[page],
          ),
        ),
      ),
      model.page === "logs" ? sourcePicker(el, model) : null,
    ),
    model.page === "settings" ? settingsPage(el, model) : logsPage(el, model),
  );
}
