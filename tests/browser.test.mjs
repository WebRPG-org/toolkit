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
    // Every event of one page load has the same ID, and another load has its own.
    const [playId, ...others] = new Set(events.map(e => e.data.playId));
    assert.match(playId, /^[0-9a-f]{16}$/);
    assert.deepEqual(others, []);
    const again = await browser.newPage();
    await again.setContent(fixture);
    await again.evaluate(() => {
      window.__events = [];
      window.insightflare = { track: (name, data) => window.__events.push({ name, data }) };
      document.querySelector("[data-wr-nav]").addEventListener("click", e => e.preventDefault());
    });
    await again.addScriptTag({ path: js });
    await again.evaluate(() => document.querySelector("[data-wr-nav]").click());
    const [first] = await again.evaluate(() => window.__events);
    assert.match(first.data.playId, /^[0-9a-f]{16}$/);
    assert.notEqual(first.data.playId, playId);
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

test("mobile: #webrpg-touch-controls and #webrpg-shell isolate touch, mouse, and pointer events", async () => {
  const browser = await launch();
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    const errors = [];
    await mount(page, errors);
    await page.waitForFunction(() => document.getElementById("webrpg-shell").dataset.phase === "docked", { timeout: 5500 });

    await page.evaluate(() => {
      window.__leakedEvents = [];
      for (const type of [
        "touchstart", "touchmove", "touchend", "touchcancel",
        "mousedown", "mousemove", "mouseup", "click",
        "pointerdown", "pointermove", "pointerup", "pointercancel",
      ]) {
        document.addEventListener(type, (e) => window.__leakedEvents.push(e.type));
      }
      window.__navClicked = false;
      document.querySelector("[data-wr-nav]").addEventListener("click", (e) => {
        e.preventDefault();
        window.__navClicked = true;
      });
    });

    // Tapping #webrpg-shell > summary toggles open and leaks no raw events to document
    const summary = page.locator("#webrpg-shell > summary");
    await summary.tap();
    assert.equal(await page.locator("#webrpg-shell").getAttribute("open"), "");
    assert.deepEqual(await page.evaluate(() => window.__leakedEvents), []);

    // Link navigation inside #webrpg-shell works and leaks no raw events
    await page.locator("[data-wr-nav]").tap();
    assert.equal(await page.evaluate(() => window.__navClicked), true);
    assert.deepEqual(await page.evaluate(() => window.__leakedEvents), []);

    // Enabling virtual controls via menu button works and leaks no raw events
    await page.locator('[data-wr-action="gamepad"]').tap();
    assert.equal(await page.locator("#webrpg-touch-controls").isVisible(), true);
    assert.deepEqual(await page.evaluate(() => window.__leakedEvents), []);

    // Tapping virtual pad delivers ArrowUp keydown/keyup and leaks zero raw events to document
    await page.evaluate(() => { window.__padEvents = []; });
    await page.locator('[data-wr-key="up"]').tap();
    const padEvents = await page.evaluate(() => window.__padEvents);
    assert.ok(padEvents.some((x) => x[0] === "keydown" && x[1] === "ArrowUp" && x[2] === 38));
    assert.ok(padEvents.some((x) => x[0] === "keyup" && x[1] === "ArrowUp"));
    assert.deepEqual(await page.evaluate(() => window.__leakedEvents), []);

    // Clicking virtual pad also leaks zero mouse/pointer/click events to document
    await page.locator('[data-wr-key="ok"]').click();
    assert.deepEqual(await page.evaluate(() => window.__leakedEvents), []);

    // Dragging #webrpg-shell > summary still snaps to the opposite edge
    const r = await summary.boundingBox();
    assert.ok(r);
    const dragTargetX = await page.evaluate(() => Math.round(window.visualViewport.width - 30));
    await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
    await page.mouse.down();
    await page.mouse.move(dragTargetX, r.y + r.height / 2 + 40, { steps: 10 });
    await page.mouse.up();
    await page.waitForFunction(() => document.getElementById("webrpg-shell").dataset.phase === "docked", { timeout: 3000 });
    assert.equal(await page.locator("#webrpg-shell").getAttribute("data-menu-direction"), "left");

    assert.deepEqual(errors, []);
    await context.close();
  } finally { await browser.close(); }
});

