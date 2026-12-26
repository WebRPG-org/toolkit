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

test("fullscreen: hides button when fullscreenEnabled is false (iOS / restricted iframe)", async () => {
  const browser = await launch();
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setContent(fixture);
    await page.addStyleTag({ path: css });
    await page.evaluate(() => {
      Object.defineProperty(document, "fullscreenEnabled", { configurable: true, get: () => false });
      Object.defineProperty(document.documentElement, "requestFullscreen", { configurable: true, value: undefined });
    });
    await page.addScriptTag({ path: js });
    await page.waitForFunction(() => document.getElementById("webrpg-shell").dataset.phase === "docked", { timeout: 5500 });
    await page.locator("#webrpg-shell > summary").click();
    const fsButton = page.locator('[data-wr-action="fullscreen"]');
    assert.equal(await fsButton.evaluate((el) => el.hidden), true);
    assert.equal(await fsButton.isVisible(), false);
    assert.deepEqual(errors, []);
    await context.close();
  } finally { await browser.close(); }
});

test("fullscreen: supports WebKit-prefixed enter, exit and webkitfullscreenchange without Promise", async () => {
  const browser = await launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1100, height: 700 } });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setContent(fixture);
    await page.addStyleTag({ path: css });
    await page.evaluate(() => {
      let webkitEl = null;
      window.__webkitStats = { enter: 0, exit: 0 };
      window.__fsEvents = [];
      window.insightflare = { track: (name, data) => window.__fsEvents.push({ name, data }) };
      Object.defineProperty(document, "fullscreenEnabled", { configurable: true, get: () => undefined });
      Object.defineProperty(document, "webkitFullscreenEnabled", { configurable: true, get: () => true });
      Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => null });
      Object.defineProperty(document, "webkitFullscreenElement", { configurable: true, get: () => webkitEl });
      Object.defineProperty(document.documentElement, "requestFullscreen", { configurable: true, value: undefined });
      Object.defineProperty(document, "exitFullscreen", { configurable: true, value: undefined });
      Object.defineProperty(document.documentElement, "webkitRequestFullscreen", {
        configurable: true,
        value: () => {
          window.__webkitStats.enter += 1;
          setTimeout(() => {
            webkitEl = document.documentElement;
            document.dispatchEvent(new Event("webkitfullscreenchange"));
          }, 0);
          return undefined;
        },
      });
      Object.defineProperty(document, "webkitExitFullscreen", {
        configurable: true,
        value: () => {
          window.__webkitStats.exit += 1;
          setTimeout(() => {
            webkitEl = null;
            document.dispatchEvent(new Event("webkitfullscreenchange"));
          }, 0);
          return undefined;
        },
      });
    });
    await page.addScriptTag({ path: js });
    await page.waitForFunction(() => document.getElementById("webrpg-shell").dataset.phase === "docked", { timeout: 5500 });

    const fsButton = page.locator('[data-wr-action="fullscreen"]');
    const notice = page.locator(".wr-notice");
    await page.locator("#webrpg-shell > summary").click();
    assert.equal(await fsButton.isVisible(), true);
    assert.equal(await fsButton.getAttribute("aria-pressed"), "false");

    await fsButton.click();
    await page.waitForFunction(() =>
      window.__fsEvents.filter((e) => e.name === "game_fullscreen").length === 1
    );
    assert.equal(await fsButton.getAttribute("aria-pressed"), "true");
    assert.equal(await fsButton.getAttribute("aria-label"), "Exit fullscreen");
    assert.equal(await notice.evaluate((el) => el.hidden), true);
    const enterEvents = await page.evaluate(() => window.__fsEvents.filter((e) => e.name === "game_fullscreen"));
    assert.equal(enterEvents.length, 1);
    assert.equal(enterEvents[0].data.enabled, true);
    assert.equal(enterEvents[0].data.success, true);

    await page.locator("#webrpg-shell > summary").click();
    await fsButton.click();
    await page.waitForFunction(() =>
      window.__fsEvents.filter((e) => e.name === "game_fullscreen").length === 2
    );
    assert.equal(await fsButton.getAttribute("aria-pressed"), "false");
    assert.equal(await fsButton.getAttribute("aria-label"), "Enter fullscreen");
    assert.equal(await notice.evaluate((el) => el.hidden), true);
    const allEvents = await page.evaluate(() => window.__fsEvents.filter((e) => e.name === "game_fullscreen"));
    assert.equal(allEvents.length, 2);
    assert.equal(allEvents[1].data.enabled, false);
    assert.equal(allEvents[1].data.success, true);
    assert.deepEqual(await page.evaluate(() => window.__webkitStats), { enter: 1, exit: 1 });
    assert.deepEqual(errors, []);
    await context.close();
  } finally { await browser.close(); }
});

