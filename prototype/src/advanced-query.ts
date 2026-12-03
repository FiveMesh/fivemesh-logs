import type {
  LogsIdentifierFilter,
  ViewerQueryInput,
} from "../../src/shared/types";
import { displayLevel, playerName, type PreviewLog } from "./preview-log.ts";

export const fields = [
  "level",
  "resource",
  "event_type",
  "message",
  "player_name",
  "player_id",
  "target_player_name",
  "target_player_id",
  "event_id",
  "trace_id",
  "occurred_at",
  "ingested_at",
  "server_id",
  "environment",
  "origin",
] as const;
export type Field = (typeof fields)[number];
const comparisons = ["=", "!=", ">=", "<=", ">", "<"] as const;
type Comparison = (typeof comparisons)[number];
type Operator =
  | Comparison
  | "LIKE"
  | "NOT LIKE"
  | "IN"
  | "NOT IN"
  | "BETWEEN"
  | "IS NULL"
  | "IS NOT NULL";
export const sqlOperators = [
  ["=", "Equals"],
  ["!=", "Does not equal"],
  ["LIKE", "Matches a pattern"],
  ["NOT LIKE", "Excludes a pattern"],
  ["IN", "Matches any listed value"],
  ["NOT IN", "Excludes listed values"],
  ["IS NULL", "Has no value"],
  ["IS NOT NULL", "Has a value"],
  [">", "Greater than"],
  [">=", "At least"],
  ["<", "Less than"],
  ["<=", "At most"],
  ["BETWEEN", "Within inclusive bounds"],
] as const satisfies readonly [Operator, string][];
export type Predicate = {
  field: Field;
  operator: Operator | "CONTAINS";
  values: string[];
};
export type Expression =
  | Predicate
  | { operator: "AND" | "OR"; terms: Expression[] }
  | { identifier: LogsIdentifierFilter }
  | { text: string };
export type QueryPlan = { limit: number; filter?: Expression };
export type PreviewQuery = Pick<
  ViewerQueryInput,
  "from" | "to" | "cursor" | "limit"
> & { filter?: Expression };

type Token = {
  type: "word" | "string" | "number" | "symbol";
  value: string;
  offset: number;
};
const sqlKeywords = new Set([
  "WHERE",
  "AND",
  "OR",
  "NOT",
  "IN",
  "LIKE",
  "IS",
  "NULL",
  "BETWEEN",
]);

export function highlightSql(text: string) {
  // Keep the original text, including an unfinished literal and all whitespace.
  return [
    ...text.matchAll(
      /'(?:''|[^'])*(?:'|$)|[a-z_][a-z0-9_]*|-?\d+|!=|<>|>=|<=|[=<>(),]|\s+|./gis,
    ),
  ].map(([value]) => ({
    value,
    kind:
      value[0] === "'"
        ? "string"
        : sqlKeywords.has(value.toUpperCase())
          ? "keyword"
          : /^-?\d/.test(value)
            ? "number"
            : /^[!<>=(),]/.test(value)
              ? "operator"
              : null,
  }));
}

export function parseQuery(text: string): QueryPlan {
  if (text.length > 2000)
    throw new Error("Keep the query under 2,000 characters.");
  const tokens: Token[] = [];
  const pattern =
    /\s+|'(?:''|[^'])*'|[a-z_][a-z0-9_]*|-?\d+|!=|<>|>=|<=|[=<>*(),;]/iy;
  for (let offset = 0; offset < text.length; ) {
    pattern.lastIndex = offset;
    const value = pattern.exec(text)?.[0];
    if (!value) {
      const line = text.slice(0, offset).split("\n").length;
      throw new Error(
        `Unexpected character on line ${line}. Use single quotes for values.`,
      );
    }
    if (value.trim())
      tokens.push({
        offset,
        type:
          value[0] === "'"
            ? "string"
            : /^[a-z_]/i.test(value)
              ? "word"
              : /^-?\d/.test(value)
                ? "number"
                : "symbol",
        value:
          value[0] === "'" ? value.slice(1, -1).replaceAll("''", "'") : value,
      });
    offset += value.length;
  }
  let index = 0;
  function invalid(detail: string): never {
    const line = text
      .slice(0, tokens[index]?.offset ?? text.length)
      .split("\n").length;
    throw new Error(`Line ${line}. ${detail}`);
  }
  function take(value: string) {
    const token = tokens[index];
    if (
      !token ||
      token.type === "string" ||
      token.value.toUpperCase() !== value
    )
      return false;
    index++;
    return true;
  }
  function expect(value: string) {
    if (!take(value)) invalid(`Expected ${value}.`);
  }
  function literal() {
    const token = tokens[index];
    if (token?.type !== "string" && token?.type !== "number")
      invalid("Use a single-quoted string or a number.");
    index++;
    return token.value;
  }
  function term(depth: number): Expression {
    if (take("(")) {
      if (depth >= 8) invalid("Use at most eight nested groups.");
      const nested = expression(depth + 1);
      expect(")");
      return nested;
    }
    const field =
      tokens[index]?.type === "word"
        ? (tokens[index]?.value.toLowerCase() as Field)
        : undefined;
    if (!field || !fields.includes(field))
      invalid("Choose a column from the field list.");
    index++;
    if (take("IS")) {
      const operator = take("NOT") ? "IS NOT NULL" : "IS NULL";
      expect("NULL");
      return { field, operator, values: [] };
    }
    if (take("BETWEEN")) {
      const lower = literal();
      expect("AND");
      return { field, operator: "BETWEEN", values: [lower, literal()] };
    }
    const negated = take("NOT");
    if (take("IN")) {
      expect("(");
      const values = [literal()];
      while (take(",")) values.push(literal());
      expect(")");
      return { field, operator: negated ? "NOT IN" : "IN", values };
    }
    if (take("LIKE"))
      return {
        field,
        operator: negated ? "NOT LIKE" : "LIKE",
        values: [literal()],
      };
    if (negated) invalid("Use NOT with LIKE or IN.");
    const operator = take("<>") ? "!=" : comparisons.find(take);
    if (!operator)
      invalid("Choose a comparison, LIKE, IN, BETWEEN, or IS NULL.");
    return { field, operator, values: [literal()] };
  }
  function conjunction(depth: number): Expression {
    const terms = [term(depth)];
    while (take("AND")) terms.push(term(depth));
    return terms.length === 1 ? terms[0]! : { operator: "AND", terms };
  }
  function expression(depth: number): Expression {
    const terms = [conjunction(depth)];
    while (take("OR")) terms.push(conjunction(depth));
    return terms.length === 1 ? terms[0]! : { operator: "OR", terms };
  }
  expect("SELECT");
  expect("*");
  expect("FROM");
  expect("LOGS");
  const filter = take("WHERE") ? expression(0) : undefined;
  if (take("ORDER")) {
    expect("BY");
    expect("OCCURRED_AT");
    expect("DESC");
  }
  let limit = 100;
  if (take("LIMIT")) {
    const token = tokens[index];
    limit = token?.type === "number" ? Number(token.value) : 0;
    if (!Number.isInteger(limit) || limit < 1 || limit > 100)
      invalid("Choose a LIMIT from 1 to 100.");
    index++;
  }
  take(";");
  if (index !== tokens.length) invalid("Expected the end of the query.");
  return { limit, ...(filter && { filter }) };
}