test("desktop: Escape closes #webrpg-shell without leaking to window, and passes through when closed", async () => {
  const browser = await launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1100, height: 700 } });
    const page = await context.newPage();
    const errors = [];
    await mount(page, errors);
    await page.waitForFunction(() => document.getElementById("webrpg-shell").dataset.phase === "docked", { timeout: 5500 });

    await page.evaluate(() => {
      window.__windowEscapes = 0;
      window.addEventListener("keydown", (e) => {
        if (e.key === "Escape") window.__windowEscapes++;
      });
    });

    // Open shell and press Escape: closes shell, focuses summary, zero Escape events reach window
    await page.locator("#webrpg-shell > summary").click();
    assert.equal(await page.locator("#webrpg-shell").getAttribute("open"), "");
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#webrpg-shell").getAttribute("open"), null);
    assert.equal(await page.evaluate(() => document.activeElement === document.querySelector("#webrpg-shell > summary")), true);
    assert.equal(await page.evaluate(() => window.__windowEscapes), 0);

    // Press Escape while shell is closed: delivers Escape to window normally
    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(() => window.__windowEscapes), 1);

    assert.deepEqual(errors, []);
    await context.close();
  } finally { await browser.close(); }
});

test("mobile: multi-touch virtual shift sets shiftKey on concurrent directional keys", async () => {
  const browser = await launch();
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    const errors = [];
    await mount(page, errors);
    await page.waitForFunction(() => document.getElementById("webrpg-shell").dataset.phase === "docked", { timeout: 5500 });

    await page.locator("#webrpg-shell > summary").tap();
    await page.locator('[data-wr-action="gamepad"]').tap();
    assert.equal(await page.locator("#webrpg-touch-controls").isVisible(), true);

    await page.evaluate(() => {
      window.__keyDetails = [];
      window.__leakedEvents = [];
      for (const type of ["keydown", "keyup"]) {
        document.addEventListener(type, (e) =>
          window.__keyDetails.push({ type, key: e.key, shiftKey: e.shiftKey }));
      }
      for (const type of [
        "touchstart", "touchmove", "touchend", "touchcancel",
        "mousedown", "mousemove", "mouseup", "click",
        "pointerdown", "pointermove", "pointerup", "pointercancel",
      ]) {
        document.addEventListener(type, (e) => window.__leakedEvents.push(e.type));
      }
    });

    const shiftBox = await page.locator('[data-wr-key="shift"]').boundingBox();
    const upBox = await page.locator('[data-wr-key="up"]').boundingBox();
    assert.ok(shiftBox && upBox);
    const shiftPoint = { x: Math.round(shiftBox.x + shiftBox.width / 2), y: Math.round(shiftBox.y + shiftBox.height / 2), id: 1 };
    const upPoint = { x: Math.round(upBox.x + upBox.width / 2), y: Math.round(upBox.y + upBox.height / 2), id: 2 };

    const cdp = await context.newCDPSession(page);
    // Finger 1 holds shift
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [shiftPoint] });
    // Finger 2 presses up while finger 1 remains on shift
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [shiftPoint, upPoint] });
    // Finger 2 releases up while finger 1 remains on shift
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [shiftPoint] });
    // Finger 1 releases shift
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });

    // Press up again after shift is released
    await page.locator('[data-wr-key="up"]').tap();

    const details = await page.evaluate(() => window.__keyDetails);
    const upDowns = details.filter((e) => e.type === "keydown" && e.key === "ArrowUp");
    assert.equal(upDowns.length, 2, JSON.stringify(details));
    assert.equal(upDowns[0].shiftKey, true, "ArrowUp while shift is held must have shiftKey: true");
    assert.equal(upDowns[1].shiftKey, false, "ArrowUp after shift is released must have shiftKey: false");
    assert.deepEqual(await page.evaluate(() => window.__leakedEvents), []);

    assert.deepEqual(errors, []);
    await context.close();
  } finally { await browser.close(); }
});

