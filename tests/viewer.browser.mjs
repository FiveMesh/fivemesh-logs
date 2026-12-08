import assert from "node:assert/strict";
import { join } from "node:path";
import { chromium } from "playwright";
import { preview } from "vite";

const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
let browser;
try {
  browser = await chromium.launch({
    channel: process.env.CHROMIUM_CHANNEL ?? "chrome",
    headless: true,
  });
  const page = await browser.newPage({
    viewport: { width: 1720, height: 1020 },
    deviceScaleFactor: process.env.PREVIEW_SCREENSHOTS ? 2 : 1,
  });
  page.setDefaultTimeout(10_000);
  const errors = [];
  const external = [];
  await page.route("**/*", (route) => {
    if (new URL(route.request().url()).origin === new URL(url).origin)
      return route.continue();
    external.push(route.request().url());
    return route.abort();
  });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  const nav = page.getByRole("navigation", { name: "Viewer pages" });
  const go = (name) => nav.getByRole("button", { name, exact: true }).click();
  const shell = page.locator(".shell");
  const search = page.getByRole("combobox", {
    name: "Search logs",
    exact: true,
  });
  const submit = page.getByRole("button", { name: "Search", exact: true });
  const browseFilters = page.getByRole("button", {
    name: "Filters",
    exact: true,
  });
  const clearSearch = page.getByRole("button", {
    name: "Clear search",
    exact: true,
  });
  const range = page.getByRole("button", { name: "Time range", exact: true });
  const rangeValue = () => range.getAttribute("data-lookback");
  async function pickRange(label) {
    await range.click();
    await page.getByRole("option", { name: new RegExp(`^${label}`) }).click();
  }
  const scroller = page.getByRole("region", {
    name: "Search results",
    exact: true,
  });
  const rows = page.locator("[data-event-id]");
  const ids = () =>
    rows.evaluateAll((elements) => elements.map((row) => row.dataset.eventId));
  const headings = () => page.getByRole("columnheader").allTextContents();
  async function screenshot(name) {
    if (process.env.PREVIEW_SCREENSHOTS)
      await shell.screenshot({
        path: join(process.env.PREVIEW_SCREENSHOTS, name),
      });
  }
  async function assertWindow(width, height) {
    const bounds = await shell.boundingBox();
    assert.equal(bounds.width, width);
    assert.equal(bounds.height, height);
    assert.ok(bounds.x > 0 && bounds.y > 0);
  }
  async function assertToolbarHeight(height) {
    const controls = page.locator(
      ".composer-bar, .composer-toolbar .range-picker, .composer-toolbar .apply",
    );
    assert.deepEqual(
      await controls.evaluateAll((nodes) =>
        nodes.map((node) => node.offsetHeight),
      ),
      [height, height, height],
    );
  }
  async function nearEnd() {
    return scroller.evaluate((node) => {
      node.scrollTop = node.scrollHeight - node.clientHeight;
      return node.scrollTop;
    });
  }
  async function waitForResults() {
    await scroller.getByRole("table").waitFor();
    await scroller.evaluate(
      (node) =>
        new Promise((resolve) => {
          if (node.getAttribute("aria-busy") === "false") return resolve();
          const observer = new MutationObserver(() => {
            if (node.getAttribute("aria-busy") !== "false") return;
            observer.disconnect();
            resolve();
          });
          observer.observe(node, {
            attributes: true,
            attributeFilter: ["aria-busy"],
          });
        }),
    );
  }

  await page.addInitScript(() => {
    const key = "fivemesh.logs.preview.settings";
    if (!localStorage.getItem(key))
      localStorage.setItem(
        key,
        JSON.stringify({
          startPage: "home",
          columns: ["time", "level", "message"],
        }),
      );
  });
  await page.goto(url);
  await waitForResults();
  await assertWindow(1200, 700);
  assert.deepEqual(await nav.getByRole("button").allTextContents(), [
    "Logs Explorer",
    "Settings",
  ]);
  assert.equal(
    await nav
      .getByRole("button", { name: "Logs Explorer" })
      .getAttribute("aria-current"),
    "page",
  );
  assert.equal(await rangeValue(), "60");
  assert.equal(await page.getByRole("main").locator("footer").count(), 0);
  const defaultVersion = await scroller.getAttribute("data-search-version");
  await pickRange("Last 3 hours");
  await page.waitForFunction(
    (previous) =>
      document.getElementById("log-scroll").dataset.searchVersion !== previous,
    defaultVersion,
  );
  await waitForResults();
  assert.deepEqual(await headings(), ["Time", "Level", "Message"]);
  assert.equal(
    await page
      .locator("tbody tr")
      .first()
      .evaluate((row) => row.offsetHeight),
    48,
  );
  const initialIds = await ids();
  assert.equal(initialIds.length, 20);
  assert.ok(initialIds.some((id) => id.startsWith("demo_local")));
  assert.ok(initialIds.some((id) => id.startsWith("demo_cloud")));
  assert.equal(
    await page
      .getByRole("button", { name: /close|cancel|next page|previous page/i })
      .count(),
    0,
  );
  assert.equal(
    await page.getByText("Cloud history", { exact: true }).count(),
    0,
  );
  assert.equal(
    await page.getByText("More filters", { exact: true }).count(),
    0,
  );
  await screenshot("explorer.png");

  const first = rows.first();
  await first.click();
  const inspector = page.getByRole("complementary", { name: "Event details" });
  await inspector.locator(".payload pre").waitFor();
  assert.equal(await inspector.getByRole("button").count(), 0);
  await screenshot("inspector.png");
  await first.click();
  await inspector.waitFor({ state: "hidden" });
  await first.click();
  await inspector.waitFor();
  await page.keyboard.press("Escape");
  await inspector.waitFor({ state: "hidden" });
  await page.waitForFunction(() =>
    document.activeElement?.hasAttribute("data-event-id"),
  );

  const scrollBefore = await nearEnd();
  await page.waitForFunction(
    () => document.querySelectorAll("[data-event-id]").length > 20,
  );
  const appended = await ids();
  assert.deepEqual(appended.slice(0, initialIds.length), initialIds);
  assert.ok(
    (await scroller.evaluate((node) => node.scrollTop)) >= scrollBefore - 1,
  );
  while (await page.locator("[data-load-more]").count()) {
    const count = await rows.count();
    await nearEnd();
    await page.waitForFunction(
      (previous) =>
        document.querySelectorAll("[data-event-id]").length > previous,
      count,
    );
    await waitForResults();
  }
  const complete = await ids();
  assert.ok(complete.length >= 70);
  assert.equal(new Set(complete).size, complete.length);
  const times = await page
    .locator("tbody time")
    .evaluateAll((nodes) => nodes.map((node) => node.dateTime));
  assert.deepEqual(times, [...times].sort().reverse());

  await go("Settings");
  assert.equal(
    await page.getByLabel("Default opening page", { exact: true }).count(),
    0,
  );
  const compact = page.getByRole("radio", { name: "Compact", exact: true });
  const spacious = page.getByRole("radio", { name: "Spacious", exact: true });
  const size = page.getByLabel("Window size", { exact: true });
  const player = page.getByRole("checkbox", { name: "Player", exact: true });
  const resource = page.getByRole("checkbox", {
    name: "Resource",
    exact: true,
  });
  const event = page.getByRole("checkbox", { name: "Event", exact: true });
  const restore = page.getByRole("button", {
    name: "Restore defaults",
    exact: true,
  });
  await page.getByText("3 of 6 shown", { exact: true }).waitFor();
  assert.deepEqual(
    await page.getByRole("main").getByRole("button").allTextContents(),
    ["Restore defaults"],
  );
  assert.ok(
    await page
      .locator(".column-setting")
      .evaluateAll((rows) =>
        rows.every((row) => getComputedStyle(row).borderBottomWidth === "0px"),
      ),
  );
  await screenshot("settings.png");
  assert.equal(await spacious.isChecked(), true);
  assert.equal(await size.inputValue(), "default");
  await page.evaluate(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key !== "fivemesh.logs.preview.settings")
        return setItem.call(this, key, value);
      Storage.prototype.setItem = setItem;
      throw new DOMException("Test storage failure", "QuotaExceededError");
    };
  });
  await player.check();
  await page.getByText("4 of 6 shown", { exact: true }).waitFor();
  const saveError = page.getByText(
    "Settings could not be saved for your next visit.",
    { exact: true },
  );
  await saveError.waitFor();
  await spacious.press("ArrowLeft");
  assert.equal(await compact.isChecked(), true);
  assert.equal(await shell.getAttribute("data-layout"), "compact");
  await saveError.waitFor({ state: "hidden" });
  await size.selectOption("extraLarge");
  await assertWindow(1600, 940);
  await go("Logs Explorer");
  assert.deepEqual(await headings(), [
    "Time",
    "Level",
    "Player · Source → Target",
    "Message",
  ]);
  await go("Settings");
  await size.selectOption("large");
  await go("Logs Explorer");
  await waitForResults();
  await assertWindow(1440, 840);
  assert.equal(
    await page
      .locator("tbody tr")
      .first()
      .evaluate((row) => row.offsetHeight),
    36,
  );
  await page.mouse.move(0, 0);
  const rowColors = await page
    .locator("tbody tr td:first-child")
    .evaluateAll((cells) => [
      ...new Set(cells.map((cell) => getComputedStyle(cell).backgroundColor)),
    ]);
  assert.equal(rowColors.length, 1);
  await rows.first().click();
  await inspector.locator(".payload pre").waitFor();
  await screenshot("compact.png");
  await go("Settings");
  await resource.check();
  await event.check();
  await page.reload();
  await waitForResults();
  assert.equal(await rangeValue(), "60");
  await assertWindow(1440, 840);
  assert.deepEqual(await headings(), [
    "Time",
    "Level",
    "Event",
    "Resource",
    "Player · Source → Target",
    "Message",
  ]);
  const transfer = rows.filter({ hasText: /^Item transferred$/ });
  const transferRow = page.getByRole("row").filter({ has: transfer });
  assert.equal(
    await transferRow.locator(".player-cell").textContent(),
    "AlexRiver → MiaStone",
  );
  await transfer.click();
  await inspector.locator(".payload pre").waitFor();
  assert.equal(
    await inspector.locator(".inspector-heading .level").textContent(),
    "Info",
  );
  await inspector.getByText("AlexRiver · #42", { exact: true }).waitFor();
  await inspector.getByText("MiaStone · #87", { exact: true }).waitFor();
  await inspector.getByText("inventory", { exact: true }).waitFor();
  await inspector.getByText("demo-discord-87", { exact: true }).waitFor();
  await screenshot("all-columns.png");
  await page.keyboard.press("Escape");
  await inspector.waitFor({ state: "hidden" });
  await page.waitForFunction(() =>
    document.activeElement?.hasAttribute("data-event-id"),
  );

  await search.pressSequentially("play");
  await page
    .getByRole("option", { name: "Player player:", exact: true })
    .waitFor();
  await search.press("Tab");
  await search.pressSequentially("AlexRiv");
  await page.getByRole("option", { name: /^AlexRiver/ }).waitFor();
  await screenshot("search.png");
  await search.press("ArrowDown");
  await search.press("Enter");
  await page.waitForFunction(() => {
    const players = [...document.querySelectorAll(".player-cell")];
    return (
      players.length > 0 &&
      players.every(
        (player) => player.textContent.split(" → ")[0] === "AlexRiver",
      )
    );
  });
  await search.press("Backspace");
  assert.equal(await search.inputValue(), "AlexRiver");
  assert.equal(
    await search.evaluate((node) => document.activeElement === node),
    true,
  );
  await search.fill("MiaStone");
  await search.press("Enter");
  await page.waitForFunction(() => {
    const players = [...document.querySelectorAll(".player-cell")];
    return (
      players.length > 0 &&
      players.every((player) => player.textContent === "MiaStone")
    );
  });
  await search.pressSequentially("source:vehicle.save");
  await search.press("Tab");
  await page.waitForFunction(
    () => document.querySelectorAll("[data-event-id]").length === 1,
  );
  assert.match(await rows.first().getAttribute("aria-label"), /Vehicle saved/);
  await clearSearch.click();
  await waitForResults();
  await browseFilters.click();
  await page
    .getByRole("option", { name: "Severity level:", exact: true })
    .click();
  await page.getByRole("option", { name: "success", exact: true }).click();
  await page.waitForFunction(
    () =>
      document.querySelectorAll("tbody .level.success").length === 4 &&
      document.querySelectorAll("[data-event-id]").length === 4,
  );
  assert.equal(await rows.count(), 4);
  await clearSearch.click();
  await search.fill("WHERE level = 'error' OR level = 'warn'");
  await search.press("Enter");
  await page.waitForFunction(() => {
    const levels = [...document.querySelectorAll("tbody .level")];
    return (
      levels.length > 2 &&
      levels.every((level) => level.matches(".warn, .error"))
    );
  });

  await clearSearch.click();
  await browseFilters.click();
  await page
    .getByRole("option", { name: "SQL condition WHERE", exact: true })
    .click();
  const sqlMenu = page.getByRole("listbox", { name: "SQL suggestions" });
  await sqlMenu
    .getByRole("option", { name: "target_player_id", exact: true })
    .click();
  await sqlMenu.getByRole("option", { name: /^IS NOT NULL/ }).click();
  await sqlMenu.getByRole("option", { name: /^AND / }).click();
  assert.equal(await search.inputValue(), "target_player_id IS NOT NULL AND ");
  await search.fill(
    "target_player_id BETWEEN 80 AND 90 AND message NOT LIKE '%rejected%'",
  );
  assert.deepEqual(
    await page.locator(".sql-highlight .sql-keyword").allTextContents(),
    ["BETWEEN", "AND", "AND", "NOT", "LIKE"],
  );
  await screenshot("sql-draft.png");
  await search.press("Enter");
  await waitForResults();
  assert.deepEqual(await rows.allTextContents(), ["Item transferred"]);
  assert.deepEqual(
    await page.locator(".filter-chip .sql-keyword").allTextContents(),
    ["WHERE", "BETWEEN", "AND", "AND", "NOT", "LIKE"],
  );
  await screenshot("sql-chip.png");
  await transfer.click();
  await inspector.waitFor();
  await page.setViewportSize({ width: 1180, height: 900 });
  await assertToolbarHeight(48);
  const searchBounds = await search.boundingBox();
  const chipBounds = await page.locator(".filter-chip").boundingBox();
  assert.ok(searchBounds.width >= 90);
  assert.ok(
    Math.abs(
      searchBounds.y +
        searchBounds.height / 2 -
        (chipBounds.y + chipBounds.height / 2),
    ) <= 1,
  );
  assert.ok(
    await page
      .locator(".filter-chip strong")
      .evaluate((node) => node.scrollWidth <= node.clientWidth),
  );
  await screenshot("sql-split-resized.png");
  await page.keyboard.press("Escape");
  await inspector.waitFor({ state: "hidden" });
  await page.setViewportSize({ width: 1720, height: 1020 });

  await clearSearch.click();
  await search.fill("transferred");
  await browseFilters.click();
  await screenshot("filters.png");
  await page
    .getByRole("option", { name: "Resource resource:", exact: true })
    .click();
  await search.fill("inventory");
  await page.getByRole("option", { name: "inventory", exact: true }).click();
  await browseFilters.click();
  await page
    .getByRole("option", {
      name: "Target identifier target-identifier:",
      exact: true,
    })
    .click();
  await page.getByRole("option", { name: /^discord/ }).click();
  assert.equal(await search.inputValue(), "discord:");
  await search.fill("discord:demo-discord-87");
  await submit.click();
  await waitForResults();
  assert.deepEqual(await rows.allTextContents(), ["Item transferred"]);
  await screenshot("stacked-filters.png");
  await page.setViewportSize({ width: 510, height: 830 });
  await assertToolbarHeight(44);
  const chips = page.locator("[data-filter-chips]");
  assert.ok(
    await chips.evaluate((node) => node.scrollWidth > node.clientWidth),
  );
  await chips.hover();
  await page.mouse.wheel(0, 100);
  await page.waitForFunction(
    () => document.querySelector("[data-filter-chips]").scrollLeft > 0,
  );
  await page.setViewportSize({ width: 1720, height: 1020 });
  await clearSearch.click();
  await search.fill("event-id:demo_cloud_000200");
  await search.press("Enter");
  await page.getByText("No matching events.", { exact: true }).waitFor();
  await pickRange("Last 6 hours");
  await page
    .getByRole("button", { name: /Inspect Cash deposit completed/ })
    .waitFor();
  assert.deepEqual(await ids(), ["demo_cloud_000200"]);
  await pickRange("Last 15 minutes");
  await page.getByText("No matching events.", { exact: true }).waitFor();
  await clearSearch.click();
  await waitForResults();
  assert.ok((await rows.count()) > 0);
  assert.ok(
    await page
      .locator("tbody time")
      .evaluateAll((nodes) =>
        nodes.every(
          (node) =>
            Date.parse(node.dateTime) >= Date.now() - 15 * 60_000 - 2_000,
        ),
      ),
  );

  await page.setViewportSize({ width: 320, height: 580 });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  );
  await assertToolbarHeight(44);
  await browseFilters.click();
  await page
    .getByRole("option", { name: "Message message:", exact: true })
    .waitFor();
  const menuBounds = await page
    .getByRole("listbox", { name: "Search filters" })
    .boundingBox();
  const rangeBounds = await range.boundingBox();
  assert.ok(menuBounds.y >= rangeBounds.y + rangeBounds.height);
  const navBounds = await nav.boundingBox();
  const settingsBounds = await nav
    .getByRole("button", { name: "Settings", exact: true })
    .boundingBox();
  assert.ok(
    settingsBounds.x + settingsBounds.width <= navBounds.x + navBounds.width,
  );
  await screenshot("narrow.png");
  await go("Settings");
  assert.ok(
    await page
      .getByRole("main")
      .evaluate((node) => node.scrollWidth <= node.clientWidth),
  );
  await restore.click();
  await page.getByText("3 of 6 shown", { exact: true }).waitFor();
  assert.equal(await shell.getAttribute("data-layout"), "spacious");
  assert.equal(await size.inputValue(), "default");
  await screenshot("settings-narrow.png");
  await page.reload();
  await waitForResults();
  assert.equal(await shell.getAttribute("data-layout"), "spacious");
  assert.equal(await shell.getAttribute("data-window-size"), "default");
  assert.deepEqual(await headings(), ["Time", "Level", "Message"]);

  await page.keyboard.press("Escape");
  await shell.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Open viewer" }).click();
  await waitForResults();
  assert.deepEqual(external, []);
  assert.deepEqual(errors, []);
  console.log(
    `Verified ${complete.length} merged events, scrolling, stacked filters, range changes, inspector and persisted Settings.`,
  );
} finally {
  await browser?.close();
  await new Promise((resolve) => server.httpServer.close(resolve));
}