test("fullscreen: tracks failure once and shows notice on webkitfullscreenerror", async () => {
  const browser = await launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1100, height: 700 } });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setContent(fixture);
    await page.addStyleTag({ path: css });
    await page.evaluate(() => {
      window.__fsEvents = [];
      window.insightflare = { track: (name, data) => window.__fsEvents.push({ name, data }) };
      Object.defineProperty(document, "fullscreenEnabled", { configurable: true, get: () => undefined });
      Object.defineProperty(document, "webkitFullscreenEnabled", { configurable: true, get: () => true });
      Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => null });
      Object.defineProperty(document, "webkitFullscreenElement", { configurable: true, get: () => null });
      Object.defineProperty(document.documentElement, "requestFullscreen", { configurable: true, value: undefined });
      Object.defineProperty(document, "exitFullscreen", { configurable: true, value: undefined });
      Object.defineProperty(document.documentElement, "webkitRequestFullscreen", {
        configurable: true,
        value: () => {
          setTimeout(() => {
            document.dispatchEvent(new Event("webkitfullscreenerror"));
          }, 0);
          return undefined;
        },
      });
      Object.defineProperty(document, "webkitExitFullscreen", { configurable: true, value: () => undefined });
    });
    await page.addScriptTag({ path: js });
    await page.waitForFunction(() => document.getElementById("webrpg-shell").dataset.phase === "docked", { timeout: 5500 });

    await page.locator("#webrpg-shell > summary").click();
    await page.locator('[data-wr-action="fullscreen"]').click();
    await page.waitForFunction(() =>
      window.__fsEvents.filter((e) => e.name === "game_fullscreen").length === 1
    );

    const notice = page.locator(".wr-notice");
    assert.equal(await notice.evaluate((el) => el.hidden), false);
    assert.equal(await notice.textContent(), "Fullscreen unavailable in this browser");
    const fsEvents = await page.evaluate(() => window.__fsEvents.filter((e) => e.name === "game_fullscreen"));
    assert.equal(fsEvents.length, 1);
    assert.equal(fsEvents[0].data.enabled, false);
    assert.equal(fsEvents[0].data.success, false);
    assert.deepEqual(errors, []);
    await context.close();
  } finally { await browser.close(); }
});

test("fullscreen: settles bounded timeout once when void-return WebKit emits no event", async () => {
  const browser = await launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1100, height: 700 } });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setContent(fixture);
    await page.addStyleTag({ path: css });
    await page.evaluate(() => {
      window.__fsEvents = [];
      window.insightflare = { track: (name, data) => window.__fsEvents.push({ name, data }) };
      Object.defineProperty(document, "fullscreenEnabled", { configurable: true, get: () => undefined });
      Object.defineProperty(document, "webkitFullscreenEnabled", { configurable: true, get: () => true });
      Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => null });
      Object.defineProperty(document, "webkitFullscreenElement", { configurable: true, get: () => null });
      Object.defineProperty(document.documentElement, "requestFullscreen", { configurable: true, value: undefined });
      Object.defineProperty(document, "exitFullscreen", { configurable: true, value: undefined });
      Object.defineProperty(document.documentElement, "webkitRequestFullscreen", {
        configurable: true,
        value: () => undefined,
      });
      Object.defineProperty(document, "webkitExitFullscreen", { configurable: true, value: () => undefined });
    });
    await page.addScriptTag({ path: js });
    await page.waitForFunction(() => document.getElementById("webrpg-shell").dataset.phase === "docked", { timeout: 5500 });

    await page.locator("#webrpg-shell > summary").click();
    await page.locator('[data-wr-action="fullscreen"]').click();
    // Must not record immediately before event or timeout.
    assert.equal(await page.evaluate(() => window.__fsEvents.filter((e) => e.name === "game_fullscreen").length), 0);

    await page.waitForFunction(() =>
      window.__fsEvents.filter((e) => e.name === "game_fullscreen").length === 1,
      { timeout: 3000 }
    );
    const notice = page.locator(".wr-notice");
    assert.equal(await notice.evaluate((el) => el.hidden), false);
    assert.equal(await notice.textContent(), "Fullscreen unavailable in this browser");
    const fsEvents = await page.evaluate(() => window.__fsEvents.filter((e) => e.name === "game_fullscreen"));
    assert.equal(fsEvents.length, 1);
    assert.equal(fsEvents[0].data.enabled, false);
    assert.equal(fsEvents[0].data.success, false);
    assert.deepEqual(errors, []);
    await context.close();
  } finally { await browser.close(); }
});

