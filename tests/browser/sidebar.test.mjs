import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { chromium } from "playwright";
import { startHost } from "./daemon.mjs";

const locale = process.env.SIDEBAR_LOCALE ?? "en-US";
const chinese = locale === "zh-CN";
const output = join("test-results", locale);
const row = (page, kind, id, suffix = "") => page.getByTestId("workspace-tree-" + kind + "-" + id + suffix);

function browserState(hosts) {
  // Seed only this new browser context. Each daemon has an isolated home and a random port.
  const registry = hosts.map(({ label, serverId, address }) => {
    const connection = { id: "direct:" + address, type: "directTcp", endpoint: address, useTls: false };
    return {
      label, serverId, connections: [connection], preferredConnectionId: connection.id,
      appearance: { color: "none", badgeDisplay: null }, lifecycle: {},
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    };
  });
  return {
    cookies: [],
    origins: [{ origin: hosts[0].origin, localStorage: [
      { name: "@paseo:daemon-registry", value: JSON.stringify(registry) },
      { name: "sidebar.view", value: "paseo-workspace-sidebar/workspace-tree" },
    ] }],
  };
}

async function openSidebar(browser, hosts, mobile = false) {
  const context = await browser.newContext({
    viewport: { width: mobile ? 390 : 1280, height: 900 },
    deviceScaleFactor: 2, locale, isMobile: mobile, hasTouch: mobile,
    colorScheme: mobile ? "light" : "dark", storageState: browserState(hosts),
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const allow = page.getByRole("button", { name: /^(允许|Allow)$/ });
  await page.addLocatorHandler(allow, () => allow.click());
  await page.goto(hosts[0].origin);
  const sidebar = page.getByTestId("workspace-sidebar-tree");
  if (mobile) {
    const menu = page.getByTestId("menu-button");
    await menu.tap();
    // The app may replace the initial launch screen as hosts connect. Only
    // retry if the menu button is still exposed, never tap through a drawer.
    try {
      await sidebar.waitFor({ timeout: 5000 });
    } catch (error) {
      if (error.name !== "TimeoutError") throw error;
      const exposed = await menu.tap({ trial: true, timeout: 1000 }).then(() => true, () => false);
      if (exposed && !await sidebar.isVisible()) await menu.tap();
    }
  }
  await sidebar.waitFor();
  await page.getByTestId("workspace-tree-search").click();
  await page.getByTestId("workspace-tree-search").blur();
  for (const host of hosts) await row(page, "host", host.serverId).waitFor();
  return page;
}

async function checkProjectSorting(page, local, docs, shop, docsAgent, shopAgent) {
  const dictionary = ["design-system", "storefront", "gateway"];
  const recent = ["storefront", "design-system", "gateway"];
  async function expectOrder(tab, expected) {
    const rows = tab.locator('[data-testid^="workspace-tree-project-"][data-testid$="-open"]');
    for (const [index, name] of expected.entries()) {
      await rows.nth(index).filter({ hasText: name }).waitFor();
    }
    assert.deepEqual((await rows.allTextContents()).map((text) =>
      expected.find((name) => text.includes(name))), expected);
  }
  async function choose(tab, current, next) {
    await tab.getByTestId("workspace-tree-sort").click();
    assert.equal(await tab.getByTestId("workspace-sort-" + current).getAttribute("aria-checked"), "true");
    await tab.getByTestId("workspace-sort-" + next).click();
    await tab.getByTestId("workspace-sort-" + next).waitFor({ state: "hidden" });
  }
  await expectOrder(page, dictionary);
  await choose(page, "dictionary", "recent");
  await expectOrder(page, recent);
  await local.json("agent", "update", docsAgent, "--name", chinese ? "检查深色主题" : "Review dark mode");
  await page.reload();
  await expectOrder(page, recent);
  const signal = (stage) => writeFile(join(local.root, "home", "sort-" + stage), "");
  const running = (id) => row(page, "workspace", id)
    .or(row(page, "agent", id === docs ? docsAgent : shopAgent)).getByTestId("workspace-tree-status-running");
  await local.json("agent", "send", docsAgent, "Hold until canceled", "--no-wait");
  await running(docs).waitFor();
  await expectOrder(page, dictionary);
  await local.json("agent", "send", shopAgent, "A newer message");
  await expectOrder(page, recent);
  await local.json("agent", "stop", docsAgent);
  await running(docs).waitFor({ state: "hidden" });
  await expectOrder(page, recent);
  await page.reload();
  await expectOrder(page, recent);
  await local.json("agent", "send", docsAgent, "Hold sort docs", "--no-wait");
  await running(docs).waitFor();
  await expectOrder(page, dictionary);
  await local.json("agent", "send", shopAgent, "Hold sort shop", "--no-wait");
  await running(shop).waitFor();
  await expectOrder(page, recent);
  await signal("docs-partial");
  await expand(page, docs);
  await row(page, "agent", docsAgent, "-open").click();
  await page.getByText("Still working", { exact: true }).first().waitFor();
  await expectOrder(page, recent);
  // Reload mid-turn to prove the latest output doesn't outrank the latest prompt.
  await page.reload();
  await running(docs).waitFor();
  await running(shop).waitFor();
  await expectOrder(page, recent);
  await signal("docs-finish");
  await running(docs).waitFor({ state: "hidden" });
  await expectOrder(page, dictionary);
  // This order now depends on the completion, not the two prompt times.
  await page.reload();
  await running(shop).waitFor();
  await expectOrder(page, dictionary);
  await signal("shop-partial");
  await signal("shop-finish");
  await running(shop).waitFor({ state: "hidden" });
  await expectOrder(page, recent);
  await choose(page, "recent", "dictionary");
  await expectOrder(page, dictionary);

  // A second tab shares device storage but has its own settings revision.
  const writer = await page.context().newPage();
  try {
    await writer.goto(local.origin);
    await expectOrder(writer, dictionary);
    await choose(writer, "dictionary", "recent");
    await expectOrder(writer, recent);
  } finally {
    await writer.close();
  }
  await page.getByTestId("workspace-tree-sort").click();
  await page.getByTestId("workspace-sort-recent").click();
  await expectOrder(page, recent);
  await choose(page, "recent", "dictionary");
  await expectOrder(page, dictionary);
}

async function expand(page, id) {
  const toggle = row(page, "workspace", id, "-toggle");
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
}

async function checkTreeControls(browser, hosts, shop, other, latest) {
  const [local, remote] = hosts;
  const page = await openSidebar(browser, hosts);
  const id = name => page.getByTestId("workspace-" + name);
  const agent = key => row(page, "agent", key);
  const sort = async (level, mode) => {
    await id("tree-sort").click();
    await id("sort-tab-" + level).click();
    await id("sort-" + mode).click();
    await id("sort-" + mode).waitFor({ state: "hidden" });
  };
  const firstInShop = async key => {
    // Don't depend on the localized title, status icons or another host's order.
    await page.waitForFunction(({ shop, key }) => {
      const ids = Array.from(document.querySelectorAll('[data-testid^="workspace-tree-"]'), el => el.dataset.testid);
      const start = ids.indexOf("workspace-tree-workspace-" + shop);
      return start >= 0 && ids.slice(start).find(value => value.startsWith("workspace-tree-agent-")) === "workspace-tree-agent-" + key;
    }, { shop, key });
  };
  await row(page, "workspace", shop).waitFor();
  await id("collapseAll").click();
  await row(page, "workspace", shop).waitFor({ state: "hidden" });
  await page.reload();
  await row(page, "host", local.serverId).waitFor();
  await page.locator('[data-testid="workspace-tree-host-' + local.serverId + '"][aria-expanded="false"]').waitFor();
  await id("tree-search").fill("storefront");
  await agent(latest).waitFor();
  await id("tree-clear-search").click();
  await row(page, "workspace", shop).waitFor({ state: "hidden" });
  await id("expandAll").click();
  await agent(latest).waitFor();
  await page.reload();
  await agent(latest).waitFor();
  await sort("workspace", "oldest");
  await sort("session", "newest");
  await firstInShop(latest);
  await sort("session", "recent");
  await local.json("agent", "send", other, "Hold until canceled", "--no-wait");
  await agent(other).getByTestId("workspace-tree-status-running").waitFor();
  await firstInShop(other);
  await id("tasks").click();
  await id("tasks-host-" + remote.serverId).click();
  assert.equal(await id("task-" + other).count(), 0);
  await id("tasks-host-" + local.serverId).click();
  await id("task-" + other).click();
  await page.getByText("Hold until canceled", { exact: true }).first().waitFor();
  await local.json("agent", "stop", other);
  await local.json("agent", "send", other, "Test checkout");
  await id("collapseAll").click();
  await id("locate").click();
  await agent(other).getByTestId("workspace-location-flash").waitFor();
  const search = id("tree-search");
  await search.fill("design-system");
  await agent(other).waitFor({ state: "hidden" });
  const localHeader = row(page, "host", local.serverId);
  await localHeader.click();
  assert.equal(await localHeader.getAttribute("aria-expanded"), "false");
  await id("locate").click();
  await agent(other).waitFor();
  await id("restore-filters").click();
  await agent(other).waitFor({ state: "hidden" });
  assert.equal(await search.inputValue(), "design-system");
  assert.equal(await localHeader.getAttribute("aria-expanded"), "false", "return to the collapsed search results");
  await id("tree-clear-search").click();
  await id("tree-sort").click();
  await id("show-git").click();
  await page.keyboard.press("Escape");
  await page.reload();
  await id("tree-sort").click();
  await id("sort-tab-workspace").click();
  assert.equal(await id("sort-oldest").getAttribute("aria-checked"), "true");
  await id("sort-tab-session").click();
  assert.equal(await id("sort-recent").getAttribute("aria-checked"), "true");
  assert.equal(await id("show-git").getAttribute("aria-checked"), "false");
  await page.keyboard.press("Escape");
  await page.locator('[data-testid="workspace-tree-host-' + local.serverId + '"][aria-expanded="false"]').waitFor();
  await id("locate").click();
  await agent(other).getByTestId("workspace-location-flash").waitFor();
  await row(page, "workspace", shop, "-toggle").click();
  await agent(other).waitFor({ state: "hidden" });
  await row(page, "workspace", shop, "-toggle").click();
  await agent(other).waitFor();
  await page.reload();
  await agent(other).waitFor();
  await id("collapseAll").click();
  await search.fill("storefront");
  await row(page, "agent", latest, "-open").click();
  await row(page, "agent", latest, "-open").and(page.locator('[aria-selected="true"]')).waitFor();
  await id("tree-clear-search").click();
  await row(page, "host", remote.serverId).waitFor();
  await agent(latest).waitFor();
  await page.context().close();
}

async function checkPopover(page, trigger, pointer = false) {
  const panel = page.getByTestId("workspace-sidebar-popover");
  await panel.waitFor();
  const bounds = await panel.boundingBox();
  const button = await trigger.boundingBox();
  const { width, height } = page.viewportSize();
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width);
  assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= height);
  if (width > 700) {
    const anchorX = button.x + button.width * (pointer ? 0.5 : 1);
    assert.ok(bounds.x >= anchorX - 1 && bounds.x < anchorX + (pointer ? 8 : 60),
      "popover should open to the right " + JSON.stringify({ bounds, button }));
    return;
  }
  const gap = Math.min(Math.abs(bounds.y - button.y - button.height), Math.abs(button.y - bounds.y - bounds.height));
  assert.ok(gap < 8, "popover anchored to the triggering row");
}