function like(value: string, pattern: string): boolean {
  // Dynamic programming keeps wildcard matching bounded by the value and pattern lengths.
  const input = value.toLowerCase();
  let matches = new Uint8Array(input.length + 1);
  matches[0] = 1;
  for (const character of pattern.toLowerCase().split("")) {
    const next = new Uint8Array(input.length + 1);
    if (character === "%") next[0] = matches[0]!;
    for (let i = 1; i < next.length; i++) {
      next[i] =
        character === "%"
          ? Number(!!matches[i] || !!next[i - 1])
          : character === "_" || character === input[i - 1]
            ? matches[i - 1]!
            : 0;
    }
    matches = next;
  }
  return !!matches[input.length];
}

function compare(
  field: Field,
  value: string,
  boundary: string,
): number | undefined {
  if (field === "occurred_at" || field === "ingested_at") {
    const delta = Date.parse(value) - Date.parse(boundary);
    return Number.isNaN(delta) ? undefined : delta;
  }
  if (
    (field === "player_id" || field === "target_player_id") &&
    /^-?\d+$/.test(value) &&
    /^-?\d+$/.test(boundary)
  ) {
    const left = BigInt(value);
    const right = BigInt(boundary);
    return left === right ? 0 : left < right ? -1 : 1;
  }
  return value === boundary ? 0 : value < boundary ? -1 : 1;
}

export function matchesQuery(event: PreviewLog, filter?: Expression): boolean {
  if (!filter) return true;
  if ("terms" in filter)
    return filter.operator === "AND"
      ? filter.terms.every((term) => matchesQuery(event, term))
      : filter.terms.some((term) => matchesQuery(event, term));
  if ("identifier" in filter) {
    const { owner, key, value } = filter.identifier;
    const identifiers =
      owner === "player"
        ? event.player_identifiers
        : event.target_player_identifiers;
    return (
      identifiers != null &&
      Object.hasOwn(identifiers, key) &&
      identifiers[key] === value
    );
  }
  if ("text" in filter) {
    const text = filter.text.toLowerCase();
    return [
      event.message,
      event.event_type,
      event.resource,
      displayLevel(event),
      playerName(event),
      playerName(event, true),
    ].some((value) => value?.toLowerCase().includes(text));
  }
  const { field, operator, values } = filter;
  const value =
    field === "player_name"
      ? playerName(event)
      : field === "target_player_name"
        ? playerName(event, true)
        : field === "level"
          ? displayLevel(event)
          : event[field];
  if (operator === "IS NULL" || operator === "IS NOT NULL") {
    return operator === "IS NULL" ? value == null : value != null;
  }
  if (value == null) return false;
  const first = values[0]!;
  if (operator === "LIKE" || operator === "NOT LIKE")
    return like(value, first) === (operator === "LIKE");
  if (operator === "CONTAINS")
    return value.toLowerCase().includes(first.toLowerCase());
  if (
    operator === "BETWEEN" ||
    operator === ">" ||
    operator === ">=" ||
    operator === "<" ||
    operator === "<="
  ) {
    const order = compare(field, value, first);
    if (order === undefined) return false;
    switch (operator) {
      case ">":
        return order > 0;
      case ">=":
        return order >= 0;
      case "<":
        return order < 0;
      case "<=":
        return order <= 0;
      case "BETWEEN": {
        const upper = compare(field, value, values[1]!);
        return order >= 0 && upper !== undefined && upper <= 0;
      }
    }
  }
  const included =
    field === "player_name" || field === "target_player_name"
      ? values.some((part) => part.toLowerCase() === value.toLowerCase())
      : values.includes(value);
  return operator === "!=" || operator === "NOT IN" ? !included : included;
}

export function parseCondition(text: string): Expression {
  const clause = text.trim().replace(/^WHERE\s+/i, "");
  return parseQuery(`SELECT * FROM logs WHERE (${clause})`).filter!;
}