test("fullscreen: exits active game canvas fullscreen cleanly", async () => {
  const browser = await launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1100, height: 700 } });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setContent(fixture);
    await page.addStyleTag({ path: css });
    await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.id = "GameCanvas";
      document.getElementById("game").appendChild(canvas);
      let fsEl = canvas;
      window.__exitCalls = 0;
      window.__fsEvents = [];
      window.insightflare = { track: (name, data) => window.__fsEvents.push({ name, data }) };
      Object.defineProperty(document, "fullscreenEnabled", { configurable: true, get: () => true });
      Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => fsEl });
      Object.defineProperty(document, "exitFullscreen", {
        configurable: true,
        value: async () => {
          window.__exitCalls += 1;
          fsEl = null;
          document.dispatchEvent(new Event("fullscreenchange"));
        },
      });
    });
    await page.addScriptTag({ path: js });
    await page.waitForFunction(() => document.getElementById("webrpg-shell").dataset.phase === "docked", { timeout: 5500 });

    const fsButton = page.locator('[data-wr-action="fullscreen"]');
    assert.equal(await fsButton.getAttribute("aria-pressed"), "true");
    assert.equal(await fsButton.getAttribute("aria-label"), "Exit fullscreen");

    await page.locator("#webrpg-shell > summary").click();
    await fsButton.click();
    assert.equal(await page.evaluate(() => window.__exitCalls), 1);
    assert.equal(await fsButton.getAttribute("aria-pressed"), "false");
    assert.equal(await fsButton.getAttribute("aria-label"), "Enter fullscreen");
    assert.equal(await page.locator(".wr-notice").evaluate((el) => el.hidden), true);
    const fsEvents = await page.evaluate(() => window.__fsEvents.filter((e) => e.name === "game_fullscreen"));
    assert.equal(fsEvents.length, 1);
    assert.equal(fsEvents[0].data.enabled, false);
    assert.equal(fsEvents[0].data.success, true);
    assert.deepEqual(errors, []);
    await context.close();
  } finally { await browser.close(); }
});

test("fullscreen: displays notice and tracks failure when requestFullscreen rejects", async () => {
  const browser = await launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1100, height: 700 } });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setContent(fixture);
    await page.addStyleTag({ path: css });
    await page.evaluate(() => {
      window.__fsEvents = [];
      window.insightflare = { track: (name, data) => window.__fsEvents.push({ name, data }) };
      Object.defineProperty(document, "fullscreenEnabled", { configurable: true, get: () => true });
      Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => null });
      Object.defineProperty(document.documentElement, "requestFullscreen", {
        configurable: true,
        value: () => Promise.reject(new Error("Fullscreen denied")),
      });
      Object.defineProperty(document, "exitFullscreen", {
        configurable: true,
        value: () => Promise.resolve(),
      });
    });
    await page.addScriptTag({ path: js });
    await page.waitForFunction(() => document.getElementById("webrpg-shell").dataset.phase === "docked", { timeout: 5500 });

    await page.locator("#webrpg-shell > summary").click();
    await page.locator('[data-wr-action="fullscreen"]').click();

    const notice = page.locator(".wr-notice");
    assert.equal(await notice.evaluate((el) => el.hidden), false);
    assert.equal(await notice.textContent(), "Fullscreen unavailable in this browser");
    const fsEvents = await page.evaluate(() => window.__fsEvents.filter((e) => e.name === "game_fullscreen"));
    assert.equal(fsEvents.length, 1);
    assert.equal(fsEvents[0].data.enabled, false);
    assert.equal(fsEvents[0].data.success, false);
    assert.deepEqual(errors, []);
    await context.close();
  } finally { await browser.close(); }
});

