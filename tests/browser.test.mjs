import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const directory = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(directory, "..");
const css = path.join(root, "shell.css");
const js = path.join(root, "shell.js");

const button = (action, mobile = false) =>
  `<button type="button" class="wr-action${mobile ? " wr-mobile-tool" : ""}" data-wr-action="${action}" hidden aria-pressed="false"><span class="wr-sr-only">${action}</span></button>`;
const key = (name) =>
  `<button type="button" class="wr-pad-key" data-wr-key="${name}" aria-pressed="false">${name}</button>`;
const fixture = `<!doctype html><html><head><meta charset="utf-8">
<title>Game fixture</title><style>html,body{margin:0;background:#244358}
#game{width:100vw;height:100vh;background:#244358}</style></head>
<body><main id="game">Existing game</main>
<details id="webrpg-shell" data-game="fixture-game" data-instance="fixture-instance" data-phase="intro" data-menu-direction="down">
  <summary aria-label="Open WebRPG menu">
    <span class="wr-logo"><img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='40' height='40'%3E%3Ccircle cx='20' cy='20' r='19' fill='%23999'/%3E%3C/svg%3E" alt=""><span class="wr-logo-fallback">WR</span></span>
    <span class="wr-label"><strong>WebRPG</strong><small>Fixture</small></span>
  </summary>
  <nav class="wr-menu" aria-label="WebRPG navigation">
    <a class="wr-link" data-wr-nav="catalog" href="https://webrpg.org/" title="Home">Home</a>
    ${button("fullscreen")}${button("rotation", true)}${button("gamepad", true)}
  </nav><span class="wr-notice" role="status" hidden></span>
</details>
<div id="webrpg-touch-controls" hidden role="group">
 <div class="wr-pad-cluster wr-dpad">${["up","left","right","down"].map(key).join("")}</div>
 <div class="wr-pad-cluster wr-pad-actions">${["pageup","pagedown","shift","cancel","ok"].map(key).join("")}</div>
</div>
</body></html>`;

async function launch() {
  const executable = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
  if (executable && !fs.existsSync(executable)) throw new Error("Browser executable not found: " + executable);
  return chromium.launch({ headless: true, ...(executable ? { executablePath: executable } : {}) });
}

async function mount(page, errors) {
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setContent(fixture);
  await page.addStyleTag({ path: css });
  await page.evaluate(() => {
    window.__padEvents = [];
    for (const type of ["keydown","keyup"]) {
      document.addEventListener(type, (event) => window.__padEvents.push([type,event.key,event.keyCode]));
    }
  });
  await page.addScriptTag({ path: js });
}

test("desktop: capsule docks, menu opens, drag snaps and game DOM remains unchanged", async () => {
  const browser = await launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1100, height: 700 } });
    const page = await context.newPage();
    const errors = [];
    await mount(page, errors);
    await page.waitForFunction(() => document.getElementById("webrpg-shell").dataset.phase === "docked", { timeout: 5500 });
    assert.equal(await page.locator("#game").textContent(), "Existing game");
    assert.equal(await page.locator("#webrpg-touch-controls").isVisible(), false);
    assert.equal(await page.locator('[data-wr-action="gamepad"]').isVisible(), false);

    const summary = page.locator("#webrpg-shell > summary");
    await summary.click();
    assert.equal(await page.locator("#webrpg-shell").getAttribute("open"), "");
    assert.equal(await page.locator("#webrpg-shell").getAttribute("data-menu-direction"), "right");

    await page.locator("#game").click({ position: { x: 500, y: 250 } });
    assert.equal(await page.locator("#webrpg-shell").getAttribute("open"), null);

    const r = await summary.boundingBox();
    assert.ok(r);
    await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
    await page.mouse.down();
    await page.mouse.move(1040, 110, { steps: 10 });
    await page.mouse.up();
    await page.waitForFunction(() => document.getElementById("webrpg-shell").dataset.phase === "docked", { timeout: 3000 });
    assert.equal(await page.locator("#webrpg-shell").getAttribute("data-menu-direction"), "left");
    assert.deepEqual(errors, []);
    await context.close();
  } finally { await browser.close(); }
});