test("analytics: trusted virtual-controller taps still record game_engaged milestone", async () => {
  const browser = await launch();
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    await page.clock.install();
    await page.setContent(fixture);
    await page.addStyleTag({ path: css });
    await page.evaluate(() => {
      window.__events = [];
      window.insightflare = { track: (name, data) => window.__events.push({ name, data }) };
      window.Utils = { RPGMAKER_NAME: "MZ" };
      window.Scene_Map = class Scene_Map { isStarted() { return true; } };
      window.SceneManager = { _scene: new window.Scene_Map() };
    });
    await page.addScriptTag({ path: js });
    await page.clock.runFor(1200);
    await page.locator("#webrpg-shell > summary").tap();
    await page.locator('[data-wr-action="gamepad"]').tap();
    await page.locator('[data-wr-key="up"]').tap();
    await page.clock.runFor(62000);
    const events = await page.evaluate(() => window.__events);
    assert.equal(events.filter((e) => e.name === "game_ready").length, 1);
    assert.equal(events.filter((e) => e.name === "game_engaged" && e.data.milestone === 60).length, 1);
    await context.close();
  } finally { await browser.close(); }
});

test("desktop: cross-boundary gestures isolate by origin (RPG Maker MV TouchInput and drag-to-snap)", async () => {
  const browser = await launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1100, height: 700 } });
    const page = await context.newPage();
    const errors = [];
    await mount(page, errors);
    await page.waitForFunction(() => document.getElementById("webrpg-shell").dataset.phase === "docked", { timeout: 5500 });

    await page.evaluate(() => {
      window.__touchInput = { _mousePressed: false, pointers: new Set(), events: [] };
      document.addEventListener("mousedown", (e) => {
        window.__touchInput._mousePressed = true;
        window.__touchInput.events.push(e.type);
      });
      document.addEventListener("mouseup", (e) => {
        window.__touchInput._mousePressed = false;
        window.__touchInput.events.push(e.type);
      });
      document.addEventListener("pointerdown", (e) => {
        window.__touchInput.pointers.add(e.pointerId);
        window.__touchInput.events.push(e.type);
      });
      document.addEventListener("pointerup", (e) => {
        window.__touchInput.pointers.delete(e.pointerId);
        window.__touchInput.events.push(e.type);
      });
      document.addEventListener("pointercancel", (e) => {
        window.__touchInput.pointers.delete(e.pointerId);
        window.__touchInput.events.push(e.type);
      });
      for (const type of ["mousemove", "pointermove", "click"]) {
        document.addEventListener(type, (e) => window.__touchInput.events.push(e.type));
      }
    });

    const summary = page.locator("#webrpg-shell > summary");
    const box = await summary.boundingBox();
    assert.ok(box);
    const shellX = box.x + box.width / 2;
    const shellY = box.y + box.height / 2;

    // Direction 1 (Game -> #webrpg-shell): press in game, drag onto shell, release
    await page.mouse.move(500, 250);
    await page.mouse.down();
    assert.equal(await page.evaluate(() => window.__touchInput._mousePressed), true);
    await page.mouse.move(shellX, shellY, { steps: 8 });
    await page.mouse.up();
    const afterGameToShell = await page.evaluate(() => ({
      mousePressed: window.__touchInput._mousePressed,
      activePointers: window.__touchInput.pointers.size,
      events: window.__touchInput.events,
    }));
    assert.equal(afterGameToShell.mousePressed, false, "RPG Maker _mousePressed must clear on release over #webrpg-shell");
    assert.equal(afterGameToShell.activePointers, 0, "active pointer must clear on release over #webrpg-shell");
    assert.ok(afterGameToShell.events.includes("mouseup"));
    assert.ok(afterGameToShell.events.includes("pointerup"));

    // Direction 1 cancellation (Game -> #webrpg-shell): pointerdown in game, pointercancel on shell
    await page.evaluate(() => {
      window.__touchInput.events = [];
      const game = document.getElementById("game");
      const target = document.querySelector("#webrpg-shell > summary");
      game.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 41, pointerType: "mouse" }));
      target.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: 41, pointerType: "mouse" }));
    });
    assert.equal(await page.evaluate(() => window.__touchInput.pointers.has(41)), false);
    assert.deepEqual(await page.evaluate(() => window.__touchInput.events), ["pointerdown", "pointercancel"]);

    // Direction 2 (#webrpg-shell -> Game): drag docked summary across #game to snap
    await page.evaluate(() => { window.__touchInput.events = []; });
    await page.mouse.move(shellX, shellY);
    await page.mouse.down();
    await page.mouse.move(1040, 110, { steps: 10 });
    await page.mouse.up();
    await page.waitForFunction(() => document.getElementById("webrpg-shell").dataset.phase === "docked", { timeout: 3000 });
    assert.equal(await page.locator("#webrpg-shell").getAttribute("data-menu-direction"), "left");
    assert.deepEqual(await page.evaluate(() => window.__touchInput.events), []);
    assert.equal(await page.evaluate(() => window.__touchInput._mousePressed), false);

    // Direction 2 (#webrpg-shell open menu -> Game without pointer capture + pointercancel on game)
    await summary.click();
    assert.equal(await page.locator("#webrpg-shell").getAttribute("open"), "");
    await page.evaluate(() => { window.__touchInput.events = []; });
    const navBox = await page.locator("#webrpg-shell .wr-menu").boundingBox();
    assert.ok(navBox);
    await page.mouse.move(navBox.x + 8, navBox.y + 8);
    await page.mouse.down();
    await page.mouse.move(500, 300, { steps: 6 });
    await page.mouse.up();
    await page.evaluate(() => {
      const target = document.querySelector("#webrpg-shell");
      const game = document.getElementById("game");
      target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 42, pointerType: "mouse" }));
      game.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: 42, pointerType: "mouse" }));
      // Unpaired/idle terminal events on overlay must remain isolated (no blanket leak)
      target.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      target.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 99, pointerType: "mouse" }));
    });
    assert.deepEqual(await page.evaluate(() => window.__touchInput.events), []);

    assert.deepEqual(errors, []);
    await context.close();
  } finally { await browser.close(); }
});