// Durable regression tests for toolkit's PR-checkout shell.js/shell.css using a
// local copy of WebRPG-org/index's post-load loader and CSP-fallback markup with
// an HTTP-routed /logo.png (distinct from disposable cross-repo acceptance that
// runs actual WebRPG-org/index injectGameShell() with pinned toolkit@v1.1.0).
const shellCssSource = fs.readFileSync(css, "utf8");
const shellJsSource = fs.readFileSync(js, "utf8");
const gameCssSource = "html,body{margin:0;background:#111}#GameCanvas{display:block;width:320px;height:240px}";
const logoPngBytes = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64",
);
const postLoadInlineLoader = `<script>(function(){function l(){var d=document;if(d.getElementById("webrpg-shell-css"))return;var c=d.createElement("link");c.id="webrpg-shell-css";c.rel="stylesheet";c.href="/shell.css";c.onload=function(){var sh=d.getElementById("webrpg-shell");if(sh){sh.hidden=false;var im=sh.querySelector(".wr-logo img");if(im&&!im.getAttribute("src")&&im.dataset.wrSrc){im.onload=function(){if(im.naturalWidth)delete sh.dataset.logoError;};im.onerror=function(){sh.dataset.logoError="true";};im.src=im.dataset.wrSrc;if(im.complete&&im.naturalWidth)delete sh.dataset.logoError;}}if(d.getElementById("webrpg-shell-js"))return;var s=d.createElement("script");s.id="webrpg-shell-js";s.src="/shell.js";s.async=true;(d.body||d.documentElement).appendChild(s);};(d.head||d.documentElement).appendChild(c);}if(document.readyState==="complete"){setTimeout(l,0);}else{window.addEventListener("load",function(){setTimeout(l,0);},{once:true});}})();</script>`;

function buildPostLoadFixture(engine, { restrictiveCsp = false } = {}) {
  const gameScript = engine === "mv"
    ? `<script src="/js/main.js"></script>`
    : `<script src="/js/mz-main.js"></script>`;
  const cspMeta = restrictiveCsp
    ? `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'">`
    : "";
  const headShell = restrictiveCsp
    ? `<link rel="stylesheet" href="/shell.css">`
    : `<noscript><style>#webrpg-shell[hidden]{display:block}</style><link rel="stylesheet" href="/shell.css"></noscript>`;
  const shellScript = restrictiveCsp
    ? `<script src="/shell.js" defer></script>`
    : postLoadInlineLoader;
  return `<!doctype html><html><head><meta charset="utf-8">
${cspMeta}
<title>${engine.toUpperCase()} ${restrictiveCsp ? "CSP fallback" : "post-load"} fixture</title>
<link rel="stylesheet" href="/game.css">
${headShell}</head>
<body>
<details id="webrpg-shell"${restrictiveCsp ? "" : " hidden"} data-game="fixture-game" data-instance="fixture-instance" data-phase="intro" data-menu-direction="down" data-logo-error="true">
  <summary aria-label="Open WebRPG menu">
    <span class="wr-logo"><img data-wr-src="/logo.png" alt="" decoding="async"><span class="wr-logo-fallback">WR</span></span>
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
${shellScript}
${gameScript}
</body></html>`;
}

