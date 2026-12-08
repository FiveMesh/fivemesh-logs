import assert from "node:assert/strict";
import test from "node:test";

import { createViewerRequests } from "../src/server/requests";
import type { LogsEvent } from "../src/shared/types";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => { resolve = settle; });
  return { promise, resolve };
}

const neverReply = () => assert.fail("Obsolete or unauthorized payload was transmitted.");

test("only the continuation delivered to the same staff session can bypass the search cooldown once", async () => {
  const requests = createViewerRequests(() => true, () => 0);
  const staff = requests.open(1);
  const other = requests.open(2);
  const responses: string[] = [];
  const fail = (code: string) => responses.push(code);
  await requests.run(1, staff, "query-id", false, async () => true,
    () => requests.allowHistory(1, staff, "signed-history"), fail);
  await requests.run(2, other, "history-id", false, neverReply, neverReply, fail, "signed-history");
  await requests.run(1, staff, "history-id", false, neverReply, neverReply, fail, "wrong-history");
  await requests.run(1, staff, "history-id", false, async () => "historical rows",
    (result) => responses.push(result), fail, "signed-history");
  await requests.run(1, staff, "replay-id", false, neverReply, neverReply, fail, "signed-history");
  assert.deepEqual(responses, ["LOGS_STALE_CURSOR", "LOGS_STALE_CURSOR", "historical rows", "LOGS_STALE_CURSOR"]);
});

test("rejects a revoked session before running a query or accepting telemetry", async () => {
  let allowed = true;
  let now = 0;
  const requests = createViewerRequests(() => allowed, () => now);
  const session = requests.open(1);
  assert.equal(requests.acceptDiagnostic(1, session), true);
  assert.equal(requests.acceptDiagnostic(1, session), false);
  now = 150;
  assert.equal(requests.acceptDiagnostic(1, "stale-session"), false);
  allowed = false;
  assert.equal(requests.acceptDiagnostic(1, session), false);
  const failures: string[] = [];
  await requests.run(1, session, "request-a", false, neverReply, neverReply, (code) => failures.push(code));
  assert.deepEqual(failures, ["FORBIDDEN"]);
});

test("rechecks ACE after a delayed Cloud search and discards restricted results", async () => {
  let allowed = true;
  const requests = createViewerRequests(() => allowed);
  const session = requests.open(1);
  const result = deferred<string>();
  const failures: string[] = [];
  let cancelled = false;
  const running = requests.run(1, session, "request-a", false, (request) => {
    request.cancel = () => { cancelled = true; };
    return result.promise;
  }, neverReply, (code) => failures.push(code));
  allowed = false;
  result.resolve("protected details");
  await running;
  assert.deepEqual(failures, ["FORBIDDEN"]);
  assert.equal(cancelled, true);
});

test("cached Cloud details belong to the delivered Hybrid page and expire", () => {
  let now = 0;
  const requests = createViewerRequests(() => true, () => now);
  const first = requests.open(1);
  const other = requests.open(2);
  const event = { event_id: "cloud-id", message: "Cloud data" } as LogsEvent;
  requests.rememberCloudDetails(first, "proof-a", [event]);
  assert.equal(requests.cloudDetail(first, "proof-a", event.event_id), event);
  assert.equal(requests.cloudDetail(other, "proof-a", event.event_id), undefined);
  now += 5 * 60_000;
  assert.equal(requests.cloudDetail(first, "proof-a", event.event_id), undefined);
  requests.rememberCloudDetails(first, "proof-a", [event]);
  assert.equal(requests.cloudDetail(first, "proof-b", event.event_id), undefined);
  requests.rememberCloudDetails(first, "proof-a", [event]);
  requests.close(1);
  assert.equal(requests.cloudDetail(first, "proof-a", event.event_id), undefined);
});

test("cancels work on disconnect/reopen and omits replies to reused source IDs", async () => {
  const requests = createViewerRequests(() => true);
  const first = requests.open(1);
  const gate = deferred<boolean>();
  let cancelled = false;
  const origin = requests.run(1, first, "request-a", false, (request) => {
    request.cancel = () => { cancelled = true; };
    return gate.promise;
  }, neverReply, neverReply);
  requests.close(1);
  assert.equal(cancelled, true);
  const second = requests.open(1);
  assert.notEqual(first, second);
  await requests.run(1, first, "request-a", false, neverReply, neverReply, neverReply);
  const waiting: string[] = [];
  await requests.run(1, second, "request-a", false, neverReply, neverReply, (code) => waiting.push(code));
  assert.deepEqual(waiting, ["QUERY_RATE_LIMITED"]);
  gate.resolve(false);
  await origin;
  const replies: boolean[] = [];
  await requests.run(1, second, "request-a", false, async () => true,
    (result) => replies.push(result), neverReply);
  assert.deepEqual(replies, [true]);
});

test("keeps the global slot during cancellation and throttles per player across reopen", async () => {
  let now = 0;
  const requests = createViewerRequests(() => true, () => now);
  const gate = deferred<boolean>();
  const running: Array<Promise<void>> = [];
  const live: string[] = [];
  const replies: boolean[] = [];
  const saturated: string[] = [];
  for (let player = 1; player <= 5; player++) {
    const session = requests.open(player);
    live.push(session);
    running.push(requests.run(player, session, "request-a", false, () => gate.promise,
      (result) => replies.push(result), neverReply));
  }
  const last = requests.open(6);
  requests.cancel(1, live[0]!, "request-a");
  await requests.run(6, last, "request-a", false, neverReply, neverReply,
    (code) => saturated.push(code));
  assert.deepEqual(saturated, ["QUERY_BUSY"]);
  requests.close(1, live[0]!);
  const reopened = requests.open(1);
  await requests.run(1, reopened, "request-b", false, neverReply, neverReply, (code) => saturated.push(code));
  assert.deepEqual(saturated, ["QUERY_BUSY", "QUERY_RATE_LIMITED"]);
  gate.resolve(true);
  await Promise.all(running);
  assert.equal(replies.length, 4);
  now = 800;
  await requests.run(1, reopened, "request-c", false, async () => true,
    (result) => replies.push(result), neverReply);
  assert.equal(replies.length, 5);
});

