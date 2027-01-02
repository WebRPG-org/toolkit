/* WebRPG Game Shell v1 — classic script (supports sync, defer, and post-load async), no dependencies. */
(() => {
  "use strict";
  function init() {
  const shell = document.getElementById("webrpg-shell");
  if (!shell || shell.dataset.wrInitialized === "true") return;
  const summary = shell.querySelector(":scope > summary");
  const label = shell.querySelector(".wr-label");
  const logo = shell.querySelector(".wr-logo img");
  const controls = document.getElementById("webrpg-touch-controls");
  if (!summary || !label || !logo) return;
  shell.dataset.wrInitialized = "true";
  const fullscreenButton = shell.querySelector('[data-wr-action="fullscreen"]');
  const rotationButton = shell.querySelector('[data-wr-action="rotation"]');
  const padButton = shell.querySelector('[data-wr-action="gamepad"]');
  const notice = shell.querySelector(".wr-notice");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const coarsePointer = window.matchMedia("(pointer:coarse)");
  const margin = 16, size = 46;
  let phase = "intro", side = "left", pos = { x: margin, y: margin };
  let timer = 0, animation = null, animations = [], drag = null;
  let suppressClickUntil = 0, padEnabled = false, notifyTimer = 0;
  let requestedOrientation = null;

  // Optional analytics: never install a second tracker or bypass privacy settings.
  const toolkitVersion = "1.1.0";
  // One random ID per page load, kept in memory only. Engagement time restarts on
  // every load, so this is what its milestones can be added up by.
  const playId = (() => {
    try {
      return Array.from(crypto.getRandomValues(new Uint8Array(8)),
        (byte) => byte.toString(16).padStart(2, "0")).join("");
    } catch { return undefined; }
  })();
  const context = () => ({
    gameSlug: shell.dataset.game || undefined,
    instanceId: shell.dataset.instance || undefined,
    playId,
    toolkitVersion,
  });
  function track(name, data = {}) {
    try {
      const api = window.insightflare;
      if (typeof api?.track !== "function") return false;
      api.track(name, { ...context(), ...data });
      return true;
    } catch { return false; }
  }
  // Navigation intent only; actual destination arrival remains a page view.
  shell.addEventListener("click", (e) => {
    const link = e.target instanceof Element && e.target.closest("a[data-wr-nav]");
    if (!link || !shell.contains(link)) return;
    const destination = link.dataset.wrNav;
    if (destination === "catalog" || destination === "detail")
      track(destination === "catalog" ? "game_return_catalog" : "game_return_detail",
        { source: "toolkit" });
  });

  // Observe the engine without patching its methods. Title screen readiness is
  // distinct from active gameplay; unknown engines are not counted as ready.
  function engineState() {
    try {
      const engine = window.Utils?.RPGMAKER_NAME;
      const manager = window.SceneManager;
      const scene = manager?._scene;
      if (!["MV", "MZ"].includes(engine) || !scene) return null;
      const started = typeof scene.isStarted === "function" ? scene.isStarted() : manager._sceneStarted === true;
      const sceneName = scene.constructor?.name;
      if (!started || sceneName === "Scene_Boot" || sceneName === "Scene_Splash") return null;
      return { engine, playing: typeof window.Scene_Map === "function" && scene instanceof window.Scene_Map ||
        typeof window.Scene_Battle === "function" && scene instanceof window.Scene_Battle };
    } catch { return null; }
  }
  const thresholds = [60, 300, 900, 1800];
  let readyReported = false, activeMs = 0, lastTick = performance.now();
  let lastInput = -Infinity, milestoneIndex = 0, stopped = false;
  const startedAt = lastTick;
  function noteInput(e) {
    if (!e.isTrusted || document.hidden || shell.contains(e.target)) return;
    lastInput = performance.now();
  }
  document.addEventListener("pointerdown", noteInput, true);
  document.addEventListener("keydown", noteInput, true);
  let analyticsTimer = 0;
  function stopAnalytics() {
    stopped = true;
    clearInterval(analyticsTimer);
    document.removeEventListener("pointerdown", noteInput, true);
    document.removeEventListener("keydown", noteInput, true);
  }
  function observeGame() {
    if (stopped) return;
    const now = performance.now(), delta = Math.max(0, Math.min(1500, now - lastTick));
    lastTick = now;
    const state = engineState();
    if (!readyReported && state) readyReported = track("game_ready", { engine: state.engine });
    if (!readyReported && now - startedAt > 120000) { stopAnalytics(); return; }
    if (!readyReported || !state?.playing || document.hidden || !document.hasFocus() ||
        now - lastInput > 120000) return;
    activeMs += delta;
    while (milestoneIndex < thresholds.length && activeMs >= thresholds[milestoneIndex] * 1000) {
      const milestone = thresholds[milestoneIndex];
      if (!track("game_engaged", { engine: state.engine, activeSeconds: Math.floor(activeMs / 1000), milestone })) break;
      milestoneIndex++;
    }
    if (milestoneIndex === thresholds.length) stopAnalytics();
  }
  analyticsTimer = setInterval(observeGame, 1000);
  document.addEventListener("visibilitychange", () => { lastTick = performance.now(); });
  window.addEventListener("pagehide", (e) => { if (!e.persisted) stopAnalytics(); });
  window.addEventListener("pageshow", () => { lastTick = performance.now(); });

  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const isMobile = () => coarsePointer.matches && Math.min(screen.width, screen.height) <= 900;
  // RPG Maker's legacy viewport ("user-scalable=no" without width=device-width)
  // uses a 980px layout viewport that Safari shrinks to fit the device.
  // Correct only our overlay: never alter the game's viewport or Canvas.
  let uiScale = 1;
  const physicalViewportWidth = () =>
    Math.max(1, (window.visualViewport?.width || innerWidth) *
      (window.visualViewport?.scale || 1));
  const viewportSize = () => ({ width: innerWidth / uiScale, height: innerHeight / uiScale });
  function updateUiScale() {
    const next = isMobile() ? clamp(innerWidth / physicalViewportWidth(), 1, 3.5) : 1;
    if (Math.abs(next - uiScale) < .01) return;
    uiScale = next;
    shell.style.zoom = next === 1 ? "" : String(next);
    if (controls) controls.style.zoom = next === 1 ? "" : String(next);
  }
  const target = (edge = side, y = margin) => {
    const { width, height } = viewportSize();
    return {
      x: edge === "right" ? Math.max(margin, width - size - margin) : margin,
      y: clamp(y, margin, Math.max(margin, height - size - margin)),
    };
  };
  const rect = () => {
    const r = shell.getBoundingClientRect();
    return { left: r.left / uiScale, top: r.top / uiScale,
      width: r.width / uiScale, height: r.height / uiScale };
  };
  const setRect = (r) => {
    for (const key of ["left", "top", "width", "height"]) shell.style[key] = r[key] + "px";
  };
  const resetRect = () => {
    for (const key of ["left", "top", "width", "height"]) shell.style[key] = "";
    label.style.maxWidth = ""; label.style.opacity = "";
    summary.style.gap = ""; summary.style.padding = "";
  };
  const updateMenuDirection = () => {
    shell.dataset.menuDirection = (phase === "intro" ||
      (phase === "paused" && shell.dataset.wrWasIntro === "yes"))
      ? "down" : side === "right" ? "left" : "right";
  };
  const setPhase = (next) => {
    phase = next; shell.dataset.phase = next; updateMenuDirection();
  };
  const put = (x, y) => {
    const { width, height } = viewportSize();
    pos = { x: clamp(x, margin, Math.max(margin, width - size - margin)),
      y: clamp(y, margin, Math.max(margin, height - size - margin)) };
    shell.style.setProperty("--wr-x", pos.x + "px");
    shell.style.setProperty("--wr-y", pos.y + "px");
    updateMenuDirection();
  };
  function stopAnimations(freeze = false) {
    const r = freeze ? rect() : null;
    const ls = freeze ? getComputedStyle(label) : null;
    const ss = freeze ? getComputedStyle(summary) : null;
    const snapshot = freeze ? {
      maxWidth: ls.maxWidth, opacity: ls.opacity, gap: ss.gap, padding: ss.padding,
    } : null;
    clearTimeout(timer); timer = 0;
    for (const a of animations) a.cancel();
    animations = []; animation = null;
    if (r) {
      setRect(r);
      label.style.maxWidth = snapshot.maxWidth;
      label.style.opacity = snapshot.opacity;
      summary.style.gap = snapshot.gap;
      summary.style.padding = snapshot.padding;
    }
  }
  function dock(edge = side, y = margin, keepOpen = false) {
    stopAnimations();
    if (!keepOpen) shell.open = false;
    side = edge;
    const point = target(edge, y);
    put(point.x, point.y);
    resetRect();
    shell.dataset.wrWasIntro = "no";
    setPhase("docked");
  }
  function animateDock(duration = 680) {
    if (shell.open) return;
    // Keep layout stable; pseudo-element glass, logo opacity and geometry
    // all reach their docked values within the SAME animation duration.
    stopAnimations(true);
    const from = rect();
    const targetRect = { ...target(side, pos.y), width: size, height: size };
    const l = getComputedStyle(label);
    const sm = getComputedStyle(summary);
    const lg = getComputedStyle(logo.parentElement);
    shell.dataset.wrWasIntro = from.width > size + 30 ? "yes" : "no";
    setPhase("moving"); setRect(from);
    const motion = { duration, easing: "cubic-bezier(.25,.7,.2,1)", fill: "forwards" };
    const root = shell.animate([
      { left: from.left + "px", top: from.top + "px", width: from.width + "px", height: from.height + "px" },
      { left: targetRect.x + "px", top: targetRect.y + "px", width: size + "px", height: size + "px" },
    ], motion);
    const text = label.animate([
      { maxWidth: l.maxWidth, opacity: l.opacity, offset: 0 },
      { maxWidth: l.maxWidth, opacity: l.opacity, offset: .12 },
      { maxWidth: "0px", opacity: 0, offset: .75 },
      { maxWidth: "0px", opacity: 0, offset: 1 },
    ], { duration, easing: "ease-in-out", fill: "forwards" });
    // 3px left padding balances a 40px logo in a 46px circle *before*
    // switching to justify-content:center; avoids the final 1px jump.
    const contents = summary.animate([
      { gap: sm.gap, padding: sm.padding },
      { gap: "0px", padding: "2px 2px 2px 3px" },
    ], motion);
    const mark = logo.parentElement.animate([
      { width: lg.width, height: lg.height, minWidth: lg.minWidth, flexBasis: lg.flexBasis },
      { width: "40px", height: "40px", minWidth: "40px", flexBasis: "40px" },
    ], motion);
    const alpha = logo.animate([{ opacity: getComputedStyle(logo).opacity }, { opacity: .73 }], motion);
    animations = [root, text, contents, mark, alpha]; animation = root;
    try {
      const before = getComputedStyle(shell, "::before");
      const glass = shell.animate([
        { backgroundColor: before.backgroundColor, borderColor: before.borderColor, boxShadow: before.boxShadow },
        { backgroundColor: "rgba(100,100,100,.11)", borderColor: "rgba(255,255,255,.06)", boxShadow: "0 0 0 rgba(0,0,0,0)" },
      ], { ...motion, pseudoElement: "::before" });
      animations.push(glass);
    } catch { /* CSS transition is the fallback. */ }
    root.onfinish = () => {
      if (animation !== root) return;
      animation = null;
      const p = target(side, pos.y);
      put(p.x, p.y);
      // Set the final state before cancelling the fill animations.
      shell.dataset.phase = "docked";
      label.style.maxWidth = "0px"; label.style.opacity = "0";
      summary.style.gap = "0px"; summary.style.padding = "2px 2px 2px 3px";
      for (const a of animations) a.cancel();
      animations = [];
      resetRect(); setPhase("docked"); shell.dataset.wrWasIntro = "no";
    };
  }
  function readSession(key) {
    try { return sessionStorage.getItem(key); } catch { return null; }
  }
  function writeSession(key, value) {
    try { sessionStorage.setItem(key, value); } catch {}
  }
  function playIntro() {
    stopAnimations();
    shell.open = false; side = "left"; resetRect();
    shell.dataset.wrWasIntro = "yes"; setPhase("intro");
    if (reducedMotion.matches || readSession("webrpg-shell-intro") === "done") {
      dock("left"); return;
    }
    timer = setTimeout(() => {
      if (shell.open || phase !== "intro") return;
      writeSession("webrpg-shell-intro", "done");
      animateDock();
    }, 640);
  }
  function pauseForMenu() {
    if (phase !== "moving") return;
    const wasIntro = shell.dataset.wrWasIntro;
    stopAnimations(true);
    shell.dataset.wrWasIntro = wasIntro;
    setPhase("paused");
  }
  shell.addEventListener("toggle", () => {
    if (shell.open) {
      track("game_menu_open", { source: "toolkit" });
      clearTimeout(timer);
      if (phase === "moving") pauseForMenu();
    } else if (phase === "paused") {
      animateDock(reducedMotion.matches ? 1 : 420);
    }
    updateMenuDirection();
  });
  // Isolate overlay input by gesture origin:
  // - Gestures starting inside #webrpg-shell or #webrpg-touch-controls stay
  //   isolated even if they drag, release, or cancel over the game.
  // - Gestures starting outside the overlay forward move and terminal/cancel
  //   events through overlay roots so game listeners (e.g. RPG Maker
  //   TouchInput._mousePressed) never get stuck.
  const isOverlayTarget = (target) =>
    target instanceof Node && (shell.contains(target) || Boolean(controls && controls.contains(target)));
  const pointerOrigins = new Map();
  const touchOrigins = new Map();
  const mouseOrigins = new Map();
  const suppressOverlayClicks = new Set();
  let suppressClickTimer = 0;

  function mouseButtonMask(button) {
    if (button === 0) return 1;
    if (button === 1) return 4;
    if (button === 2) return 2;
    return button > 2 && button < 31 ? (1 << button) : 0;
  }
  function pruneMouseOrigins(e, allowZero = true) {
    if (!e.isTrusted || typeof e.buttons !== "number") return;
    if (!allowZero && e.buttons === 0) return;
    for (const button of [...mouseOrigins.keys()]) {
      const mask = mouseButtonMask(button);
      if (mask && (e.buttons & mask) === 0) mouseOrigins.delete(button);
    }
  }
  function hasMouseOrigin(targetOrigin) {
    for (const origin of mouseOrigins.values()) {
      if (origin === targetOrigin) return true;
    }
    return false;
  }
  function resetGestureOrigins() {
    pointerOrigins.clear();
    touchOrigins.clear();
    mouseOrigins.clear();
    suppressOverlayClicks.clear();
    clearTimeout(suppressClickTimer);
  }
  function touchIds(e) {
    const list = e.changedTouches;
    return list && list.length ? Array.from(list, (t) => t.identifier) : [null];
  }
  function recordTouchOrigin(e, origin) {
    for (const id of touchIds(e)) touchOrigins.set(id, origin);
  }
  function inspectTouchOrigin(e, clear = false) {
    let hasOutside = false, hasOverlay = false;
    for (const id of touchIds(e)) {
      const origin = touchOrigins.get(id);
      if (origin === "outside") hasOutside = true;
      else if (origin === "overlay") hasOverlay = true;
      if (clear) touchOrigins.delete(id);
    }
    return { hasOutside, hasOverlay };
  }
  function shouldIsolatePointer(e, terminal = false) {
    const origin = pointerOrigins.get(e.pointerId);
    if (terminal) pointerOrigins.delete(e.pointerId);
    return origin !== "outside";
  }
  function shouldIsolateMouse(e, terminal = false) {
    if (!terminal) pruneMouseOrigins(e, true);
    if (terminal) {
      const origin = mouseOrigins.get(e.button);
      mouseOrigins.delete(e.button);
      return origin !== "outside";
    }
    return !hasMouseOrigin("outside");
  }
  function shouldIsolateTouch(e, terminal = false) {
    return !inspectTouchOrigin(e, terminal).hasOutside;
  }

  document.addEventListener("pointerdown", (e) => {
    suppressOverlayClicks.delete(e.button);
    if (!suppressOverlayClicks.size) clearTimeout(suppressClickTimer);
    pointerOrigins.set(e.pointerId, isOverlayTarget(e.target) ? "overlay" : "outside");
  }, true);
  for (const type of ["pointermove", "pointerup", "pointercancel"]) {
    const terminal = type !== "pointermove";
    document.addEventListener(type, (e) => {
      if (isOverlayTarget(e.target)) return;
      const origin = pointerOrigins.get(e.pointerId);
      if (terminal) pointerOrigins.delete(e.pointerId);
      if (origin === "overlay") e.stopPropagation();
    }, true);
  }
  document.addEventListener("mousedown", (e) => {
    suppressOverlayClicks.delete(e.button);
    if (!suppressOverlayClicks.size) clearTimeout(suppressClickTimer);
    pruneMouseOrigins(e, false);
    mouseOrigins.set(e.button, isOverlayTarget(e.target) ? "overlay" : "outside");
  }, true);
  for (const type of ["mousemove", "mouseup"]) {
    const terminal = type === "mouseup";
    document.addEventListener(type, (e) => {
      if (!terminal) pruneMouseOrigins(e, true);
      if (isOverlayTarget(e.target)) return;
      if (terminal) {
        const origin = mouseOrigins.get(e.button);
        mouseOrigins.delete(e.button);
        if (origin === "overlay") {
          suppressOverlayClicks.add(e.button);
          clearTimeout(suppressClickTimer);
          suppressClickTimer = setTimeout(() => { suppressOverlayClicks.clear(); }, 0);
          e.stopPropagation();
        }
      } else if (hasMouseOrigin("overlay") && !hasMouseOrigin("outside")) {
        e.stopPropagation();
      }
    }, true);
  }
  for (const type of ["click", "auxclick"]) {
    document.addEventListener(type, (e) => {
      if (!suppressOverlayClicks.delete(e.button)) return;
      if (!suppressOverlayClicks.size) clearTimeout(suppressClickTimer);
      if (!isOverlayTarget(e.target)) e.stopPropagation();
    }, true);
  }
  document.addEventListener("keydown", () => {
    suppressOverlayClicks.clear();
    clearTimeout(suppressClickTimer);
  }, true);
  document.addEventListener("touchstart", (e) => {
    suppressOverlayClicks.clear();
    clearTimeout(suppressClickTimer);
    recordTouchOrigin(e, isOverlayTarget(e.target) ? "overlay" : "outside");
  }, true);
  for (const type of ["touchmove", "touchend", "touchcancel"]) {
    const terminal = type !== "touchmove";
    document.addEventListener(type, (e) => {
      if (isOverlayTarget(e.target)) return;
      const { hasOutside, hasOverlay } = inspectTouchOrigin(e, terminal);
      if (hasOverlay && !hasOutside) e.stopPropagation();
    }, true);
  }
  window.addEventListener("blur", resetGestureOrigins);

  shell.addEventListener("pointerdown", (e) => { e.stopPropagation(); });
  shell.addEventListener("pointermove", (e) => { if (shouldIsolatePointer(e)) e.stopPropagation(); });
  shell.addEventListener("pointerup", (e) => { if (shouldIsolatePointer(e, true)) e.stopPropagation(); });
  shell.addEventListener("pointercancel", (e) => { if (shouldIsolatePointer(e, true)) e.stopPropagation(); });
  shell.addEventListener("touchstart", (e) => { e.stopPropagation(); });
  shell.addEventListener("touchmove", (e) => { if (shouldIsolateTouch(e)) e.stopPropagation(); });
  shell.addEventListener("touchend", (e) => { if (shouldIsolateTouch(e, true)) e.stopPropagation(); });
  shell.addEventListener("touchcancel", (e) => { if (shouldIsolateTouch(e, true)) e.stopPropagation(); });
  shell.addEventListener("mousedown", (e) => { e.stopPropagation(); });
  shell.addEventListener("mousemove", (e) => { if (shouldIsolateMouse(e)) e.stopPropagation(); });
  shell.addEventListener("mouseup", (e) => { if (shouldIsolateMouse(e, true)) e.stopPropagation(); });
  shell.addEventListener("click", (e) => { if (mouseOrigins.get(e.button) !== "outside") e.stopPropagation(); });
  shell.addEventListener("auxclick", (e) => { if (mouseOrigins.get(e.button) !== "outside") e.stopPropagation(); });
  document.addEventListener("pointerdown", (e) => {
    if (shell.open && !shell.contains(e.target)) shell.open = false;
  }, true);
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && shell.open) {
      e.preventDefault();
      e.stopImmediatePropagation();
      shell.open = false;
      summary.focus();
    }
  }, true);
  summary.addEventListener("click", (e) => {
    if (performance.now() < suppressClickUntil) {
      e.preventDefault(); e.stopImmediatePropagation(); suppressClickUntil = 0;
    }
  }, true);
  summary.addEventListener("pointerdown", (e) => {
    if (phase !== "docked" || shell.open || e.button !== 0) return;
    drag = { id: e.pointerId, startX: e.clientX, startY: e.clientY,
      x: pos.x, y: pos.y, moved: false };
    try { summary.setPointerCapture(e.pointerId); } catch {}
  });
  summary.addEventListener("pointermove", (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const dx = (e.clientX - drag.startX) / uiScale;
    const dy = (e.clientY - drag.startY) / uiScale;
    if (!drag.moved && Math.hypot(dx, dy) > 7) {
      drag.moved = true; setPhase("dragging");
    }
    if (drag.moved) { e.preventDefault(); put(drag.x + dx, drag.y + dy); }
  });
  function releaseDrag(e) {
    if (!drag || drag.id !== e.pointerId) return;
    const moved = drag.moved; drag = null;
    if (!moved) return;
    suppressClickUntil = performance.now() + 400;
    side = pos.x + size / 2 >= viewportSize().width / 2 ? "right" : "left";
    const to = target(side, pos.y), from = rect();
    setPhase("snapping"); setRect(from);
    const snap = shell.animate([
      { left: from.left + "px", top: from.top + "px" },
      { left: to.x + "px", top: to.y + "px" },
    ], { duration: reducedMotion.matches ? 1 : 260,
      easing: "cubic-bezier(.2,.8,.25,1)", fill: "forwards" });
    animation = snap; animations.push(snap);
    snap.onfinish = () => {
      if (animation !== snap) return;
      animation = null; put(to.x, to.y);
      shell.dataset.phase = "docked";
      for (const a of animations) a.cancel();
      animations = []; resetRect(); setPhase("docked");
    };
  }
  summary.addEventListener("pointerup", releaseDrag);
  summary.addEventListener("pointercancel", releaseDrag);
  if (logo.complete && !logo.naturalWidth) shell.dataset.logoError = "true";
  logo.addEventListener("error", () => { shell.dataset.logoError = "true"; });

  // Basic tool: fullscreen the DOCUMENT, not the canvas alone, so the shell
  // and virtual controls remain inside the browser's fullscreen element.
  function fullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
  }
  function fullscreenSupported() {
    const enabled = document.fullscreenEnabled ?? document.webkitFullscreenEnabled;
    if (!enabled) return false;
    const root = document.documentElement;
    const canEnter = typeof root?.requestFullscreen === "function" ||
      typeof root?.webkitRequestFullscreen === "function";
    const canExit = typeof document.exitFullscreen === "function" ||
      typeof document.webkitExitFullscreen === "function";
    return canEnter && canExit;
  }
  const fullscreenTimeoutMs = 1000;
  function runFullscreen(invoke, wasActive) {
    let syncEvent = null;
    const onSyncChange = () => { syncEvent = "change"; };
    const onSyncError = () => { syncEvent = "error"; };
    document.addEventListener("fullscreenchange", onSyncChange);
    document.addEventListener("webkitfullscreenchange", onSyncChange);
    document.addEventListener("fullscreenerror", onSyncError);
    document.addEventListener("webkitfullscreenerror", onSyncError);
    let result;
    try {
      result = invoke();
    } catch (err) {
      document.removeEventListener("fullscreenchange", onSyncChange);
      document.removeEventListener("webkitfullscreenchange", onSyncChange);
      document.removeEventListener("fullscreenerror", onSyncError);
      document.removeEventListener("webkitfullscreenerror", onSyncError);
      return Promise.reject(err);
    }
    document.removeEventListener("fullscreenchange", onSyncChange);
    document.removeEventListener("webkitfullscreenchange", onSyncChange);
    document.removeEventListener("fullscreenerror", onSyncError);
    document.removeEventListener("webkitfullscreenerror", onSyncError);

    if (result && typeof result.then === "function") return result;
    if (syncEvent === "error") return Promise.reject(new Error("Fullscreen request failed"));
    if (syncEvent === "change" || fullScreenActive() !== wasActive) return Promise.resolve();

    return new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        clearTimeout(timerId);
        document.removeEventListener("fullscreenchange", onChange);
        document.removeEventListener("webkitfullscreenchange", onChange);
        document.removeEventListener("fullscreenerror", onError);
        document.removeEventListener("webkitfullscreenerror", onError);
      };
      const settle = (ok, err) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (ok) resolve();
        else reject(err);
      };
      const onChange = () => settle(true);
      const onError = () => settle(false, new Error("Fullscreen request failed"));
      document.addEventListener("fullscreenchange", onChange);
      document.addEventListener("webkitfullscreenchange", onChange);
      document.addEventListener("fullscreenerror", onError);
      document.addEventListener("webkitfullscreenerror", onError);
      const timerId = setTimeout(() => {
        if (fullScreenActive() !== wasActive) settle(true);
        else settle(false, new Error("Fullscreen request timed out"));
      }, fullscreenTimeoutMs);
    });
  }
  function enterFullscreen() {
    const root = document.documentElement;
    const wasActive = fullScreenActive();
    if (typeof root?.requestFullscreen === "function")
      return runFullscreen(() => root.requestFullscreen(), wasActive);
    if (typeof root?.webkitRequestFullscreen === "function")
      return runFullscreen(() => root.webkitRequestFullscreen(), wasActive);
    return Promise.reject(new Error("Fullscreen unsupported"));
  }
  function exitFullscreen() {
    const wasActive = fullScreenActive();
    if (typeof document.exitFullscreen === "function")
      return runFullscreen(() => document.exitFullscreen(), wasActive);
    if (typeof document.webkitExitFullscreen === "function")
      return runFullscreen(() => document.webkitExitFullscreen(), wasActive);
    return Promise.reject(new Error("Fullscreen unsupported"));
  }
  function fullScreenActive() { return Boolean(fullscreenElement()); }
  function updateFullscreen() {
    if (!fullscreenButton) return;
    const active = fullScreenActive();
    const caption = active ? "Exit fullscreen" : "Enter fullscreen";
    fullscreenButton.setAttribute("aria-pressed", String(active));
    fullscreenButton.setAttribute("aria-label", caption);
    fullscreenButton.title = caption;
    const text = fullscreenButton.querySelector(".wr-sr-only");
    if (text) text.textContent = caption;
  }
  if (fullscreenButton) {
    let fullscreenPending = false;
    fullscreenButton.hidden = !fullscreenSupported();
    fullscreenButton.addEventListener("click", async () => {
      shell.open = false;
      if (fullscreenPending) return;
      fullscreenPending = true;
      const wasActive = fullScreenActive();
      try {
        if (wasActive) await exitFullscreen();
        else await enterFullscreen();
      } catch {
        notify("Fullscreen unavailable in this browser");
      } finally {
        fullscreenPending = false;
      }
      const active = fullScreenActive();
      track("game_fullscreen", { enabled: active, success: active !== wasActive });
      updateFullscreen();
    });
    document.addEventListener("fullscreenchange", updateFullscreen);
    document.addEventListener("webkitfullscreenchange", updateFullscreen);
    updateFullscreen();
  }

  function notify(text) {
    if (!notice) return;
    clearTimeout(notifyTimer);
    notice.textContent = text;
    notice.hidden = false;
    notifyTimer = setTimeout(() => { notice.hidden = true; }, 3000);
  }

  // Input: standard RPG Maker MV/MZ mappings. Untrusted key events work for
  // the base keyboard listeners; engine plugins may require adapters.
  const padKeys = {
    up: ["ArrowUp","ArrowUp",38], down: ["ArrowDown","ArrowDown",40],
    left: ["ArrowLeft","ArrowLeft",37], right: ["ArrowRight","ArrowRight",39],
    ok: ["Enter","Enter",13], cancel: ["Escape","Escape",27],
    shift: ["Shift","ShiftLeft",16], pageup: ["q","KeyQ",81],
    pagedown: ["w","KeyW",87],
  };
  const keys = new Map();
  const pressed = new Map(), pointers = new Map();
  if (controls) for (const button of controls.querySelectorAll("[data-wr-key]"))
    keys.set(button.dataset.wrKey, button);
  function emitKey(name, down) {
    const val = padKeys[name];
    if (!val) return;
    const e = new KeyboardEvent(down ? "keydown" : "keyup", {
      key: val[0], code: val[1], bubbles: true, cancelable: true, composed: true,
      shiftKey: pressed.has("shift"),
    });
    Object.defineProperty(e, "keyCode", { configurable: true, get: () => val[2] });
    Object.defineProperty(e, "which", { configurable: true, get: () => val[2] });
    document.dispatchEvent(e);
  }
  function hold(name) {
    const n = pressed.get(name) || 0;
    pressed.set(name, n + 1);
    if (!n) { keys.get(name)?.setAttribute("aria-pressed","true"); emitKey(name,true); }
  }
  function release(name) {
    const n = pressed.get(name) || 0;
    if (!n) return;
    if (n === 1) {
      pressed.delete(name); keys.get(name)?.setAttribute("aria-pressed","false");
      emitKey(name,false);
    } else pressed.set(name,n-1);
  }
  function releaseAll() {
    for (const name of [...pressed.keys()]) {
      pressed.delete(name); keys.get(name)?.setAttribute("aria-pressed","false");
      emitKey(name,false);
    }
    for (const id of pointers.keys()) {
      try { if (controls.hasPointerCapture(id)) controls.releasePointerCapture(id); } catch {}
    }
    pointers.clear();
  }
  function setPad(on) {
    padEnabled = Boolean(controls && on && isMobile());
    if (!padEnabled) releaseAll();
    if (controls) controls.hidden = !padEnabled;
    if (padButton) {
      padButton.setAttribute("aria-pressed",String(padEnabled));
      const label = padEnabled ? "Hide virtual controls" : "Show virtual controls";
      padButton.setAttribute("aria-label",label); padButton.title = label;
      const text=padButton.querySelector(".wr-sr-only");
      if (text) text.textContent=label;
    }
  }
  if (controls) {
    controls.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      if (!padEnabled || (e.pointerType === "mouse" && e.button !== 0)) return;
      const key = e.target.closest("[data-wr-key]");
      if (!key) return;
      e.preventDefault();
      pointers.set(e.pointerId,key.dataset.wrKey);
      hold(key.dataset.wrKey);
      try { controls.setPointerCapture(e.pointerId); } catch {}
    });
    controls.addEventListener("pointermove", (e) => {
      if (shouldIsolatePointer(e)) e.stopPropagation();
      if (!pointers.has(e.pointerId)) return;
      e.preventDefault();
      const prev = pointers.get(e.pointerId);
      const nextButton = document.elementFromPoint(e.clientX,e.clientY)?.closest("[data-wr-key]");
      const next = nextButton && controls.contains(nextButton) ? nextButton.dataset.wrKey : null;
      if (prev === next) return;
      if (prev) release(prev);
      if (next) hold(next);
      pointers.set(e.pointerId,next);
    });
    function finishPointer(e) {
      if (shouldIsolatePointer(e, true)) e.stopPropagation();
      if (!pointers.has(e.pointerId)) return;
      e.preventDefault();
      const key = pointers.get(e.pointerId);
      pointers.delete(e.pointerId);
      if (key) release(key);
      try { if (controls.hasPointerCapture(e.pointerId)) controls.releasePointerCapture(e.pointerId); } catch {}
    }
    controls.addEventListener("pointerup",finishPointer);
    controls.addEventListener("pointercancel",finishPointer);
    for (const type of ["touchstart", "touchmove", "touchend", "touchcancel"]) {
      const terminal = type === "touchend" || type === "touchcancel";
      controls.addEventListener(type, (e) => {
        if (!padEnabled) return;
        if (!shouldIsolateTouch(e, terminal)) return;
        e.preventDefault();
        e.stopPropagation();
      }, { passive: false });
    }
    controls.addEventListener("mousedown", (e) => { e.stopPropagation(); });
    controls.addEventListener("mousemove", (e) => { if (shouldIsolateMouse(e)) e.stopPropagation(); });
    controls.addEventListener("mouseup", (e) => { if (shouldIsolateMouse(e, true)) e.stopPropagation(); });
    controls.addEventListener("click", (e) => { if (mouseOrigins.get(e.button) !== "outside") e.stopPropagation(); });
    controls.addEventListener("auxclick", (e) => { if (mouseOrigins.get(e.button) !== "outside") e.stopPropagation(); });
    controls.addEventListener("lostpointercapture", (e) => {
      if (!pointers.has(e.pointerId)) return;
      const name = pointers.get(e.pointerId); pointers.delete(e.pointerId);
      if (name) release(name);
    });
    controls.addEventListener("contextmenu", e => e.preventDefault());
    padButton?.addEventListener("click", () => {
      setPad(!padEnabled); shell.open = false;
      track("game_virtual_controls", { enabled: padEnabled });
    });
    window.addEventListener("blur",releaseAll);
    window.addEventListener("pagehide",releaseAll);
    document.addEventListener("visibilitychange",() => { if (document.hidden) releaseAll(); });
    document.addEventListener("fullscreenchange",releaseAll);
    document.addEventListener("webkitfullscreenchange",releaseAll);
  }
  function updateMobile() {
    const mobile = isMobile();
    updateUiScale();
    if (controls) controls.dataset.wrCompact =
      String(mobile && physicalViewportWidth() < 390);
    shell.dataset.mobileMode = String(mobile);
    if (padButton) padButton.hidden = !mobile;
    if (rotationButton) rotationButton.hidden = !mobile;
    if (!mobile && padEnabled) setPad(false);
  }
  function updateRotation() {
    if (!rotationButton) return;
    const landscape = (screen.orientation?.type || "").startsWith("landscape");
    const text = landscape ? "Request portrait" : "Request landscape";
    rotationButton.setAttribute("aria-pressed",String(landscape));
    rotationButton.setAttribute("aria-label",text);
    rotationButton.title = text;
    const sr=rotationButton.querySelector(".wr-sr-only");
    if (sr) sr.textContent=text;
  }
  rotationButton?.addEventListener("click", async () => {
    shell.open=false;
    if (!isMobile()) return;
    if (typeof screen.orientation?.lock !== "function") {
      track("game_rotation", { success: false, reason: "unsupported" });
      notify("Rotate your device manually"); return;
    }
    const landscape = (screen.orientation?.type || "").startsWith("landscape");
    requestedOrientation = landscape ? "portrait" : "landscape";
    try {
      if (!fullscreenElement() && fullscreenSupported())
        await enterFullscreen();
      await screen.orientation.lock(requestedOrientation);
      track("game_rotation", { success: true, orientation: requestedOrientation });
    } catch {
      track("game_rotation", { success: false, orientation: requestedOrientation, reason: "lock_failed" });
      notify("Screen orientation lock unavailable");
    }
    updateRotation();
  });
  screen.orientation?.addEventListener?.("change",updateRotation);
  function unlockOrientationOnFullscreenExit() {
    if (!fullscreenElement() && screen.orientation?.unlock) {
      try { screen.orientation.unlock(); } catch {}
    }
  }
  document.addEventListener("fullscreenchange", unlockOrientationOnFullscreenExit);
  document.addEventListener("webkitfullscreenchange", unlockOrientationOnFullscreenExit);
  function syncViewport() {
    updateMobile();
    if (phase === "docked") {
      const p = target(side,pos.y);
      put(p.x,p.y);
    }
  }
  window.addEventListener("resize", syncViewport);
  window.visualViewport?.addEventListener?.("resize", syncViewport);
  updateMobile(); updateRotation();
  try { playIntro(); } catch (err) {
    // Never block the original game if a browser API behaves unexpectedly.
    console.warn("[WebRPG] Game Shell init failed:",err);
    dock("left");
  }
  }
  if (!document.getElementById("webrpg-shell") && document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