const mvBootScript = `window.__padEvents = [];
window.__cspViolations = [];
document.addEventListener("securitypolicyviolation", (event) => {
  window.__cspViolations.push(event.violatedDirective || event.effectiveDirective || "unknown");
});
for (const type of ["keydown", "keyup"]) {
  document.addEventListener(type, (event) => window.__padEvents.push([type, event.key, event.keyCode]));
}
window.SceneManager = {
  run() {
    window.__sceneManagerStarted = true;
    const canvas = document.createElement("canvas");
    canvas.id = "GameCanvas";
    canvas.width = 320;
    canvas.height = 240;
    document.body.appendChild(canvas);
    requestAnimationFrame(() => {
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#2b6cb0";
      ctx.fillRect(0, 0, 320, 240);
      window.__firstFramePainted = true;
    });
  }
};
window.onload = function () {
  window.__onloadFired = true;
  window.SceneManager.run();
};`;

const mzBootScript = `window.__padEvents = [];
window.__cspViolations = [];
document.addEventListener("securitypolicyviolation", (event) => {
  window.__cspViolations.push(event.violatedDirective || event.effectiveDirective || "unknown");
});
for (const type of ["keydown", "keyup"]) {
  document.addEventListener(type, (event) => window.__padEvents.push([type, event.key, event.keyCode]));
}
window.addEventListener("load", () => {
  window.__onloadFired = true;
  const s = document.createElement("script");
  s.src = "/js/mz-engine.js";
  document.body.appendChild(s);
});`;

const mzEngineScript = `window.SceneManager = {
  run() {
    window.__sceneManagerStarted = true;
    const canvas = document.createElement("canvas");
    canvas.id = "GameCanvas";
    canvas.width = 320;
    canvas.height = 240;
    document.body.appendChild(canvas);
    requestAnimationFrame(() => {
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#2f855a";
      ctx.fillRect(0, 0, 320, 240);
      window.__firstFramePainted = true;
    });
  }
};
window.SceneManager.run();`;

async function routePostLoadFixture(page, {
  engine,
  cssHandler,
  jsHandler,
  logoHandler = (route) => route.fulfill({ status: 200, contentType: "image/png", body: logoPngBytes }),
  restrictiveCsp = false,
}) {
  const html = buildPostLoadFixture(engine, { restrictiveCsp });
  await page.route("https://game.test/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/") {
      await route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html });
    } else if (url.pathname === "/game.css") {
      await route.fulfill({ status: 200, contentType: "text/css; charset=utf-8", body: gameCssSource });
    } else if (url.pathname === "/js/main.js") {
      await route.fulfill({ status: 200, contentType: "application/javascript; charset=utf-8", body: mvBootScript });
    } else if (url.pathname === "/js/mz-main.js") {
      await route.fulfill({ status: 200, contentType: "application/javascript; charset=utf-8", body: mzBootScript });
    } else if (url.pathname === "/js/mz-engine.js") {
      await route.fulfill({ status: 200, contentType: "application/javascript; charset=utf-8", body: mzEngineScript });
    } else if (url.pathname === "/shell.css") {
      await cssHandler(route);
    } else if (url.pathname === "/shell.js") {
      await jsHandler(route);
    } else if (url.pathname === "/logo.png") {
      await logoHandler(route);
    } else {
      await route.abort();
    }
  });
}

async function assertGameStartedAndPainted(page) {
  await page.waitForFunction(
    () => window.__onloadFired === true && window.__sceneManagerStarted === true && window.__firstFramePainted === true,
    undefined,
    { timeout: 2500 },
  );
  const pixelAlpha = await page.evaluate(() => {
    const canvas = document.getElementById("GameCanvas");
    const data = canvas.getContext("2d").getImageData(160, 120, 1, 1).data;
    return data[3];
  });
  assert.equal(pixelAlpha, 255);
}