async function openRowMenu(page, trigger, { touch = false, above = false } = {}) {
  if (touch) await trigger.tap();
  else await trigger.click();
  const menu = page.getByTestId("workspace-tree-context-menu");
  await menu.getByRole("menuitem").first().waitFor();
  assert.equal(await menu.getAttribute("role"), "menu");
  assert.equal(await page.getByRole("dialog").count(), 0);
  const button = await trigger.boundingBox();
  const panel = await menu.boundingBox();
  if (!touch) {
    assert.ok(panel.x > button.x + button.width && panel.x - button.x - button.width < 8);
    assert.ok(panel.y >= 0 && panel.y + panel.height <= page.viewportSize().height);
    return menu;
  }
  assert.ok(Math.abs(button.x + button.width - panel.x - panel.width) < 3, "aligned to ellipsis");
  const gap = above ? button.y - panel.y - panel.height : panel.y - button.y - button.height;
  assert.ok(gap >= 0 && gap < 8, "menu adjacent to trigger, gap " + gap);
  assert.ok(panel.y >= 0 && panel.y + panel.height <= page.viewportSize().height);
  return menu;
}

async function captureTree(page, lastRow, filename) {
  await page.mouse.move(800, 80);
  await page.getByTestId("workspace-tree-filter").locator("svg").first().waitFor();
  await lastRow.locator("svg").last().waitFor();
  const first = await page.getByTestId("workspace-sidebar-tree").boundingBox();
  const last = await lastRow.boundingBox();
  await page.screenshot({
    path: join(output, filename + ".png"),
    clip: { x: first.x, y: first.y, width: first.width, height: last.y + last.height - first.y + 12 },
  });
}