test("mobile: cross-boundary touch/pointer release and cancellation across overlays", async () => {
  const browser = await launch();
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    const errors = [];
    await mount(page, errors);
    await page.waitForFunction(() => document.getElementById("webrpg-shell").dataset.phase === "docked", { timeout: 5500 });

    await page.locator("#webrpg-shell > summary").tap();
    await page.locator('[data-wr-action="gamepad"]').tap();
    assert.equal(await page.locator("#webrpg-touch-controls").isVisible(), true);

    await page.evaluate(() => {
      window.__gameInput = {
        mousePressed: false,
        touches: new Set(),
        pointers: new Set(),
        events: [],
      };
      document.addEventListener("mousedown", (e) => {
        window.__gameInput.mousePressed = true;
        window.__gameInput.events.push(e.type);
      });
      document.addEventListener("mouseup", (e) => {
        window.__gameInput.mousePressed = false;
        window.__gameInput.events.push(e.type);
      });
      document.addEventListener("pointerdown", (e) => {
        window.__gameInput.pointers.add(e.pointerId);
        window.__gameInput.events.push(e.type);
      });
      for (const type of ["pointerup", "pointercancel"]) {
        document.addEventListener(type, (e) => {
          window.__gameInput.pointers.delete(e.pointerId);
          window.__gameInput.events.push(e.type);
        });
      }
      document.addEventListener("touchstart", (e) => {
        for (const t of e.changedTouches) window.__gameInput.touches.add(t.identifier);
        window.__gameInput.events.push(e.type);
      });
      for (const type of ["touchend", "touchcancel"]) {
        document.addEventListener(type, (e) => {
          for (const t of e.changedTouches) window.__gameInput.touches.delete(t.identifier);
          window.__gameInput.events.push(e.type);
        });
      }
      for (const type of ["mousemove", "pointermove", "touchmove", "click"]) {
        document.addEventListener(type, (e) => window.__gameInput.events.push(e.type));
      }
    });

    const upBox = await page.locator('[data-wr-key="up"]').boundingBox();
    const okBox = await page.locator('[data-wr-key="ok"]').boundingBox();
    assert.ok(upBox && okBox);

    // Direction 1 (Game -> #webrpg-touch-controls): mouse press in game, drag onto D-pad, release
    await page.evaluate(() => { window.__padEvents = []; window.__gameInput.events = []; });
    await page.mouse.move(195, 220);
    await page.mouse.down();
    await page.mouse.move(upBox.x + upBox.width / 2, upBox.y + upBox.height / 2, { steps: 6 });
    await page.mouse.up();
    assert.equal(await page.evaluate(() => window.__gameInput.mousePressed), false);
    assert.equal(await page.evaluate(() => window.__gameInput.pointers.size), 0);
    assert.ok(await page.evaluate(() => window.__gameInput.events.includes("mouseup")));
    assert.ok(await page.evaluate(() => window.__gameInput.events.includes("pointerup")));
    assert.deepEqual(await page.evaluate(() => window.__padEvents), [], "outside-origin drag onto D-pad must not trigger virtual key");

    // Direction 1 touch release & cancel (Game -> #webrpg-shell and #webrpg-touch-controls)
    await page.evaluate(() => {
      window.__gameInput.events = [];
      const game = document.getElementById("game");
      const shellEl = document.getElementById("webrpg-shell");
      const okBtn = document.querySelector('[data-wr-key="ok"]');
      const t1 = new Touch({ identifier: 10, target: game, clientX: 195, clientY: 220 });
      game.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, cancelable: true, touches: [t1], changedTouches: [t1] }));
      shellEl.dispatchEvent(new TouchEvent("touchend", { bubbles: true, cancelable: true, touches: [], changedTouches: [t1] }));

      const t2 = new Touch({ identifier: 11, target: game, clientX: 195, clientY: 220 });
      game.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, cancelable: true, touches: [t2], changedTouches: [t2] }));
      okBtn.dispatchEvent(new TouchEvent("touchcancel", { bubbles: true, cancelable: true, touches: [], changedTouches: [t2] }));

      game.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 51, pointerType: "touch" }));
      okBtn.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: 51, pointerType: "touch" }));
    });
    assert.equal(await page.evaluate(() => window.__gameInput.touches.size), 0);
    assert.equal(await page.evaluate(() => window.__gameInput.pointers.size), 0);
    assert.deepEqual(
      await page.evaluate(() => window.__gameInput.events),
      ["touchstart", "touchend", "touchstart", "touchcancel", "pointerdown", "pointercancel"],
    );

    // Direction 2 (#webrpg-touch-controls -> Game): mouse press on D-pad, drag out to game, release
    await page.evaluate(() => { window.__padEvents = []; window.__gameInput.events = []; });
    await page.mouse.move(upBox.x + upBox.width / 2, upBox.y + upBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(195, 220, { steps: 6 });
    await page.mouse.up();
    const padAfterDragOut = await page.evaluate(() => window.__padEvents);
    assert.ok(padAfterDragOut.some((x) => x[0] === "keydown" && x[1] === "ArrowUp"));
    assert.ok(padAfterDragOut.some((x) => x[0] === "keyup" && x[1] === "ArrowUp"));
    assert.deepEqual(await page.evaluate(() => window.__gameInput.events), []);

    // Direction 2 touch cancellation on virtual controls via CDP + cross-boundary touchcancel/pointercancel
    await page.evaluate(() => { window.__padEvents = []; window.__gameInput.events = []; });
    const cdp = await context.newCDPSession(page);
    const okPoint = { x: Math.round(okBox.x + okBox.width / 2), y: Math.round(okBox.y + okBox.height / 2), id: 7 };
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [okPoint] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
    const padAfterCancel = await page.evaluate(() => window.__padEvents);
    assert.ok(padAfterCancel.some((x) => x[0] === "keydown" && x[1] === "Enter"));
    assert.ok(padAfterCancel.some((x) => x[0] === "keyup" && x[1] === "Enter"), "virtual key must release on touchCancel");
    assert.deepEqual(await page.evaluate(() => window.__gameInput.events), []);

    await page.evaluate(() => {
      const game = document.getElementById("game");
      const okBtn = document.querySelector('[data-wr-key="ok"]');
      const t3 = new Touch({ identifier: 22, target: okBtn, clientX: 300, clientY: 700 });
      okBtn.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, cancelable: true, touches: [t3], changedTouches: [t3] }));
      game.dispatchEvent(new TouchEvent("touchcancel", { bubbles: true, cancelable: true, touches: [], changedTouches: [t3] }));
      okBtn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 52, pointerType: "touch" }));
      game.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: 52, pointerType: "touch" }));
    });
    assert.deepEqual(await page.evaluate(() => window.__gameInput.events), []);

    assert.deepEqual(errors, []);
    await context.close();
  } finally { await browser.close(); }
});