test("mobile: virtual gamepad is opt-in and sends paired RPG Maker key events", async () => {
  const browser = await launch();
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    const errors = [];
    await mount(page, errors);
    await page.waitForFunction(() => document.getElementById("webrpg-shell").dataset.phase === "docked", { timeout: 5500 });
    assert.equal(await page.locator("#webrpg-touch-controls").isVisible(), false);
    await page.locator("#webrpg-shell > summary").click();
    await page.locator('[data-wr-action="gamepad"]').click();
    assert.equal(await page.locator("#webrpg-touch-controls").isVisible(), true);

    await page.locator('[data-wr-key="up"]').click();
    await page.locator('[data-wr-key="ok"]').click();
    const events = await page.evaluate(() => window.__padEvents);
    assert.ok(events.some((x) => x[0] === "keydown" && x[1] === "ArrowUp" && x[2] === 38));
    assert.ok(events.some((x) => x[0] === "keyup" && x[1] === "ArrowUp"));
    assert.ok(events.some((x) => x[0] === "keydown" && x[1] === "Enter" && x[2] === 13));
    assert.ok(events.some((x) => x[0] === "keyup" && x[1] === "Enter"));
    assert.deepEqual(errors, []);
    await context.close();
  } finally { await browser.close(); }
});

test("legacy iPhone viewport: overlay has physical touch targets without changing game viewport", async () => {
  const browser = await launch();
  try {
    for (const deviceWidth of [320, 440]) {
      const context = await browser.newContext({
        viewport: { width: deviceWidth, height: 860 }, isMobile: true,
        hasTouch: true, deviceScaleFactor: 3,
      });
      const page = await context.newPage();
      const errors = [];
      await mount(page, errors);
      await page.waitForFunction(() =>
        document.getElementById("webrpg-shell").dataset.phase === "docked",
        { timeout: 5500 });
      await page.locator("#webrpg-shell > summary").click();
      await page.locator('[data-wr-action="gamepad"]').click();
      const metrics = await page.evaluate(() => {
        const vw = window.visualViewport;
        const s = vw.scale;
        const rect = (selector) =>
          document.querySelector(selector).getBoundingClientRect();
        const shell = rect("#webrpg-shell");
        const up = rect('[data-wr-key="up"]');
        const ok = rect('[data-wr-key="ok"]');
        const right = rect("#webrpg-touch-controls .wr-pad-actions");
        return {
          layoutWidth: innerWidth,
          visibleWidth: vw.width * s,
          floatingSize: shell.width * s,
          dpadSize: up.width * s,
          confirmSize: ok.width * s,
          leftEdge: up.left * s,
          rightEdge: right.right * s,
          compact: document.getElementById("webrpg-touch-controls").dataset.wrCompact,
          originalViewport: document.querySelector('meta[name="viewport"]')?.content ?? null,
        };
      });
      assert.ok(metrics.layoutWidth > metrics.visibleWidth * 1.5,
        "fixture must exercise the 980px legacy layout viewport");
      assert.ok(metrics.floatingSize >= 44, JSON.stringify(metrics));
      assert.ok(metrics.dpadSize >= (deviceWidth < 390 ? 46 : 56) - 1, JSON.stringify(metrics));
      assert.ok(metrics.confirmSize >= (deviceWidth < 390 ? 52 : 64) - 1, JSON.stringify(metrics));
      assert.ok(metrics.rightEdge <= metrics.visibleWidth + 1, JSON.stringify(metrics));
      assert.equal(metrics.compact, String(deviceWidth < 390));
      assert.equal(metrics.originalViewport, null, "game meta must not be changed");
      assert.deepEqual(errors, []);
      await context.close();
    }
  } finally { await browser.close(); }
});

test("analytics: navigation, engine readiness and one foreground milestone", async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 700 } });
    await page.clock.install();
    await page.setContent(fixture);
    await page.addStyleTag({ path: css });
    await page.evaluate(() => {
      window.__events = [];
      window.insightflare = { track: (name, data) => window.__events.push({ name, data }) };
      window.Utils = { RPGMAKER_NAME: "MZ" };
      window.Scene_Map = class Scene_Map { isStarted() { return true; } };
      window.SceneManager = { _scene: new window.Scene_Map() };
      document.querySelector("[data-wr-nav]").addEventListener("click", e => e.preventDefault());
    });
    await page.addScriptTag({ path: js });
    await page.clock.runFor(1200);
    await page.locator("#game").click({ position: { x: 500, y: 250 } });
    await page.clock.runFor(62000);
    await page.locator("#webrpg-shell > summary").click();
    await page.locator("[data-wr-nav]").click();
    const events = await page.evaluate(() => window.__events);
    assert.equal(events.filter(e => e.name === "game_ready").length, 1);
    assert.equal(events.filter(e => e.name === "game_engaged" && e.data.milestone === 60).length, 1);
    assert.ok(events.some(e => e.name === "game_menu_open"));
    assert.ok(events.some(e => e.name === "game_return_catalog" && e.data.gameSlug === "fixture-game" && e.data.instanceId === "fixture-instance"));
  } finally { await browser.close(); }
});

