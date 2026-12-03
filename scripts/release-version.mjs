import { readFileSync } from "node:fs";

function parseVersion(tag) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(tag);
  if (!match)
    throw new Error(`Expected a stable release version, received ${tag}.`);
  return match.slice(1).map(Number);
}

function compareVersion(left, right) {
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
}

const [latestTag, draftTag] = process.argv.slice(2);
const { version } = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
);
const declared = parseVersion(version);
const latest = latestTag ? parseVersion(latestTag) : null;
const draft = draftTag ? parseVersion(draftTag) : null;
const next = [declared, draft]
  .filter(
    (candidate) =>
      candidate && (!latest || compareVersion(candidate, latest) > 0),
  )
  .sort(compareVersion)
  .at(-1);
const selected = next ?? [latest[0], latest[1], latest[2] + 1];
console.log(selected.join("."));