test("desktop: interleaved multi-button mouse gestures preserve per-button ownership", async () => {
  const browser = await launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1100, height: 700 } });
    const page = await context.newPage();
    const errors = [];
    await mount(page, errors);
    await page.waitForFunction(() => document.getElementById("webrpg-shell").dataset.phase === "docked", undefined, { timeout: 5500 });

    await page.evaluate(() => {
      window.__mvInput = { _mousePressed: false, _rightPressed: false, events: [] };
      document.addEventListener("mousedown", (e) => {
        if (e.button === 0) window.__mvInput._mousePressed = true;
        if (e.button === 2) window.__mvInput._rightPressed = true;
        window.__mvInput.events.push({ type: e.type, button: e.button });
      });
      document.addEventListener("mouseup", (e) => {
        if (e.button === 0) window.__mvInput._mousePressed = false;
        if (e.button === 2) window.__mvInput._rightPressed = false;
        window.__mvInput.events.push({ type: e.type, button: e.button });
      });
      for (const type of ["click", "auxclick"]) {
        document.addEventListener(type, (e) => {
          window.__mvInput.events.push({ type: e.type, button: e.button });
        });
      }
    });

    const summary = page.locator("#webrpg-shell > summary");
    const box = await summary.boundingBox();
    assert.ok(box);
    const shellX = box.x + box.width / 2;
    const shellY = box.y + box.height / 2;

    // Scenario 1: left mousedown in game -> drag onto toolbar -> right mousedown/up on toolbar -> left mouseup on toolbar
    await page.mouse.move(500, 250);
    await page.mouse.down({ button: "left" });
    assert.equal(await page.evaluate(() => window.__mvInput._mousePressed), true);
    await page.mouse.move(shellX, shellY, { steps: 6 });
    await page.mouse.down({ button: "right" });
    await page.mouse.up({ button: "right" });
    const midState = await page.evaluate(() => ({
      mousePressed: window.__mvInput._mousePressed,
      rightPressed: window.__mvInput._rightPressed,
      events: window.__mvInput.events,
    }));
    assert.equal(midState.mousePressed, true, "left button should still be pressed after toolbar right-click");
    assert.equal(midState.rightPressed, false, "toolbar right mousedown must not leak to game");
    assert.equal(midState.events.some((e) => e.button === 2), false, "no right-button events may leak from toolbar");

    await page.mouse.up({ button: "left" });
    const afterLeftUp = await page.evaluate(() => ({
      mousePressed: window.__mvInput._mousePressed,
      events: window.__mvInput.events,
    }));
    assert.equal(afterLeftUp.mousePressed, false, "left mouseup on toolbar must forward and clear MV _mousePressed");
    assert.ok(afterLeftUp.events.some((e) => e.type === "mouseup" && e.button === 0));
    assert.equal(afterLeftUp.events.some((e) => e.button === 2), false, "toolbar right-button events must stay isolated");

    // Scenario 2: right mousedown in game -> drag onto toolbar -> left click on toolbar -> right mouseup on toolbar
    await page.evaluate(() => { window.__mvInput.events = []; });
    await page.mouse.move(500, 250);
    await page.mouse.down({ button: "right" });
    assert.equal(await page.evaluate(() => window.__mvInput._rightPressed), true);
    await page.mouse.move(shellX, shellY, { steps: 6 });
    await page.mouse.down({ button: "left" });
    await page.mouse.up({ button: "left" });
    assert.equal(await page.locator("#webrpg-shell").getAttribute("open"), "", "toolbar left-click must still open shell");
    const afterToolbarLeftClick = await page.evaluate(() => ({
      mousePressed: window.__mvInput._mousePressed,
      rightPressed: window.__mvInput._rightPressed,
      events: window.__mvInput.events,
    }));
    assert.equal(afterToolbarLeftClick.mousePressed, false, "toolbar left-click must not leak to game");
    assert.equal(afterToolbarLeftClick.rightPressed, true, "game right button must remain pressed");
    assert.equal(afterToolbarLeftClick.events.some((e) => e.button === 0), false, "no toolbar left-button or click events may leak");

    await page.mouse.up({ button: "right" });
    const afterRightUp = await page.evaluate(() => ({
      rightPressed: window.__mvInput._rightPressed,
      events: window.__mvInput.events,
    }));
    assert.equal(afterRightUp.rightPressed, false, "right mouseup on toolbar must forward and clear game state");
    assert.ok(afterRightUp.events.some((e) => e.type === "mouseup" && e.button === 2));
    assert.equal(afterRightUp.events.some((e) => e.button === 0), false);

    // Close menu by clicking game, then test Scenario 3:
    // left mousedown in game -> move to toolbar -> right mousedown on toolbar -> drag back to game -> right up isolated -> left up clears
    await page.locator("#game").click({ position: { x: 500, y: 250 } });
    assert.equal(await page.locator("#webrpg-shell").getAttribute("open"), null);
    await page.evaluate(() => { window.__mvInput.events = []; });

    await page.mouse.move(500, 250);
    await page.mouse.down({ button: "left" });
    await page.mouse.move(shellX, shellY, { steps: 4 });
    await page.mouse.down({ button: "right" });
    await page.mouse.move(500, 250, { steps: 4 });
    await page.mouse.up({ button: "right" });
    const afterRightUpOnGame = await page.evaluate(() => ({
      mousePressed: window.__mvInput._mousePressed,
      events: window.__mvInput.events,
    }));
    assert.equal(afterRightUpOnGame.mousePressed, true);
    assert.equal(afterRightUpOnGame.events.some((e) => e.button === 2), false, "toolbar-origin right mouseup over game must not leak");

    await page.mouse.up({ button: "left" });
    const finalState = await page.evaluate(() => ({
      mousePressed: window.__mvInput._mousePressed,
      events: window.__mvInput.events,
    }));
    assert.equal(finalState.mousePressed, false);
    assert.ok(finalState.events.some((e) => e.type === "mouseup" && e.button === 0));
    assert.equal(finalState.events.some((e) => e.button === 2), false);

    assert.deepEqual(errors, []);
    await context.close();
  } finally { await browser.close(); }
});