test("storage: SecurityError on sessionStorage.getItem still docks without errors", async () => {
  const browser = await launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1100, height: 700 } });
    const page = await context.newPage();
    const errors = [], warnings = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (msg) => { if (msg.type() === "warning") warnings.push(msg.text()); });
    await page.route("https://webrpg.test/", (route) =>
      route.fulfill({ contentType: "text/html", body: fixture }));
    await page.goto("https://webrpg.test/");
    await page.addStyleTag({ path: css });
    await page.evaluate(() => {
      window.__getItemCalls = 0;
      Storage.prototype.getItem = () => {
        window.__getItemCalls++;
        throw new DOMException("Access denied", "SecurityError");
      };
    });
    await page.addScriptTag({ path: js });
    await page.waitForFunction(() => document.getElementById("webrpg-shell").dataset.phase === "docked", undefined, { timeout: 5500 });
    assert.ok(await page.evaluate(() => window.__getItemCalls) >= 1);
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, []);
    await context.close();
  } finally { await browser.close(); }
});

test("storage: QuotaExceededError on sessionStorage.setItem still docks without errors", async () => {
  const browser = await launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1100, height: 700 } });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("https://webrpg.test/", (route) =>
      route.fulfill({ contentType: "text/html", body: fixture }));
    await page.goto("https://webrpg.test/");
    await page.addStyleTag({ path: css });
    await page.evaluate(() => {
      window.__setItemCalls = 0;
      Storage.prototype.setItem = () => {
        window.__setItemCalls++;
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      };
    });
    await page.addScriptTag({ path: js });
    await page.waitForFunction(() => document.getElementById("webrpg-shell").dataset.phase === "docked", undefined, { timeout: 5500 });
    assert.ok(await page.evaluate(() => window.__setItemCalls) >= 1);
    assert.deepEqual(errors, []);
    await context.close();
  } finally { await browser.close(); }
});

const shellCssSource = fs.readFileSync(css, "utf8");
const shellJsSource = fs.readFileSync(js, "utf8");
const deferredFixture = `<!doctype html><html><head><meta charset="utf-8">
<title>Deferred game fixture</title>
<link rel="stylesheet" href="/shell.css">
<style>html,body{margin:0;background:#244358}#game{width:100vw;height:100vh;background:#244358}</style></head>
<body>
<details id="webrpg-shell" data-game="fixture-game" data-instance="fixture-instance" data-phase="intro" data-menu-direction="down">
  <summary aria-label="Open WebRPG menu">
    <span class="wr-logo"><img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='40' height='40'%3E%3Ccircle cx='20' cy='20' r='19' fill='%23999'/%3E%3C/svg%3E" alt=""><span class="wr-logo-fallback">WR</span></span>
    <span class="wr-label"><strong>WebRPG</strong><small>Fixture</small></span>
  </summary>
  <nav class="wr-menu" aria-label="WebRPG navigation">
    <a class="wr-link" data-wr-nav="catalog" href="https://webrpg.org/" title="Home">Home</a>
    ${button("fullscreen")}${button("rotation", true)}${button("gamepad", true)}
  </nav><span class="wr-notice" role="status" hidden></span>
</details>
<div id="webrpg-touch-controls" hidden role="group">
 <div class="wr-pad-cluster wr-dpad">${["up","left","right","down"].map(key).join("")}</div>
 <div class="wr-pad-cluster wr-pad-actions">${["pageup","pagedown","shift","cancel","ok"].map(key).join("")}</div>
</div>
<script src="/shell.js" defer></script>
<script src="/js/main.js"></script>
<main id="game">Existing game</main>
</body></html>`;
const gameBootScript = `window.__gameBooted = true;
window.__padEvents = [];
for (const type of ["keydown", "keyup"]) {
  document.addEventListener(type, (event) => window.__padEvents.push([type, event.key, event.keyCode]));
}`;

async function routeDeferredFixture(page, shellHandler) {
  await page.route("https://game.test/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/") {
      await route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: deferredFixture });
    } else if (url.pathname === "/shell.css") {
      await route.fulfill({ status: 200, contentType: "text/css; charset=utf-8", body: shellCssSource });
    } else if (url.pathname === "/js/main.js") {
      await route.fulfill({ status: 200, contentType: "application/javascript; charset=utf-8", body: gameBootScript });
    } else if (url.pathname === "/shell.js") {
      await shellHandler(route);
    } else {
      await route.abort();
    }
  });
}