async function waitForTitle(page, target) {
  const error = page.getByRole("dialog").getByRole("alert");
  await target.or(error).first().waitFor({ timeout: 35000 });
  if (await error.isVisible()) assert.fail(await error.innerText());
  await page.getByRole("dialog").waitFor({ state: "hidden" });
}

test("Workspace Sidebar on two disposable Paseo hosts", async (t) => {
  await mkdir(output, { recursive: true });
  const browser = await chromium.launch({ executablePath: process.env.SIDEBAR_BROWSER, headless: true });
  t.after(async () => {
    for (const context of browser.contexts()) {
      const [page] = context.pages();
      if (page && !page.isClosed()) await page.screenshot({ path: join(output, "last-state.png") });
    }
    await browser.close();
  });
  const local = await startHost(t, chinese ? "开发机" : "Development");
  const remote = await startHost(t, chinese ? "构建机" : "Build server", local);
  const hosts = [local, remote];
  const shop = await local.workspace("storefront", "feature/checkout", chinese ? "结账流程" : "Checkout");
  const task = await local.session(shop, chinese ? "排查重复扣款" : "Trace duplicate charges",
    chinese ? "排查支付重试" : "Investigate payment retry failures");
  const otherTitle = chinese ? "补充结账测试" : "Add checkout tests";
  const other = await local.session(shop, otherTitle, "Test checkout");
  const docs = await local.workspace("design-system", "main", chinese ? "组件库" : "Components");
  const docsAgent = await local.session(docs, chinese ? "核对配色" : "Check the palette", "Review the palette");
  const service = await remote.workspace("gateway", "release/v2", chinese ? "发布准备" : "Release");
  const last = await remote.session(service, chinese ? "验证接口兼容性" : "Verify API compatibility", "Verify the API");
  const shopAgent = await local.session(shop, chinese ? "验证优惠码" : "Verify discount codes", "Verify discount codes");

  await checkTreeControls(browser, hosts, shop, other, shopAgent);
  const page = await openSidebar(browser, hosts);
  await checkProjectSorting(page, local, docs, shop, docsAgent, shopAgent);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const localHeader = row(page, "host", local.serverId);
  const remoteHeader = row(page, "host", remote.serverId);
  const background = (element) => element.evaluate((el) => getComputedStyle(el).backgroundColor);
  const defaultColor = await background(localHeader);
  assert.equal(await background(remoteHeader), defaultColor);
  await remoteHeader.click({ button: "right" });
  const teal = page.getByTestId("workspace-host-color-teal");
  await teal.waitFor();
  await checkPopover(page, remoteHeader, true);
  await page.getByTestId("workspace-host-color-blue").locator("svg").waitFor();
  await page.getByRole("dialog").screenshot({ path: join(output, "host-color.png") });
  await teal.click();
  await teal.waitFor({ state: "hidden" });
  assert.notEqual(await background(remoteHeader), defaultColor);
  assert.equal(await background(localHeader), defaultColor);
  await expand(page, docs);
  await expand(page, shop);
  await expand(page, service);
  await row(page, "agent", last).waitFor();
  await row(page, "workspace", shop).getByText(/feature\/checkout/).waitFor();
  await captureTree(page, row(page, "agent", last), "desktop");
  const projectButton = page.locator('[data-testid^="workspace-tree-project-"][data-testid$="-menu"]').first();
  const projectMenu = await openRowMenu(page, projectButton);
  assert.equal(await projectMenu.getByRole("menuitem").count(), 3);
  await page.keyboard.press("Escape");
  await projectMenu.waitFor({ state: "hidden" });
  assert.ok(await projectButton.evaluate((button) => button === document.activeElement));
  await openRowMenu(page, projectButton);
  await page.getByTestId("workspace-tree-copy-path").click();
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /[\\/]design-system$/);
  const agentMenu = await openRowMenu(page, row(page, "agent", task, "-menu"));
  await page.keyboard.press("ArrowDown");
  const rename = agentMenu.getByTestId("workspace-tree-rename");
  assert.ok(await rename.evaluate((item) => item === document.activeElement));
  assert.notEqual(await background(rename), await background(agentMenu.getByRole("menuitem").first()));
  await page.getByTestId("workspace-sidebar-tree").screenshot({ path: join(output, "menu.png") });
  await page.keyboard.press("Enter");
  await page.getByTestId("workspace-tree-title-input").waitFor();
  await checkPopover(page, row(page, "agent", task, "-menu"));
  const titleInput = page.getByTestId("workspace-tree-title-input");
  assert.ok(await titleInput.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    for (let parent = el.parentElement; parent; parent = parent.parentElement) {
      if (getComputedStyle(parent).overflowY === "visible") continue;
      if (rect.top - parent.getBoundingClientRect().top < 4) return false;
    }
    return document.activeElement === el;
  }), "input focused with space for its focus ring");
  await page.getByRole("dialog").screenshot({ path: join(output, "rename-compact.png") });
  await agentMenu.waitFor({ state: "hidden" });
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  const workspaceButton = (id) => row(page, "workspace", id, "-open");
  const menuButton = (id) => row(page, "workspace", id, "-menu");
  await workspaceButton(shop).click({ button: "right" });
  await page.getByTestId("workspace-tree-copy-branch").click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "feature/checkout");
  await openRowMenu(page, menuButton(shop));
  await page.getByTestId("workspace-tree-copy-path").click();
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /[\\/]storefront$/);
  const labels = page.getByTestId("workspace-tree-labels");
  const label = page.getByRole("checkbox", { name: "Checkout-QA", exact: true });
  await openRowMenu(page, menuButton(shop));
  await page.getByTestId("workspace-sidebar-tree").screenshot({ path: join(output, "workspace-menu.png") });
  await labels.click();
  await page.getByTestId("workspace-label-search").fill("Checkout-QA");
  await page.getByTestId("workspace-sidebar-tree").screenshot({ path: join(output, "labels.png") });
  await page.getByTestId("workspace-label-create").click();
  await page.getByRole("checkbox", { name: "Checkout-QA", checked: true }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByTestId("workspace-tree-submenu").waitFor({ state: "hidden" });
  await page.keyboard.press("Escape");
  await openRowMenu(page, menuButton(service));
  await labels.click();
  await page.getByTestId("workspace-label-search").waitFor();
  assert.equal(await label.count(), 0, "labels belong to the current host");
  await page.getByTestId("workspace-label-search").fill("Gateway-QA");
  await page.getByTestId("workspace-label-create").click();
  await page.getByRole("checkbox", { name: "Gateway-QA", checked: true }).waitFor();
  await page.getByTestId("workspace-label-search").fill("checkout-qa");
  await page.getByTestId("workspace-label-create").click();
  await page.getByRole("checkbox", { name: "checkout-qa", checked: true, exact: true }).waitFor();
  await page.mouse.click(750, 350);
  await openRowMenu(page, menuButton(docs));
  await labels.click();
  await label.waitFor();
  assert.equal(await page.getByRole("checkbox", { name: "Gateway-QA" }).count(), 0);
  await label.click();
  await page.getByRole("checkbox", { name: "Checkout-QA", checked: true }).waitFor();
  await label.click();
  await page.getByRole("checkbox", { name: "Checkout-QA", checked: false }).waitFor();
  await page.mouse.click(750, 350);
  await openRowMenu(page, row(page, "workspace", shop, "-menu"));
  await page.mouse.click(750, 350);
  await agentMenu.waitFor({ state: "hidden" });
  await localHeader.click();
  await row(page, "agent", task).waitFor({ state: "hidden" });
  await localHeader.click();
  await row(page, "agent", task).waitFor();

  const search = page.getByTestId("workspace-tree-search");
  const filter = page.getByTestId("workspace-tree-filter");
  const checkout = page.getByTestId("workspace-filter-label-checkout-qa");
  const unlabelled = page.getByTestId("workspace-filter-unlabelled");
  const visibility = page.getByTestId("workspace-show-labels");
  const badge = (id) => workspaceButton(id).getByTestId("workspace-row-labels");
  await page.mouse.move(800, 80);
  await badge(shop).waitFor();
  assert.match(await badge(service).innerText(), /\+1/);
  await captureTree(page, row(page, "agent", last), "label-rows");
  await filter.click();
  await checkout.waitFor();
  await checkPopover(page, filter);
  assert.equal(await checkout.count(), 1);
  await checkout.click();
  await page.getByRole("dialog").screenshot({ path: join(output, "label-filter.png") });
  await page.keyboard.press("Escape");
  await workspaceButton(docs).waitFor({ state: "hidden" });
  await workspaceButton(shop).waitFor();
  await workspaceButton(service).waitFor();
  await filter.click();
  await visibility.click();
  await badge(shop).waitFor({ state: "hidden" });
  await page.keyboard.press("Escape");
  await page.reload();
  await workspaceButton(shop).waitFor();
  await workspaceButton(service).waitFor();
  await workspaceButton(docs).waitFor({ state: "hidden" });
  assert.equal(await badge(shop).count(), 0);
  await filter.click();
  assert.equal(await checkout.getAttribute("aria-checked"), "true");
  assert.equal(await visibility.getAttribute("aria-checked"), "false");
  await visibility.click();
  await badge(shop).waitFor();
  await unlabelled.click();
  await workspaceButton(docs).waitFor();
  await checkout.click();
  await workspaceButton(shop).waitFor({ state: "hidden" });
  await workspaceButton(service).waitFor({ state: "hidden" });
  await page.getByTestId("workspace-filter-reset").click();
  await workspaceButton(shop).waitFor();
  await page.keyboard.press("Escape");
  for (const id of [shop, docs]) {
    await openRowMenu(page, menuButton(id));
    await labels.click();
    if (id === shop) {
      await page.getByTestId("workspace-label-search").fill("Temporary");
      await page.getByTestId("workspace-label-create").click();
    } else await page.getByRole("checkbox", { name: "Temporary" }).click();
    await page.getByRole("checkbox", { name: "Temporary", checked: true }).waitFor();
    await page.mouse.click(850, 350);
  }
  // A second device has the same filter saved, with its filter panel closed.
  const peer = await openSidebar(browser, hosts);
  const peerFilter = peer.getByTestId("workspace-tree-filter");
  const peerService = row(peer, "workspace", service, "-open");
  const peerDocs = row(peer, "workspace", docs, "-open");
  await peerService.waitFor();
  await peerFilter.click();
  await peer.getByTestId("workspace-manage-labels").waitFor();
  await peer.getByTestId("workspace-filter-label-temporary").click();
  await peerService.waitFor({ state: "hidden" });
  await peer.keyboard.press("Escape");
  // Simulate a concurrent settings writer on this disposable device. The
  // next save must retain the rename and rebase it on the newer revision.
  await peer.evaluate(() => {
    const key = Object.keys(localStorage).find((key) => key.endsWith("/workspace-labels"));
    if (!key) throw Error("Missing device label settings");
    const settings = JSON.parse(localStorage.getItem(key));
    settings.values.visible = false;
    localStorage.setItem(key, JSON.stringify(settings));
  });
  await filter.click();
  await page.getByTestId("workspace-filter-label-temporary").click();
  await page.getByTestId("workspace-manage-labels").click();
  await page.getByTestId("workspace-edit-label-temporary").click();
  const editName = page.getByTestId("workspace-label-name");
  await editName.fill(" checkout-QA ");
  assert.ok(await page.getByTestId("workspace-label-save").isDisabled());
  await editName.fill("Renamed");
  await page.getByTestId("workspace-label-color-emerald").click();
  await page.getByRole("dialog").screenshot({ path: join(output, "label-edit.png") });
  await page.getByTestId("workspace-label-save").click();
  await page.getByTestId("workspace-edit-label-renamed").click();
  await peerFilter.click();
  const retryFilter = peer.getByTestId("workspace-label-retry-save");
  await retryFilter.waitFor();
  assert.equal(await peer.getByTestId("workspace-filter-label-renamed").getAttribute("aria-checked"), "true");
  await peerDocs.waitFor();
  await retryFilter.click();
  await retryFilter.waitFor({ state: "hidden" });
  await peer.reload();
  await peerDocs.waitFor();
  await peerFilter.click();
  await peer.getByTestId("workspace-manage-labels").waitFor();
  assert.equal(await peer.getByTestId("workspace-show-labels").getAttribute("aria-checked"), "false");
  assert.equal(await peer.getByTestId("workspace-filter-label-renamed").getAttribute("aria-checked"), "true");
  assert.equal(await peer.getByTestId("workspace-filter-label-temporary").count(), 0);
  await peer.keyboard.press("Escape");
  assert.equal(await page.getByTestId("workspace-label-color-emerald").getAttribute("aria-checked"), "true");
  await page.getByTestId("workspace-label-delete").click();
  assert.match(await page.getByTestId("workspace-label-impact").innerText(), /2/);
  await page.getByTestId("workspace-label-cancel-delete").click();
  await page.getByTestId("workspace-label-delete").click();
  await page.getByTestId("workspace-label-confirm-delete").click();
  await peerService.waitFor();
  await peer.reload();
  await peerService.waitFor();
  await peerFilter.click();
  await peer.getByTestId("workspace-manage-labels").waitFor();
  assert.equal(await peer.getByTestId("workspace-filter-label-renamed").count(), 0);
  await peer.close();
  await page.getByTestId("workspace-manage-back").click();
  await page.getByTestId("workspace-filter-label-renamed").waitFor({ state: "hidden" });
  await page.keyboard.press("Escape");
  await badge(docs).waitFor({ state: "hidden" });
  await workspaceButton(service).waitFor();
  assert.match(await badge(service).innerText(), /\+1/);
  for (const id of [shop, docs, service]) await expand(page, id);
  await search.fill("Gateway-QA");
  await workspaceButton(shop).waitFor({ state: "hidden" });
  await workspaceButton(service).waitFor();
  await search.fill(otherTitle);
  await row(page, "agent", other).waitFor();
  await row(page, "agent", task).waitFor({ state: "hidden" });
  await page.getByTestId("workspace-tree-clear-search").click();
  await row(page, "agent", task).waitFor();

  const mobile = await openSidebar(browser, hosts, true);
  await mobile.getByTestId("workspace-tree-sort").tap();
  await mobile.getByTestId("workspace-sort-tab-session").tap();
  assert.equal(await mobile.getByTestId("workspace-show-git").getAttribute("aria-checked"), "false");
  await mobile.getByTestId("workspace-popover-close").tap();
  for (const id of [shop, docs, service]) await expand(mobile, id);
  await captureTree(mobile, row(mobile, "agent", last), "mobile");
  await row(mobile, "workspace", shop, "-open").getByTestId("workspace-row-labels").waitFor();
  const press = await row(mobile, "workspace", shop, "-open").boundingBox();
  const cdp = await mobile.context().newCDPSession(mobile);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: press.x + 15, y: press.y + 15 }] });
  await mobile.getByTestId("workspace-tree-labels").waitFor();
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await mobile.getByTestId("workspace-tree-labels").tap();
  await mobile.getByRole("checkbox", { name: "Checkout-QA", checked: true }).waitFor();
  await mobile.getByTestId("workspace-label-back").tap();
  await mobile.getByTestId("workspace-tree-select").tap();
  await mobile.getByTestId("workspace-selection-exit").tap();
  const mobileMenu = await openRowMenu(mobile, row(mobile, "agent", other, "-menu"), { touch: true });
  await mobileMenu.getByTestId("workspace-tree-ai-rename").waitFor();
  await mobile.getByTestId("workspace-sidebar-tree").screenshot({ path: join(output, "menu-mobile.png") });
  const header = await row(mobile, "host", local.serverId).boundingBox();
  await mobile.touchscreen.tap(header.x + 24, header.y + 20);
  await mobileMenu.waitFor({ state: "hidden" });
  assert.ok(await row(mobile, "agent", other).isVisible(), "outside tap must not collapse the host");
  await row(mobile, "agent", task, "-menu").tap();
  await mobile.getByTestId("workspace-tree-ai-rename").tap();
  const compactProgress = row(mobile, "agent", task, "-renaming");
  await compactProgress.waitFor();
  assert.equal(await compactProgress.innerText(), "");
  assert.equal(await mobile.getByRole("dialog").count(), 0);
  const desktopProgress = row(page, "agent", task, "-renaming");
  await desktopProgress.waitFor();
  assert.equal(await desktopProgress.innerText(), "");
  assert.match(await desktopProgress.getAttribute("aria-label"), /重命名中|Renaming/);
  await row(page, "agent", task).hover();
  for (const suffix of ["-quick-rename", "-quick-ai-rename"]) {
    assert.ok(await row(page, "agent", task, suffix).isDisabled());
  }
  await row(page, "agent", task, "-menu").click();
  for (const id of ["workspace-tree-rename", "workspace-tree-ai-rename"]) {
    assert.ok(await page.getByTestId(id).isDisabled());
  }
  await page.keyboard.press("Escape");
  await row(page, "workspace", shop, "-toggle").click();
  await desktopProgress.waitFor({ state: "hidden" });
  await expand(page, shop);
  await desktopProgress.waitFor();
  await search.fill(otherTitle);
  await desktopProgress.waitFor({ state: "hidden" });
  await page.getByTestId("workspace-tree-clear-search").click();
  await desktopProgress.waitFor();
  await row(mobile, "agent", other, "-open").tap();
  await mobile.getByTestId("menu-button").tap();
  await expand(mobile, shop);
  await compactProgress.waitFor();
  await mobile.getByTestId("workspace-sidebar-tree").screenshot({ path: join(output, "renaming-mobile.png") });
  const lastButton = row(mobile, "agent", last, "-menu");
  const bottom = await lastButton.boundingBox();
  await mobile.setViewportSize({ width: 390, height: Math.ceil(bottom.y + bottom.height + 65) });
  const bottomMenu = await openRowMenu(mobile, lastButton, { touch: true, above: true });
  await bottomMenu.getByRole("menuitem", { name: chinese ? "归档" : "Archive" }).tap();
  await mobile.getByTestId("workspace-tree-archive-confirm").waitFor();
  await checkPopover(mobile, lastButton);
  await bottomMenu.waitFor({ state: "hidden" });
  await mobile.close();

  await openRowMenu(page, row(page, "workspace", shop, "-menu"));
  await page.getByTestId("workspace-tree-ai-rename").click();
  await page.getByTestId("workspace-tree-source-" + task).click();
  await checkPopover(page, menuButton(shop));
  await page.getByRole("dialog").screenshot({ path: join(output, "ai-rename.png") });
  await page.getByTestId("workspace-tree-generate-title").click();
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  const workspaceProgress = row(page, "workspace", shop, "-renaming");
  await workspaceProgress.waitFor();
  assert.equal(await workspaceProgress.innerText(), "");
  await desktopProgress.waitFor();
  await page.mouse.move(800, 80);
  await page.getByTestId("workspace-sidebar-tree").screenshot({ path: join(output, "renaming.png") });
  await row(page, "agent", other).hover();
  await row(page, "agent", other, "-quick-ai-rename").click();
  const otherProgress = row(page, "agent", other, "-renaming");
  await otherProgress.waitFor();
  await page.getByTestId("workspace-tree-sort").click();
  const sortOption = page.getByTestId("workspace-sort-recent");
  await sortOption.waitFor();
  await local.releaseRename();
  const expected = chinese ? "支付重试" : "Payment retries";
  // The sort dialog must stay open while both successful titles arrive.
  await row(page, "workspace", shop).getByText(expected, { exact: false }).waitFor({ timeout: 35000 });
  await row(page, "agent", task).getByText(expected, { exact: true }).waitFor({ timeout: 35000 });
  await desktopProgress.waitFor({ state: "hidden" });
  await otherProgress.waitFor({ state: "hidden" });
  assert.ok(await sortOption.isVisible());
  assert.equal(await page.getByRole("dialog").count(), 1);
  await page.keyboard.press("Escape");
  await sortOption.waitFor({ state: "hidden" });
  const failed = page.getByRole("dialog").getByRole("alert");
  await failed.waitFor();
  assert.match(await failed.innerText(), /生成失败|could not generate/i);
  await page.getByRole("dialog").getByText(otherTitle, { exact: true }).waitFor();
  assert.equal((await local.json("agent", "inspect", other)).Name, otherTitle);
  await page.getByRole("dialog").screenshot({ path: join(output, "rename-failed.png") });
  await page.getByTestId("workspace-rename-retry").click();
  await waitForTitle(page, row(page, "agent", other).getByText("Checkout tests", { exact: true }));
  await row(page, "agent", task).hover();
  assert.ok(await row(page, "agent", task, "-quick-ai-rename").isEnabled());
  await row(page, "agent", last).hover();
  await row(page, "agent", last, "-quick-ai-rename").click();
  await failed.waitFor();
  assert.match(await failed.innerText(), /主机|host/i);
  await page.getByTestId("workspace-rename-retry").click();
  await page.getByTestId("workspace-rename-close").click();
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  assert.equal((await local.json("agent", "inspect", task)).Name, expected);
  assert.equal((await local.json("workspace", "ls")).find((ws) => ws.workspaceId === shop).name, expected);
  await page.mouse.move(800, 80);

  const selection = page.getByTestId("workspace-selection");
  await workspaceButton(docs).click({ modifiers: ["Shift"] });
  await selection.waitFor();
  await workspaceButton(service).click({ modifiers: ["Shift"] });
  assert.equal(await page.getByRole("checkbox", { checked: true }).count(), 3);
  await workspaceButton(shop).click();
  assert.equal(await workspaceButton(shop).getAttribute("aria-checked"), "false");
  await page.keyboard.press("Escape");
  await selection.waitFor({ state: "hidden" });
  await openRowMenu(page, menuButton(docs));
  await page.getByTestId("workspace-tree-select").click();
  await workspaceButton(service).click();
  await remoteHeader.click();
  await search.fill("design-system");
  await workspaceButton(service).waitFor({ state: "hidden" });
  await page.getByTestId("workspace-selection-archive").click();
  const targets = page.getByTestId("workspace-selection-target");
  await targets.first().waitFor();
  await checkPopover(page, selection);
  assert.equal(await targets.count(), 2);
  assert.match((await targets.allTextContents()).join(""), /gateway/);
  await page.getByTestId("workspace-selection-cancel").click();
  await page.getByTestId("workspace-tree-clear-search").click();
  await remoteHeader.click();
  await workspaceButton(service).waitFor();
  assert.equal(await workspaceButton(service).getAttribute("aria-checked"), "true");
  await workspaceButton(shop).click();
  await page.getByTestId("workspace-sidebar-tree").screenshot({ path: join(output, "selection.png") });
  assert.ok(await page.getByTestId("workspace-tasks").isDisabled(), "task navigation must not discard a selection");
  await page.getByTestId("workspace-selection-archive").click();
  const active = await local.startBusySession(shop);
  const running = row(page, "agent", active.agentId).getByTestId("workspace-tree-status-running");
  await running.waitFor();
  await page.getByTestId("workspace-selection-confirm").click();
  await page.getByRole("dialog").getByRole("alert").filter({ hasText: /活动|Active/ }).waitFor();
  assert.equal(await targets.count(), 1);
  assert.match(await targets.innerText(), /storefront/);
  await active.finish();
  await running.waitFor({ state: "hidden" });
  await local.json("agent", "wait", active.agentId, "--timeout", "10");
  await page.getByTestId("workspace-selection-confirm").click();
  await selection.waitFor({ state: "hidden" });
  await workspaceButton(docs).waitFor({ state: "hidden" });
  await workspaceButton(service).waitFor({ state: "hidden" });
  await workspaceButton(shop).waitFor({ state: "hidden" });
  const plain = await local.workspace("plain-folder", null, "Plain");
  const left = await local.workspace("same-left", "shared", "Left");
  const right = await local.workspace("same-right", "shared", "Right");
  await workspaceButton(left).waitFor();
  await workspaceButton(right).waitFor();
  await menuButton(plain).click();
  await page.getByTestId("workspace-tree-copy-path").waitFor();
  assert.equal(await page.getByTestId("workspace-tree-copy-branch").count(), 0);
  await page.keyboard.press("Escape");
  const marker = join(local.root, "same-left", "keep.txt");
  await writeFile(marker, "keep");
  const project = page.getByRole("button", { name: "same-left", exact: true });
  await project.click({ button: "right" });
  await page.getByTestId("workspace-tree-remove-project").click();
  await checkPopover(page, project, true);
  await local.session(left, "Created during confirmation", "Check the changed removal scope");
  await page.getByRole("dialog").getByRole("alert").filter({ hasText: /已变化|changed/i }).waitFor();
  assert.ok(await page.getByTestId("workspace-remove-confirm").isDisabled());
  await page.getByTestId("workspace-remove-cancel").click();
  await workspaceButton(left).waitFor();
  await project.click({ button: "right" });
  await page.getByTestId("workspace-tree-remove-project").click();
  await page.getByTestId("workspace-remove-confirm").click();
  const removalError = page.getByRole("dialog").getByRole("alert");
  await Promise.race([project.waitFor({ state: "hidden" }), removalError.waitFor()]);
  if (await removalError.isVisible()) assert.fail(await removalError.innerText());
  await project.waitFor({ state: "hidden" });
  await workspaceButton(left).waitFor({ state: "hidden" });
  await workspaceButton(right).waitFor();
  assert.equal(await readFile(marker, "utf8"), "keep");
  if (local.managed) {
    const loose = await local.json("workspace", "create", "--isolation", "managed", "--title", "Scratch");
    const ungrouped = page.getByTestId("workspace-tree-ungrouped-" + local.serverId);
    await ungrouped.waitFor();
    await workspaceButton(loose.workspaceId).waitFor();
    await ungrouped.click();
    await workspaceButton(loose.workspaceId).waitFor({ state: "hidden" });
    await filter.click();
    await page.getByTestId("workspace-filter-ungrouped-" + local.serverId).click();
    await page.keyboard.press("Escape");
    await workspaceButton(loose.workspaceId).waitFor();
    await workspaceButton(right).waitFor({ state: "hidden" });
  }
});
