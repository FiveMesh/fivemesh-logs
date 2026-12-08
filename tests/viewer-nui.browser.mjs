import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import { preview } from "vite";
import { validateViewerQuery } from "../src/server/query-validation.ts";

const server = await preview({
  mode: "nui",
  preview: { host: "127.0.0.1", port: 0 },
});
const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
const evidence = "https://evidence.example/inspection.png";
const evidenceImage = await readFile(
  new URL("../src/web/fivemesh-mark.png", import.meta.url),
);
const startedAt = Date.now() - 10_000;
const identifiers = {
  citizenid: "demo-character-42",
  discord: "demo-discord-42",
  fivem: "demo-fivem-42",
  license: "demo-license-42-".padEnd(44, "x"),
  license2: "demo-license-2-42-".padEnd(44, "x"),
  steam: "demo-steam-42",
};
const events = Array.from({ length: 21 }, (_, index) => ({
  event_id: `test_event_${index}`,
  level: index === 0 ? "warn" : "info",
  resource: "test_resource",
  message: `NUI callback event ${index}`,
  event_type: "test.event",
  player_id: "42",
  target_player_id: "43",
  occurred_at: new Date(startedAt - index * 1_000).toISOString(),
  ingested_at: new Date(startedAt - index * 1_000).toISOString(),
  server_id: "demo-server",
  trace_id: null,
  environment: "test",
  data:
    index === 0 ? { player_name: "Server player", screenshot: evidence } : null,
  player_identifiers: index === 0 ? identifiers : null,
  target_player_identifiers: index === 0 ? identifiers : null,
}));
const session = "00000000-0000-4000-8000-000000000042";
const calls = [];
let browser;
try {
  browser = await chromium.launch({
    channel: process.env.CHROMIUM_CHANNEL ?? "chrome",
    headless: true,
    ignoreDefaultArgs: ["--hide-scrollbars"],
  });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 720 },
  });
  page.setDefaultTimeout(10_000);
  const errors = [];
  const unexpectedRequests = [];
  let imageRequests = 0;
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    window.GetParentResourceName = () => "fivemesh-logs";
  });
  await page.route("**/*", async (route) => {
    const request = route.request();
    const endpoint = new URL(request.url());
    if (endpoint.origin === new URL(url).origin) return route.continue();
    if (endpoint.href === evidence) {
      imageRequests++;
      assert.equal(request.headers().referer, undefined);
      return route.fulfill({
        contentType: "image/png",
        body: evidenceImage,
      });
    }
    if (endpoint.origin !== "https://fivemesh-logs") {
      unexpectedRequests.push(endpoint.origin);
      return route.abort();
    }
    const operation = endpoint.pathname.slice(1);
    const body = request.postDataJSON();
    calls.push({ operation, body, at: performance.now() });
    const respond = (json) =>
      route.fulfill({ json, headers: { "Access-Control-Allow-Origin": "*" } });
    if (operation === "ready") return respond({ success: true });
    if (operation === "close") {
      assert.deepEqual(body, { session });
      await respond({ success: true });
      await page.evaluate(() =>
        window.dispatchEvent(
          new MessageEvent("message", { data: { type: "close" } }),
        ),
      );
      return;
    }
    if (operation === "cancel") {
      // The viewer cancels a superseded search on the server.
      assert.equal(body.session, session);
      assert.match(body.key, /^[a-z0-9]{1,16}$/);
      return respond({ success: true });
    }
    assert.equal(operation, "query");
    assert.equal(body.session, session);
    assert.equal(body.source, "cloud");
    assert.match(body.key, /^[a-z0-9]{1,16}$/);
    const input = validateViewerQuery(body.input);
    assert.equal(Date.parse(input.to) - Date.parse(input.from), 60 * 60_000);
    const append = input.cursor === "older";
    const filtered = input.resource || input.identifier;
    const rows = filtered
      ? events.slice(0, 1)
      : append
        ? events.slice(20)
        : events.slice(0, input.limit);
    const hasMore = !filtered && !append && input.limit < events.length;
    return respond({
      success: true,
      events: rows,
      pagination: { hasMore, nextCursor: hasMore ? "older" : null },
      range: { from: input.from, to: input.to },
    });
  });
  const ready = page.waitForResponse("https://fivemesh-logs/ready");
  await page.goto(url);
  await ready;
  assert.deepEqual(
    calls.map(({ operation }) => operation),
    ["ready"],
  );
  assert.equal(await page.locator(".shell").count(), 0);
  assert.equal(
    await page.getByRole("button", { name: "Open viewer" }).count(),
    0,
  );
  assert.deepEqual(
    await page.evaluate(() =>
      [
        document.documentElement,
        document.body,
        document.getElementById("app"),
      ].map((node) => {
        const style = getComputedStyle(node);
        return [style.colorScheme, style.backgroundColor];
      }),
    ),
    Array.from({ length: 3 }, () => ["normal", "rgba(0, 0, 0, 0)"]),
  );
  assert.equal(await page.locator('meta[name="color-scheme"]').count(), 0);
  await page.evaluate((session) =>
    window.dispatchEvent(
      new MessageEvent("message", {
        data: JSON.stringify({
          type: "open",
          payload: {
            command: "fmlogs",
            session,
            capabilities: {
              offline: false,
              defaultSource: "cloud",
              sources: ["cloud"],
              local: null,
            },
          },
        }),
      }),
    ),
  session);
  await page
    .getByRole("button", { name: "Inspect NUI callback event 0", exact: true })
    .waitFor();
  assert.equal(
    await page
      .locator(".shell")
      .evaluate((node) => getComputedStyle(node).colorScheme),
    "dark",
  );
  assert.equal(
    await page
      .getByRole("button", { name: "Time range", exact: true })
      .getAttribute("data-lookback"),
    "60",
  );
  const scroller = page.getByRole("region", { name: "Search results" });
  await scroller.hover();
  await page.mouse.wheel(0, 2_000);
  await page
    .getByRole("button", { name: "Inspect NUI callback event 20", exact: true })
    .waitFor();
  const queries = calls.filter(({ operation }) => operation === "query");
  assert.equal(queries.length, 2);
  assert.equal(queries[0].body.input.limit, 20);
  assert.equal(queries[1].body.input.cursor, "older");
  assert.equal(queries[1].body.input.to, queries[0].body.input.to);
  assert.ok(queries[1].at - queries[0].at >= 725);
  const selected = page.getByRole("button", {
    name: "Inspect NUI callback event 0",
    exact: true,
  });
  await selected.click();
  const inspector = page.getByRole("complementary", { name: "Event details" });
  await inspector.getByText(/player_name/).waitFor();
  assert.deepEqual(
    calls.map(({ operation }) => operation),
    ["ready", "query", "query"],
  );
  const detailScroller = inspector.locator(".inspector-scroll");
  assert.deepEqual(
    await scroller.evaluate((node) => ({
      overflows: node.scrollHeight > node.clientHeight,
      width: getComputedStyle(node, "::-webkit-scrollbar").width,
      buttons: getComputedStyle(node, "::-webkit-scrollbar-button").display,
      track: getComputedStyle(node, "::-webkit-scrollbar-track")
        .backgroundColor,
    })),
    {
      overflows: true,
      width: "8px",
      buttons: "none",
      track: "rgba(0, 0, 0, 0)",
    },
  );
  assert.deepEqual(
    await detailScroller.evaluate((node) => ({
      overflows: node.scrollHeight > node.clientHeight,
      gutter: node.offsetWidth - node.clientWidth,
      scrollbar: getComputedStyle(node).scrollbarWidth,
    })),
    { overflows: true, gutter: 0, scrollbar: "none" },
  );
  if (process.env.PREVIEW_SCREENSHOTS) {
    await page.locator(".shell").screenshot({
      path: join(process.env.PREVIEW_SCREENSHOTS, "nui-scrollbars.png"),
    });
  }
  await detailScroller.hover();
  await page.mouse.wheel(0, 200);
  await page.waitForFunction(
    () => document.querySelector(".inspector-scroll").scrollTop > 0,
  );
  await detailScroller.press("Home");
  await page.waitForFunction(
    () => document.querySelector(".inspector-scroll").scrollTop === 0,
  );
  assert.equal(imageRequests, 0);
  const imageResponse = page.waitForResponse(evidence);
  const loadImage = inspector.getByRole("button", {
    name: "Load image from screenshot",
  });
  await loadImage.click();
  await imageResponse;
  assert.equal(imageRequests, 1);
  const previewDialog = page.getByRole("dialog", { name: "screenshot" });
  await previewDialog.waitFor();
  await page.waitForFunction(
    () => document.querySelector(".image-preview img")?.naturalWidth > 0,
  );
  await page.keyboard.press("Escape");
  await previewDialog.waitFor({ state: "hidden" });
  await loadImage.waitFor();
  await page.keyboard.press("Escape");
  await page
    .getByRole("complementary", { name: "Event details" })
    .waitFor({ state: "hidden" });
  const search = page.getByRole("combobox", { name: "Search logs" });
  const query = page.waitForRequest("https://fivemesh-logs/query");
  await search.fill("identifier:license:test-key");
  await search.press("Enter");
  assert.deepEqual((await query).postDataJSON().input.identifier, {
    owner: "player",
    key: "license",
    value: "test-key",
  });
  const closed = page.waitForRequest("https://fivemesh-logs/close");
  await page.keyboard.press("Escape");
  assert.deepEqual((await closed).postDataJSON(), { session });
  await page.locator(".shell").waitFor({ state: "hidden" });
  assert.deepEqual(errors, []);
  assert.deepEqual(unexpectedRequests, []);
  console.log(
    "Verified the FiveM bridge, pagination, event details, scrolling, image consent, and close.",
  );
} finally {
  await browser?.close();
  await new Promise((resolve) => server.httpServer.close(resolve));
}