test("deferred shell.js: stalled or aborted shell.js does not block game startup", async () => {
  const browser = await launch();
  try {
    // 1. Stalled shell.js must not delay game boot; when it arrives later, shell initializes cleanly.
    const stalledContext = await browser.newContext({ viewport: { width: 1100, height: 700 } });
    const stalledPage = await stalledContext.newPage();
    const stalledErrors = [];
    stalledPage.on("pageerror", (error) => stalledErrors.push(error.message));
    let releaseShell;
    const shellPending = new Promise((resolve) => { releaseShell = resolve; });
    await routeDeferredFixture(stalledPage, async (route) => {
      await shellPending;
      await route.fulfill({ status: 200, contentType: "application/javascript; charset=utf-8", body: shellJsSource });
    });
    await stalledPage.goto("https://game.test/", { waitUntil: "commit" });
    await stalledPage.waitForFunction(() => window.__gameBooted === true, { timeout: 2000 });
    assert.equal(await stalledPage.locator("#game").textContent(), "Existing game");
    assert.equal(await stalledPage.evaluate(() => document.getElementById("webrpg-shell").dataset.wrInitialized ?? null), null);
    releaseShell();
    await stalledPage.waitForFunction(() => document.getElementById("webrpg-shell").dataset.phase === "docked", { timeout: 5500 });
    assert.deepEqual(stalledErrors, []);
    await stalledContext.close();

    // 2. Aborted shell.js must not block game boot or cause page errors.
    const abortedContext = await browser.newContext({ viewport: { width: 1100, height: 700 } });
    const abortedPage = await abortedContext.newPage();
    const abortedErrors = [];
    abortedPage.on("pageerror", (error) => abortedErrors.push(error.message));
    await routeDeferredFixture(abortedPage, (route) => route.abort("failed"));
    await abortedPage.goto("https://game.test/");
    assert.equal(await abortedPage.evaluate(() => window.__gameBooted), true);
    assert.equal(await abortedPage.locator("#game").textContent(), "Existing game");
    assert.equal(await abortedPage.evaluate(() => document.getElementById("webrpg-shell").dataset.wrInitialized ?? null), null);
    assert.deepEqual(abortedErrors, []);
    await abortedContext.close();
  } finally { await browser.close(); }
});

test("deferred shell.js: capsule docks, menu opens, and mobile virtual controls emit paired key events", async () => {
  const browser = await launch();
  try {
    const fulfillShell = (route) =>
      route.fulfill({ status: 200, contentType: "application/javascript; charset=utf-8", body: shellJsSource });

    // Desktop: deferred shell docks and menu opens.
    const desktopContext = await browser.newContext({ viewport: { width: 1100, height: 700 } });
    const desktopPage = await desktopContext.newPage();
    const desktopErrors = [];
    desktopPage.on("pageerror", (error) => desktopErrors.push(error.message));
    await routeDeferredFixture(desktopPage, fulfillShell);
    await desktopPage.goto("https://game.test/");
    assert.equal(await desktopPage.evaluate(() => window.__gameBooted), true);
    await desktopPage.waitForFunction(() => document.getElementById("webrpg-shell").dataset.phase === "docked", { timeout: 5500 });
    await desktopPage.locator("#webrpg-shell > summary").click();
    assert.equal(await desktopPage.locator("#webrpg-shell").getAttribute("open"), "");
    assert.deepEqual(desktopErrors, []);
    await desktopContext.close();

    // Mobile: deferred shell docks, menu opens, and virtual controls emit paired key events.
    const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const mobilePage = await mobileContext.newPage();
    const mobileErrors = [];
    mobilePage.on("pageerror", (error) => mobileErrors.push(error.message));
    await routeDeferredFixture(mobilePage, fulfillShell);
    await mobilePage.goto("https://game.test/");
    assert.equal(await mobilePage.evaluate(() => window.__gameBooted), true);
    await mobilePage.waitForFunction(() => document.getElementById("webrpg-shell").dataset.phase === "docked", { timeout: 5500 });
    await mobilePage.locator("#webrpg-shell > summary").click();
    await mobilePage.locator('[data-wr-action="gamepad"]').click();
    assert.equal(await mobilePage.locator("#webrpg-touch-controls").isVisible(), true);
    await mobilePage.locator('[data-wr-key="up"]').click();
    await mobilePage.locator('[data-wr-key="ok"]').click();
    const events = await mobilePage.evaluate(() => window.__padEvents);
    assert.ok(events.some((x) => x[0] === "keydown" && x[1] === "ArrowUp" && x[2] === 38));
    assert.ok(events.some((x) => x[0] === "keyup" && x[1] === "ArrowUp"));
    assert.ok(events.some((x) => x[0] === "keydown" && x[1] === "Enter" && x[2] === 13));
    assert.ok(events.some((x) => x[0] === "keyup" && x[1] === "Enter"));
    assert.deepEqual(mobileErrors, []);
    await mobileContext.close();
  } finally { await browser.close(); }
});