async function assertLateShellControls(page, isMobile, { expectLogoLoaded = true } = {}) {
  await page.waitForFunction(
    () => document.getElementById("webrpg-shell").dataset.phase === "docked",
    undefined,
    { timeout: 5500 },
  );
  assert.equal(await page.evaluate(() => document.getElementById("webrpg-shell").hidden), false);
  if (expectLogoLoaded) {
    await page.waitForFunction(
      () => {
        const sh = document.getElementById("webrpg-shell");
        const im = sh.querySelector(".wr-logo img");
        return sh.dataset.logoError === undefined && im.complete && im.naturalWidth > 0;
      },
      undefined,
      { timeout: 2500 },
    );
  }
  await page.locator("#webrpg-shell > summary").click();
  assert.equal(await page.locator("#webrpg-shell").getAttribute("open"), "");
  if (isMobile) {
    await page.locator('[data-wr-action="gamepad"]').click();
    assert.equal(await page.locator("#webrpg-touch-controls").isVisible(), true);
    await page.locator('[data-wr-key="up"]').click();
    await page.locator('[data-wr-key="ok"]').click();
    const events = await page.evaluate(() => window.__padEvents);
    assert.ok(events.some((x) => x[0] === "keydown" && x[1] === "ArrowUp" && x[2] === 38));
    assert.ok(events.some((x) => x[0] === "keyup" && x[1] === "ArrowUp"));
    assert.ok(events.some((x) => x[0] === "keydown" && x[1] === "Enter" && x[2] === 13));
    assert.ok(events.some((x) => x[0] === "keyup" && x[1] === "Enter"));
  }
}

