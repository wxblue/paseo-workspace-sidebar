import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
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
  const page = await browser.newPage({
    viewport: { width: mobile ? 390 : 1280, height: 900 },
    deviceScaleFactor: 2, locale, isMobile: mobile, hasTouch: mobile,
    colorScheme: mobile ? "light" : "dark", storageState: browserState(hosts),
  });
  page.setDefaultTimeout(15000);
  const allow = page.getByRole("button", { name: /^(允许|Allow)$/ });
  await page.addLocatorHandler(allow, () => allow.click());
  await page.goto(hosts[0].origin);
  if (mobile) await page.getByTestId("menu-button").tap();
  await page.getByTestId("workspace-sidebar-tree").waitFor();
  await page.getByTestId("workspace-tree-search").click();
  await page.getByTestId("workspace-tree-search").blur();
  for (const host of hosts) await row(page, "host", host.serverId).waitFor();
  return page;
}

async function expand(page, id) {
  const toggle = row(page, "workspace", id, "-toggle");
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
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
  const sidebar = await page.getByTestId("workspace-sidebar-tree").boundingBox();
  assert.ok(Math.abs(button.x + button.width - panel.x - panel.width) < 3, "aligned to ellipsis");
  const gap = above ? button.y - panel.y - panel.height : panel.y - button.y - button.height;
  assert.ok(gap >= 0 && gap < 8, "menu adjacent to trigger, gap " + gap);
  assert.ok(panel.y >= sidebar.y && panel.y + panel.height <= sidebar.y + sidebar.height);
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
  t.after(() => browser.close());
  const local = await startHost(t, chinese ? "开发机" : "Development");
  const remote = await startHost(t, chinese ? "构建机" : "Build server", local);
  const hosts = [local, remote];
  const shop = await local.workspace("storefront", "feature/checkout", chinese ? "结账流程" : "Checkout");
  const task = await local.session(shop, chinese ? "排查重复扣款" : "Trace duplicate charges",
    chinese ? "排查支付重试" : "Investigate payment retry failures");
  const otherTitle = chinese ? "补充结账测试" : "Add checkout tests";
  const other = await local.session(shop, otherTitle, "Test checkout");
  const docs = await local.workspace("design-system", "main", chinese ? "组件库" : "Components");
  await local.session(docs, chinese ? "检查深色主题" : "Review dark mode", "Review the palette");
  const service = await remote.workspace("gateway", "release/v2", chinese ? "发布准备" : "Release");
  const last = await remote.session(service, chinese ? "验证接口兼容性" : "Verify API compatibility", "Verify the API");

  const page = await openSidebar(browser, hosts);
  const localHeader = row(page, "host", local.serverId);
  const remoteHeader = row(page, "host", remote.serverId);
  const background = (element) => element.evaluate((el) => getComputedStyle(el).backgroundColor);
  const defaultColor = await background(localHeader);
  assert.equal(await background(remoteHeader), defaultColor);
  await remoteHeader.click({ button: "right" });
  const teal = page.getByTestId("workspace-host-color-teal");
  await teal.waitFor();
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
  assert.equal(await projectMenu.getByRole("menuitem").count(), 1);
  await page.keyboard.press("Escape");
  await projectMenu.waitFor({ state: "hidden" });
  assert.ok(await projectButton.evaluate((button) => button === document.activeElement));
  const agentMenu = await openRowMenu(page, row(page, "agent", task, "-menu"));
  await page.keyboard.press("ArrowDown");
  const rename = agentMenu.getByTestId("workspace-tree-rename");
  assert.ok(await rename.evaluate((item) => item === document.activeElement));
  assert.notEqual(await background(rename), await background(agentMenu.getByRole("menuitem").first()));
  await page.getByTestId("workspace-sidebar-tree").screenshot({ path: join(output, "menu.png") });
  await page.keyboard.press("Enter");
  await page.getByTestId("workspace-tree-title-input").waitFor();
  await agentMenu.waitFor({ state: "hidden" });
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  await openRowMenu(page, row(page, "workspace", shop, "-menu"));
  await page.mouse.click(750, 350);
  await agentMenu.waitFor({ state: "hidden" });
  await localHeader.click();
  await row(page, "agent", task).waitFor({ state: "hidden" });
  await localHeader.click();
  await row(page, "agent", task).waitFor();

  const search = page.getByTestId("workspace-tree-search");
  await search.fill(otherTitle);
  await row(page, "agent", other).waitFor();
  await row(page, "agent", task).waitFor({ state: "hidden" });
  await page.getByTestId("workspace-tree-clear-search").click();
  await row(page, "agent", task).waitFor();

  const mobile = await openSidebar(browser, hosts, true);
  for (const id of [shop, docs, service]) await expand(mobile, id);
  await captureTree(mobile, row(mobile, "agent", last), "mobile");
  const mobileMenu = await openRowMenu(mobile, row(mobile, "agent", other, "-menu"), { touch: true });
  await mobileMenu.getByTestId("workspace-tree-ai-rename").waitFor();
  await mobile.getByTestId("workspace-sidebar-tree").screenshot({ path: join(output, "menu-mobile.png") });
  const header = await row(mobile, "host", local.serverId).boundingBox();
  await mobile.touchscreen.tap(header.x + 24, header.y + 20);
  await mobileMenu.waitFor({ state: "hidden" });
  assert.ok(await row(mobile, "agent", other).isVisible(), "outside tap must not collapse the host");
  const lastButton = row(mobile, "agent", last, "-menu");
  const bottom = await lastButton.boundingBox();
  await mobile.setViewportSize({ width: 390, height: Math.ceil(bottom.y + bottom.height + 65) });
  const bottomMenu = await openRowMenu(mobile, lastButton, { touch: true, above: true });
  await bottomMenu.getByRole("menuitem", { name: chinese ? "归档" : "Archive" }).tap();
  await mobile.getByTestId("workspace-tree-archive-confirm").waitFor();
  await bottomMenu.waitFor({ state: "hidden" });
  await mobile.close();

  await openRowMenu(page, row(page, "workspace", shop, "-menu"));
  await page.getByTestId("workspace-tree-ai-rename").click();
  await page.getByTestId("workspace-tree-source-" + task).click();
  await page.getByRole("dialog").screenshot({ path: join(output, "ai-rename.png") });
  await page.getByTestId("workspace-tree-generate-title").click();
  const expected = chinese ? "支付重试" : "Payment retries";
  await waitForTitle(page, row(page, "workspace", shop).getByText(expected, { exact: false }));
  await row(page, "agent", task).hover();
  await row(page, "agent", task, "-quick-ai-rename").click();
  await waitForTitle(page, row(page, "agent", task).getByText(expected, { exact: true }));
  assert.equal((await local.json("agent", "inspect", task)).Name, expected);
  assert.equal((await local.json("agent", "inspect", other)).Name, otherTitle);
  assert.equal((await local.json("workspace", "ls")).find((ws) => ws.workspaceId === shop).name, expected);
});