test("post-load loader: stalled shell.js does not block MV/MZ startup or first playable frame; late arrival enables controls", async () => {
  const browser = await launch();
  try {
    for (const scenario of [
      { engine: "mv", isMobile: false, contextOptions: { viewport: { width: 1100, height: 700 } } },
      { engine: "mz", isMobile: true, contextOptions: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
    ]) {
      const context = await browser.newContext(scenario.contextOptions);
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      let releaseJs;
      let jsRequested = false;
      const jsPending = new Promise((resolve) => { releaseJs = resolve; });
      await routePostLoadFixture(page, {
        engine: scenario.engine,
        cssHandler: (route) => route.fulfill({ status: 200, contentType: "text/css; charset=utf-8", body: shellCssSource }),
        jsHandler: async (route) => {
          jsRequested = true;
          await jsPending;
          await route.fulfill({ status: 200, contentType: "application/javascript; charset=utf-8", body: shellJsSource });
        },
      });
      await page.goto("https://game.test/", { waitUntil: "commit" });
      await assertGameStartedAndPainted(page);
      assert.equal(await page.evaluate(() => document.getElementById("webrpg-shell").dataset.wrInitialized ?? null), null);
      releaseJs();
      await assertLateShellControls(page, scenario.isMobile);
      assert.equal(jsRequested, true);
      assert.deepEqual(errors, []);
      await context.close();
    }
  } finally { await browser.close(); }
});

test("post-load loader: stalled shell.css does not block MV/MZ startup or cause FOUC; late arrival uncloaks and enables controls", async () => {
  const browser = await launch();
  try {
    for (const scenario of [
      { engine: "mv", isMobile: false, contextOptions: { viewport: { width: 1100, height: 700 } } },
      { engine: "mz", isMobile: true, contextOptions: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
    ]) {
      const context = await browser.newContext(scenario.contextOptions);
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      let releaseCss;
      let jsRequested = false;
      let logoRequested = false;
      const cssPending = new Promise((resolve) => { releaseCss = resolve; });
      await routePostLoadFixture(page, {
        engine: scenario.engine,
        cssHandler: async (route) => {
          await cssPending;
          await route.fulfill({ status: 200, contentType: "text/css; charset=utf-8", body: shellCssSource });
        },
        jsHandler: (route) => {
          jsRequested = true;
          return route.fulfill({ status: 200, contentType: "application/javascript; charset=utf-8", body: shellJsSource });
        },
        logoHandler: (route) => {
          logoRequested = true;
          return route.fulfill({ status: 200, contentType: "image/png", body: logoPngBytes });
        },
      });
      await page.goto("https://game.test/", { waitUntil: "commit" });
      await assertGameStartedAndPainted(page);
      assert.equal(await page.evaluate(() => document.getElementById("webrpg-shell").hidden), true);
      assert.equal(jsRequested, false);
      assert.equal(logoRequested, false);
      releaseCss();
      await assertLateShellControls(page, scenario.isMobile);
      assert.equal(jsRequested, true);
      assert.equal(logoRequested, true);
      assert.deepEqual(errors, []);
      await context.close();
    }
  } finally { await browser.close(); }
});

test("post-load loader: stalled or aborted /logo.png does not block MV/MZ startup; WR fallback renders until logo loads", async () => {
  const browser = await launch();
  try {
    for (const scenario of [
      { engine: "mv", isMobile: false, contextOptions: { viewport: { width: 1100, height: 700 } } },
      { engine: "mz", isMobile: true, contextOptions: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
    ]) {
      const context = await browser.newContext(scenario.contextOptions);
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      let releaseLogo;
      let logoRequested = false;
      const logoPending = new Promise((resolve) => { releaseLogo = resolve; });
      await routePostLoadFixture(page, {
        engine: scenario.engine,
        cssHandler: (route) => route.fulfill({ status: 200, contentType: "text/css; charset=utf-8", body: shellCssSource }),
        jsHandler: (route) => route.fulfill({ status: 200, contentType: "application/javascript; charset=utf-8", body: shellJsSource }),
        logoHandler: async (route) => {
          logoRequested = true;
          await logoPending;
          await route.fulfill({ status: 200, contentType: "image/png", body: logoPngBytes });
        },
      });
      await page.goto("https://game.test/", { waitUntil: "commit" });
      await assertGameStartedAndPainted(page);
      await page.waitForFunction(
        () => document.getElementById("webrpg-shell").dataset.phase === "docked",
        undefined,
        { timeout: 5500 },
      );
      assert.equal(logoRequested, true);
      assert.equal(await page.evaluate(() => document.getElementById("webrpg-shell").hidden), false);
      assert.equal(await page.evaluate(() => document.getElementById("webrpg-shell").dataset.logoError), "true");
      assert.equal(await page.locator("#webrpg-shell .wr-logo-fallback").isVisible(), true);
      releaseLogo();
      await assertLateShellControls(page, scenario.isMobile, { expectLogoLoaded: true });
      assert.deepEqual(errors, []);
      await context.close();
    }

    // Aborted /logo.png retains WR fallback without blocking startup or throwing errors.
    const abortContext = await browser.newContext({ viewport: { width: 1100, height: 700 } });
    const abortPage = await abortContext.newPage();
    const abortErrors = [];
    abortPage.on("pageerror", (error) => abortErrors.push(error.message));
    await routePostLoadFixture(abortPage, {
      engine: "mv",
      cssHandler: (route) => route.fulfill({ status: 200, contentType: "text/css; charset=utf-8", body: shellCssSource }),
      jsHandler: (route) => route.fulfill({ status: 200, contentType: "application/javascript; charset=utf-8", body: shellJsSource }),
      logoHandler: (route) => route.abort("failed"),
    });
    await abortPage.goto("https://game.test/");
    await assertGameStartedAndPainted(abortPage);
    await assertLateShellControls(abortPage, false, { expectLogoLoaded: false });
    assert.equal(await abortPage.evaluate(() => document.getElementById("webrpg-shell").dataset.logoError), "true");
    assert.equal(await abortPage.locator("#webrpg-shell .wr-logo-fallback").isVisible(), true);
    assert.deepEqual(abortErrors, []);
    await abortContext.close();
  } finally { await browser.close(); }
});

test("post-load loader: aborted shell.js or shell.css does not block MV/MZ startup or cause page errors", async () => {
  const browser = await launch();
  try {
    // 1. Aborted shell.js (MV)
    const jsAbortContext = await browser.newContext({ viewport: { width: 1100, height: 700 } });
    const jsAbortPage = await jsAbortContext.newPage();
    const jsAbortErrors = [];
    jsAbortPage.on("pageerror", (error) => jsAbortErrors.push(error.message));
    await routePostLoadFixture(jsAbortPage, {
      engine: "mv",
      cssHandler: (route) => route.fulfill({ status: 200, contentType: "text/css; charset=utf-8", body: shellCssSource }),
      jsHandler: (route) => route.abort("failed"),
    });
    await jsAbortPage.goto("https://game.test/");
    await assertGameStartedAndPainted(jsAbortPage);
    assert.equal(await jsAbortPage.evaluate(() => document.getElementById("webrpg-shell").dataset.wrInitialized ?? null), null);
    assert.deepEqual(jsAbortErrors, []);
    await jsAbortContext.close();

    // 2. Aborted shell.css (MZ)
    const cssAbortContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const cssAbortPage = await cssAbortContext.newPage();
    const cssAbortErrors = [];
    cssAbortPage.on("pageerror", (error) => cssAbortErrors.push(error.message));
    await routePostLoadFixture(cssAbortPage, {
      engine: "mz",
      cssHandler: (route) => route.abort("failed"),
      jsHandler: (route) => route.abort("failed"),
    });
    await cssAbortPage.goto("https://game.test/");
    await assertGameStartedAndPainted(cssAbortPage);
    assert.equal(await cssAbortPage.evaluate(() => document.getElementById("webrpg-shell").hidden), true);
    assert.equal(await cssAbortPage.evaluate(() => document.getElementById("webrpg-shell").dataset.wrInitialized ?? null), null);
    assert.deepEqual(cssAbortErrors, []);
    await cssAbortContext.close();
  } finally { await browser.close(); }
});

test("CSP external fallback: restrictive meta CSP avoids inline violations, never leaves shell cloaked, and preserves MV/MZ startup and controls", async () => {
  const browser = await launch();
  try {
    for (const scenario of [
      { engine: "mv", isMobile: false, contextOptions: { viewport: { width: 1100, height: 700 } } },
      { engine: "mz", isMobile: true, contextOptions: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
    ]) {
      const context = await browser.newContext(scenario.contextOptions);
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      let logoRequested = false;
      await routePostLoadFixture(page, {
        engine: scenario.engine,
        restrictiveCsp: true,
        cssHandler: (route) => route.fulfill({ status: 200, contentType: "text/css; charset=utf-8", body: shellCssSource }),
        jsHandler: (route) => route.fulfill({ status: 200, contentType: "application/javascript; charset=utf-8", body: shellJsSource }),
        logoHandler: (route) => {
          logoRequested = true;
          return route.fulfill({ status: 200, contentType: "image/png", body: logoPngBytes });
        },
      });
      await page.goto("https://game.test/");
      await assertGameStartedAndPainted(page);
      await assertLateShellControls(page, scenario.isMobile, { expectLogoLoaded: false });
      assert.equal(logoRequested, false);
      assert.equal(await page.evaluate(() => document.getElementById("webrpg-shell").dataset.logoError), "true");
      assert.equal(await page.locator("#webrpg-shell .wr-logo-fallback").isVisible(), true);
      assert.deepEqual(await page.evaluate(() => window.__cspViolations), []);
      assert.deepEqual(errors, []);
      await context.close();
    }
  } finally { await browser.close(); }
});

test("shell.js fallback: early head script initializes on DOMContentLoaded and preserves duplicate-init guard", async () => {
  const browser = await launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1100, height: 700 } });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const earlyHtml = `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="/shell.css">
<script src="/shell.js"></script>
</head><body>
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
    await page.route("https://game.test/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/") {
        await route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: earlyHtml });
      } else if (url.pathname === "/shell.css") {
        await route.fulfill({ status: 200, contentType: "text/css; charset=utf-8", body: shellCssSource });
      } else if (url.pathname === "/shell.js") {
        await route.fulfill({ status: 200, contentType: "application/javascript; charset=utf-8", body: shellJsSource });
      } else {
        await route.abort();
      }
    });
    await page.goto("https://game.test/");
    await page.waitForFunction(
      () => document.getElementById("webrpg-shell").dataset.phase === "docked",
      undefined,
      { timeout: 5500 },
    );
    assert.equal(await page.evaluate(() => document.getElementById("webrpg-shell").dataset.wrInitialized), "true");
    // Re-running shell.js must be a no-op because wrInitialized is already set.
    await page.addScriptTag({ content: shellJsSource });
    assert.equal(await page.evaluate(() => document.getElementById("webrpg-shell").dataset.phase), "docked");
    assert.deepEqual(errors, []);
    await context.close();
  } finally { await browser.close(); }
});
