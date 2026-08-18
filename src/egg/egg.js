(function () {
  "use strict";

  if (window.Egg) return;

  const script = document.currentScript;
  const scriptUrl = new URL(script && script.src ? script.src : location.href);
  const releaseVersion = "__EGG_VERSION__";
  const gameBundleName = "__EGG_GAME_BUNDLE__";
  const cacheVersion = scriptUrl.searchParams.get("v") || releaseVersion;
  const userConfig = window.EGG_CONFIG || {};
  const baseUrl = new URL(userConfig.baseUrl || ".", scriptUrl).href;
  const sequenceTimeout = Number(userConfig.sequenceTimeout) || 8000;
  const desktopCode = [
    "ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown",
    "ArrowLeft", "ArrowRight", "ArrowLeft", "ArrowRight", "KeyB", "KeyA"
  ];
  const mobileCode = ["up", "up", "down", "down", "left", "right", "left", "right"];
  const touchEventsSupported = Boolean("ontouchstart" in window || navigator.maxTouchPoints > 0);
  const iconStart = "<svg viewBox='0 0 24 24' aria-hidden='true' focusable='false' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'>";
  const iconEnd = "</svg>";
  const mobileControlIcons = {
    E: { label: "Меню", svg: iconStart + "<path d='M5 7h14M5 12h14M5 17h14'/>" + iconEnd },
    M: { label: "Карта", svg: iconStart + "<path d='M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3V6zM9 3v15M15 6v15'/>" + iconEnd },
    F: { label: "Огонь", svg: iconStart + "<circle cx='12' cy='12' r='5'/><path d='M12 2v4M12 18v4M2 12h4M18 12h4'/>" + iconEnd },
    U: { label: "Действие", svg: iconStart + "<path d='M5 21V3h14v18M9 12h6M12 9l3 3-3 3'/>" + iconEnd },
    W: { label: "Быстрое оружие", svg: iconStart + "<path d='M7 7h12l-3-3M19 7l-3 3M17 17H5l3 3M5 17l3-3'/>" + iconEnd },
    N: { label: "Выбор оружия", svg: iconStart + "<path d='M3 8h11l5 3-4 3h-4l-1 6H6l1-6H3V8zM14 8v6'/>" + iconEnd },
    B: { label: "Стереть", svg: iconStart + "<path d='M20 5H9l-6 7 6 7h11V5zM12 9l4 6M16 9l-4 6'/>" + iconEnd }
  };
  const weaponNames = ["Кулаки", "Пистолет", "Дробовик", "Пулемёт", "Ракетница", "Плазма", "BFG 9000", "Бензопила", "Супердробовик"];
  let keyIndex = 0;
  let swipeIndex = 0;
  let lastKeyAt = 0;
  let lastSwipeAt = 0;
  let swipeStart = null;
  let touchStart = null;
  let host = null;
  let shadow = null;
  let dos = null;
  let closing = null;
  let saveTimer = null;
  let saveInFlight = null;
  let saveQueued = false;
  let pageSaveRequested = false;
  let runtimePromise = null;
  let playerToken = 0;
  let gameReady = false;
  let opened = false;
  let gateOpened = false;
  let previousOverflow = "";
  let landscapeRequested = false;
  let controlsObserver = null;
  let gateCleanup = null;

  function emit(name, detail) {
    document.dispatchEvent(new CustomEvent("egg:" + name, { detail: detail || {} }));
  }

  function isEditable(target) {
    if (!target || !target.closest) return false;
    return Boolean(target.closest("input, textarea, select, [contenteditable='true'], [role='textbox']"));
  }

  function advance(current, value, sequence) {
    if (value === sequence[current]) return current + 1;
    return value === sequence[0] ? 1 : 0;
  }

  function onKeyDown(event) {
    if (opened || gateOpened || event.repeat || isEditable(event.target)) return;
    let now = Date.now();
    if (now - lastKeyAt > sequenceTimeout) keyIndex = 0;
    lastKeyAt = now;
    keyIndex = advance(keyIndex, event.code, desktopCode);
    if (keyIndex === desktopCode.length) {
      keyIndex = 0;
      open();
    }
  }

  function onPointerDown(event) {
    if (opened || gateOpened || event.pointerType === "mouse" ||
        (touchEventsSupported && event.pointerType === "touch") || isEditable(event.target)) return;
    swipeStart = { id: event.pointerId, x: event.clientX, y: event.clientY, at: Date.now() };
  }

  function onPointerUp(event) {
    if (!swipeStart || swipeStart.id !== event.pointerId) return;
    let start = swipeStart;
    swipeStart = null;
    if (opened || gateOpened) return;
    finishSwipe(start, event.clientX, event.clientY);
  }

  function onPointerCancel() {
    swipeStart = null;
  }

  function onTouchStart(event) {
    touchStart = null;
    if (opened || gateOpened || event.touches.length !== 1 || isEditable(event.target)) return;
    let touch = event.changedTouches[0];
    if (!touch) return;
    touchStart = { id: touch.identifier, x: touch.clientX, y: touch.clientY, at: Date.now() };
  }

  function onTouchEnd(event) {
    if (!touchStart) return;
    let touch = null;
    for (let i = 0; i < event.changedTouches.length; i++) {
      if (event.changedTouches[i].identifier === touchStart.id) {
        touch = event.changedTouches[i];
        break;
      }
    }
    if (!touch) return;
    let start = touchStart;
    touchStart = null;
    if (opened || gateOpened) return;
    finishSwipe(start, touch.clientX, touch.clientY);
  }

  function onTouchCancel() {
    touchStart = null;
  }

  function finishSwipe(start, endX, endY) {
    if (!start || opened || gateOpened || Date.now() - start.at > 1800) return;
    let dx = endX - start.x;
    let dy = endY - start.y;
    let ax = Math.abs(dx);
    let ay = Math.abs(dy);
    let minDistance = Math.max(32, Math.min(48, Math.min(window.innerWidth, window.innerHeight) * 0.08));
    if (Math.max(ax, ay) < minDistance || Math.max(ax, ay) < Math.min(ax, ay) * 1.12) return;
    let direction = ax > ay ? (dx > 0 ? "right" : "left") : (dy > 0 ? "down" : "up");
    let now = Date.now();
    if (now - lastSwipeAt > sequenceTimeout) swipeIndex = 0;
    lastSwipeAt = now;
    swipeIndex = advance(swipeIndex, direction, mobileCode);
    if (swipeIndex === mobileCode.length) {
      swipeIndex = 0;
      if (host && dos) open();
      else showLetterGate();
    }
  }

  function dispatchDigitKey(slot) {
    let keyCode = 48 + slot;
    let init = {
      key: String(slot),
      code: "Digit" + slot,
      location: 0,
      bubbles: true,
      cancelable: true,
      keyCode: keyCode,
      which: keyCode
    };

    function send(type) {
      let event = new KeyboardEvent(type, init);
      try {
        Object.defineProperty(event, "keyCode", { get: function () { return keyCode; } });
        Object.defineProperty(event, "which", { get: function () { return keyCode; } });
      } catch (error) {}
      window.dispatchEvent(event);
    }

    send("keydown");
    setTimeout(function () { send("keyup"); }, 55);
  }

  function setPlayerPaused(player, paused) {
    if (!player || typeof player.setPaused !== "function") return;
    try {
      player.setPaused(paused);
    } catch (error) {}
  }

  function openWeaponPicker() {
    if (!opened || !shadow) return;
    let picker = shadow.querySelector(".dee-weapon-picker");
    if (!picker || picker.classList.contains("is-open")) return;
    picker.classList.add("is-open");
    picker.setAttribute("aria-hidden", "false");
    setPlayerPaused(dos, true);
  }

  function closeWeaponPicker(resumeGame) {
    if (!shadow) return;
    let picker = shadow.querySelector(".dee-weapon-picker");
    if (picker) {
      picker.classList.remove("is-open");
      picker.setAttribute("aria-hidden", "true");
    }
    if (resumeGame !== false && opened) setPlayerPaused(dos, false);
  }

  function chooseWeapon(slot) {
    closeWeaponPicker(true);
    setTimeout(function () { dispatchDigitKey(slot); }, 45);
  }

  function decorateMobileControls() {
    if (!shadow) return;
    let labels = shadow.querySelectorAll(".emulator-button-text");
    let nextZone = null;
    for (let i = 0; i < labels.length; i++) {
      let label = labels[i];
      let code = label.textContent.trim().toUpperCase();
      let icon = mobileControlIcons[code];
      if (!icon) continue;
      let zone = label.closest(".emulator-button-touch-zone") || label.parentElement;
      if (!zone) continue;
      if (code === "N") nextZone = zone;
      zone.setAttribute("aria-label", icon.label);
      if (!label.classList.contains("dee-control-icon") || !label.querySelector("svg")) {
        label.classList.add("dee-control-icon");
        label.setAttribute("aria-hidden", "true");
        label.innerHTML = icon.svg;
      }
    }
    if (nextZone && nextZone.dataset.eggWeaponPicker !== "true") {
      nextZone.dataset.eggWeaponPicker = "true";
      nextZone.addEventListener("pointerup", openWeaponPicker, true);
      nextZone.addEventListener("touchend", openWeaponPicker, true);
      nextZone.addEventListener("click", openWeaponPicker, true);
    }
  }

  function observeMobileControls() {
    if (!shadow || controlsObserver) return;
    let mount = shadow.querySelector("#dee-game-root");
    if (!mount) return;
    controlsObserver = new MutationObserver(decorateMobileControls);
    controlsObserver.observe(mount, { childList: true, subtree: true, characterData: true });
    decorateMobileControls();
  }

  function stopObservingMobileControls() {
    if (controlsObserver) controlsObserver.disconnect();
    controlsObserver = null;
  }

  function changeHostState(state) {
    let active = state !== "closed";
    let wasActive = document.body.hasAttribute("data-egg-open");

    if (active && !document.getElementById("egg-page-shield")) {
      let pageShield = document.createElement("style");
      pageShield.id = "egg-page-shield";
      pageShield.textContent =
        "body[data-egg-open]>:not(#egg-host),body[data-egg-open]>:not(#egg-host) *{" +
        "pointer-events:none!important;-webkit-touch-callout:none!important;" +
        "-webkit-user-select:none!important;user-select:none!important}";
      document.head.appendChild(pageShield);
    }

    if (active) {
      if (!wasActive) previousOverflow = document.body.style.overflow;
      document.body.setAttribute("data-egg-open", "");
      document.body.style.overflow = "hidden";
    } else {
      document.body.removeAttribute("data-egg-open");
      if (wasActive) document.body.style.overflow = previousOverflow;
    }

    if (!host) return;
    host.style.display = active ? "block" : "none";
    host.style.visibility = state === "open" ? "visible" : "hidden";
  }

  function attachHost() {
    if (host) return;
    host = document.createElement("div");
    host.id = "egg-host";
    host.setAttribute("data-nosnippet", "");
    host.style.cssText = "position:fixed;inset:0;z-index:2147483647;";
    shadow = host.attachShadow({ mode: "open" });
    document.body.appendChild(host);
    changeHostState("loading");
  }

  function detachHost() {
    stopObservingMobileControls();
    if (gateCleanup) gateCleanup();
    changeHostState("closed");
    if (!host) return;
    if (host.parentNode) host.parentNode.removeChild(host);
    host = null;
    shadow = null;
  }

  function versionedAsset(path) {
    return path + (cacheVersion ? "?v=" + encodeURIComponent(cacheVersion) : "");
  }

  function widgetStylesheet() {
    return "<link class='dee-widget-style' rel='stylesheet' href='" + versionedAsset(baseUrl + "egg.min.css") + "'>";
  }

  function waitForShadowStyles() {
    if (!shadow) return Promise.resolve();
    let links = shadow.querySelectorAll("link[rel='stylesheet']");
    return Promise.all(Array.prototype.map.call(links, function (link) {
      if (link.sheet) return Promise.resolve();
      return new Promise(function (resolve) {
        link.addEventListener("load", resolve, { once: true });
        link.addEventListener("error", resolve, { once: true });
      });
    }));
  }

  function showLetterGate() {
    gateOpened = true;
    attachHost();
    shadow.innerHTML = widgetStylesheet() +
      "<section class='dee-shell dee-gate' role='dialog' aria-modal='true' aria-label='Секретная комбинация'>" +
      "<div class='dee-gate-card'><button class='dee-close' aria-label='Отмена'>×</button>" +
      "<div class='dee-gate-head'><div class='dee-kicker'>Ещё два шага</div><div class='dee-prompt'>Обведите букву B</div></div>" +
      "<div class='dee-draw-area'><div class='dee-guide' aria-hidden='true'>B</div><canvas class='dee-draw'></canvas></div>" +
      "<div class='dee-feedback' aria-live='polite'>Проведите по контуру</div></div><div class='dee-noise'></div></section>";

    let canvas = shadow.querySelector(".dee-draw");
    let prompt = shadow.querySelector(".dee-prompt");
    let guide = shadow.querySelector(".dee-guide");
    let feedback = shadow.querySelector(".dee-feedback");
    let ctx = canvas.getContext("2d");
    let expected = "B";
    let points = [];
    let drawing = false;

    function cleanup() {
      window.removeEventListener("resize", resize);
      if (gateCleanup === cleanup) gateCleanup = null;
    }

    gateCleanup = cleanup;

    function resize() {
      let rect = canvas.getBoundingClientRect();
      let ratio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(rect.width * ratio));
      canvas.height = Math.max(1, Math.floor(rect.height * ratio));
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.lineWidth = 8;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = "#55ffff";
    }

    function localPoint(event) {
      let rect = canvas.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    }

    function startDraw(event) {
      drawing = true;
      points = [localPoint(event)];
      canvas.setPointerCapture(event.pointerId);
      ctx.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);
      feedback.textContent = "Не отрывайте палец";
      event.preventDefault();
    }

    function moveDraw(event) {
      if (!drawing) return;
      let point = localPoint(event);
      let previous = points[points.length - 1];
      points.push(point);
      ctx.beginPath();
      ctx.moveTo(previous.x, previous.y);
      ctx.lineTo(point.x, point.y);
      ctx.stroke();
      event.preventDefault();
    }

    function endDraw(event) {
      if (!drawing) return;
      drawing = false;
      event.preventDefault();
      if (recognizeLetter(points, expected)) {
        if (navigator.vibrate) navigator.vibrate(45);
        if (expected === "B") {
          expected = "A";
          prompt.textContent = "Теперь обведите букву A";
          guide.textContent = "A";
          feedback.textContent = "Отлично, осталась одна буква";
          points = [];
          setTimeout(function () { ctx.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight); }, 180);
        } else {
          feedback.textContent = "Готово!";
          gateOpened = false;
          cleanup();
          requestLandscape();
          setTimeout(open, 180);
        }
      } else {
        if (navigator.vibrate) navigator.vibrate([35, 45, 35]);
        feedback.textContent = "Не получилось - попробуйте ещё раз";
        setTimeout(function () { ctx.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight); }, 260);
      }
    }

    shadow.querySelector(".dee-close").addEventListener("click", function () {
      gateOpened = false;
      detachHost();
    });
    canvas.addEventListener("pointerdown", startDraw);
    canvas.addEventListener("pointermove", moveDraw);
    canvas.addEventListener("pointerup", endDraw);
    canvas.addEventListener("pointercancel", endDraw);
    window.addEventListener("resize", resize);
    resize();
    waitForShadowStyles().then(function () {
      if (!gateOpened || !shadow) return;
      resize();
      changeHostState("open");
    });
  }

  function resample(points, count) {
    if (points.length < 2) return [];
    let source = points.slice();
    let length = 0;
    for (let i = 1; i < source.length; i++) length += distance(source[i - 1], source[i]);
    if (length < 30) return [];
    let interval = length / (count - 1);
    let travelled = 0;
    let result = [source[0]];
    for (let index = 1; index < source.length;) {
      let segment = distance(source[index - 1], source[index]);
      if (travelled + segment >= interval) {
        let ratio = (interval - travelled) / segment;
        let point = {
          x: source[index - 1].x + ratio * (source[index].x - source[index - 1].x),
          y: source[index - 1].y + ratio * (source[index].y - source[index - 1].y)
        };
        result.push(point);
        source.splice(index, 0, point);
        travelled = 0;
        index++;
      } else {
        travelled += segment;
        index++;
      }
    }
    while (result.length < count) result.push(source[source.length - 1]);
    return result.slice(0, count);
  }

  function normalize(points) {
    let sampled = resample(points, 48);
    if (!sampled.length) return [];
    let minX = sampled[0].x;
    let maxX = minX;
    let minY = sampled[0].y;
    let maxY = minY;
    for (let i = 1; i < sampled.length; i++) {
      minX = Math.min(minX, sampled[i].x);
      maxX = Math.max(maxX, sampled[i].x);
      minY = Math.min(minY, sampled[i].y);
      maxY = Math.max(maxY, sampled[i].y);
    }
    let width = maxX - minX;
    let height = maxY - minY;
    if (width < 35 || height < 70) return [];
    return sampled.map(function (p) {
      return { x: (p.x - minX) / width, y: (p.y - minY) / height };
    });
  }

  function distance(a, b) {
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    return Math.sqrt(dx * dx + dy * dy);
  }

  function pathDistance(a, b) {
    if (!a.length || a.length !== b.length) return Infinity;
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += distance(a[i], b[i]);
    return sum / a.length;
  }

  function template(controlPoints) {
    return normalize(controlPoints.map(function (p) { return { x: p[0] * 220, y: p[1] * 320 }; }));
  }

  const templates = {
    A: [
      template([[0, 1], [.5, 0], [1, 1], [.72, .55], [.27, .55]]),
      template([[0, 1], [.5, 0], [1, 1]])
    ],
    B: [
      template([[0, 0], [0, 1], [0, 0], [.78, .08], [.82, .34], [0, .5], [.82, .6], [.78, .9], [0, 1]]),
      template([[0, 0], [.78, .08], [.82, .34], [0, .5], [.82, .6], [.78, .9], [0, 1], [0, 0]])
    ]
  };

  function recognizeLetter(raw, letter) {
    let path = normalize(raw);
    if (!path.length) return false;
    let scores = templates[letter].map(function (candidate) { return pathDistance(path, candidate); });
    let best = Math.min.apply(null, scores);
    if (best < (letter === "B" ? .31 : .27)) return true;

    let first = path[0];
    let last = path[path.length - 1];
    let apexIndex = 0;
    for (let i = 1; i < path.length; i++) if (path[i].y < path[apexIndex].y) apexIndex = i;
    if (letter === "A") {
      return first.y > .68 && path[apexIndex].y < .1 && apexIndex > 7 && apexIndex < 38 && last.y > .55;
    }
    let upperRight = path.some(function (p) { return p.x > .68 && p.y < .45; });
    let lowerRight = path.some(function (p) { return p.x > .68 && p.y > .55; });
    let leftMiddle = path.some(function (p) { return p.x < .2 && p.y > .38 && p.y < .62; });
    return upperRight && lowerRight && leftMiddle && Math.abs(first.x - last.x) < .35;
  }

  function loadRuntime() {
    if (window.Dos) return Promise.resolve();
    if (runtimePromise) return runtimePromise;

    runtimePromise = new Promise(function (resolve, reject) {
      let tag = document.createElement("script");
      tag.src = versionedAsset(baseUrl + "runtime/js-dos.js");
      tag.async = true;
      tag.onload = function () {
        if (window.Dos) resolve();
        else {
          tag.remove();
          reject(new Error("js-dos runtime did not initialize"));
        }
      };
      tag.onerror = function () {
        tag.remove();
        reject(new Error("Unable to load js-dos runtime"));
      };
      document.head.appendChild(tag);
    }).catch(function (error) {
      runtimePromise = null;
      throw error;
    });

    return runtimePromise;
  }

  function persistGame(player) {
    let activePlayer = player || dos;
    if (!activePlayer || !gameReady || typeof activePlayer.save !== "function") return Promise.resolve(false);
    if (saveInFlight) {
      saveQueued = true;
      return saveInFlight;
    }

    function flush() {
      return Promise.resolve().then(function () {
        return activePlayer.save();
      }).catch(function (error) {
        if (window.console) console.warn("Egg: unable to persist the game", error);
        return false;
      }).then(function (saved) {
        if (!saveQueued) return saved;
        saveQueued = false;
        return flush();
      });
    }

    saveQueued = false;
    saveInFlight = flush().then(function (saved) {
      saveInFlight = null;
      return saved;
    });
    return saveInFlight;
  }

  function startAutosave() {
    if (!opened || !gameReady || saveTimer) return;
    saveTimer = setInterval(persistGame, 15000);
  }

  function stopAutosave() {
    if (saveTimer) clearInterval(saveTimer);
    saveTimer = null;
  }

  function onPageLeaving(event) {
    if (event && event.type === "visibilitychange" && !document.hidden) {
      pageSaveRequested = false;
      return;
    }
    if (pageSaveRequested) return;
    pageSaveRequested = true;
    if (gameReady) persistGame();
  }

  function onPageShown() {
    pageSaveRequested = false;
  }

  function isMobilePointer() {
    return Boolean(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
  }

  function requestLandscape() {
    if (!host || landscapeRequested || !isMobilePointer() || window.innerWidth >= window.innerHeight) return;
    landscapeRequested = true;

    let readyForLock = Promise.resolve(true);
    if (!document.fullscreenElement && typeof host.requestFullscreen === "function") {
      try {
        readyForLock = Promise.resolve(host.requestFullscreen({ navigationUI: "hide" })).then(function () {
          return true;
        }).catch(function () {
          return false;
        });
      } catch (error) {
        readyForLock = Promise.resolve(false);
      }
    }

    readyForLock.then(function (canLock) {
      if (canLock && screen.orientation && typeof screen.orientation.lock === "function") {
        return screen.orientation.lock("landscape");
      }
    }).catch(function () {});
  }

  function releaseLandscape() {
    landscapeRequested = false;
    try {
      if (screen.orientation && typeof screen.orientation.unlock === "function") screen.orientation.unlock();
    } catch (error) {}
    if (document.fullscreenElement === host && typeof document.exitFullscreen === "function") {
      return Promise.resolve(document.exitFullscreen()).catch(function () {});
    }
    return Promise.resolve();
  }

  function weaponButtonsMarkup() {
    return weaponNames.map(function (name, index) {
      let slot = index + 1;
      return "<button class='dee-weapon-key' type='button' data-weapon-slot='" + slot + "'><span class='dee-weapon-slot'>" + slot + "</span><span>" + name + "</span></button>";
    }).join("");
  }

  function renderGameShell() {
    shadow.innerHTML =
      "<link rel='stylesheet' href='" + versionedAsset(baseUrl + "runtime/js-dos.css") + "'>" +
      widgetStylesheet() +
      "<section class='dee-shell dee-modal' role='dialog' aria-modal='true' aria-label='Game'>" +
      "<header class='dee-bar'><div class='dee-brand'>C:\\GAMES\\BOOM.EXE</div><button class='dee-close' aria-label='Закрыть игру'>X</button></header>" +
      "<main class='dee-stage'><div id='dee-game-root'></div><div class='dee-loading'><div class='dee-loading-card'><div class='dee-loading-title'>ЗАПУСК ИГРЫ</div><div class='dee-status' aria-live='polite'>Загрузка…</div><div class='dee-pulse'></div><button class='dee-retry'>ЕЩЁ РАЗ</button></div></div><div class='dee-rotate'><div class='dee-rotate-box'><span class='dee-rotate-icon'>↻</span>Поверните телефон горизонтально<br>- так играть удобнее</div></div>" +
      "<div class='dee-weapon-picker' aria-hidden='true'><div class='dee-weapon-panel' role='dialog' aria-label='Выбор оружия'><div class='dee-weapon-head'><strong>Выберите оружие</strong><button class='dee-weapon-close' type='button' aria-label='Закрыть'>X</button></div><div class='dee-weapon-grid'>" +
      weaponButtonsMarkup() +
      "</div></div></div></main>" +
      "<footer class='dee-help'><strong>УПРАВЛЕНИЕ</strong><kbd>← ↑ ↓ →</kbd><span class='dee-help-sep'>│</span><kbd>Ctrl</kbd>&nbsp;огонь<span class='dee-help-sep'>│</span><kbd>Space</kbd>&nbsp;действие<span class='dee-help-sep'>│</span><kbd>0</kbd>&nbsp;быстрое оружие<span class='dee-help-sep'>│</span><kbd>1-9</kbd>&nbsp;выбор<span class='dee-help-sep'>│</span><kbd>Esc</kbd>&nbsp;меню</footer>" +
      "<div class='dee-noise'></div></section>";
    shadow.querySelector(".dee-close").addEventListener("click", close);
    shadow.querySelector(".dee-retry").addEventListener("click", function () {
      disposePlayer().then(open);
    });
    shadow.querySelector(".dee-weapon-close").addEventListener("click", function () { closeWeaponPicker(true); });
    shadow.querySelector(".dee-weapon-picker").addEventListener("click", function (event) {
      let weaponButton = event.target.closest("[data-weapon-slot]");
      if (weaponButton) chooseWeapon(Number(weaponButton.dataset.weaponSlot));
      else if (event.target === this) closeWeaponPicker(true);
    });
    let stage = shadow.querySelector(".dee-stage");
    ["contextmenu", "dragstart", "selectstart"].forEach(function (eventName) {
      stage.addEventListener(eventName, function (event) { event.preventDefault(); }, true);
    });
  }

  function setLoadingStatus(text) {
    let status = shadow && shadow.querySelector(".dee-status");
    if (status) status.textContent = text;
  }

  function focusGame() {
    let canvas = shadow && shadow.querySelector("canvas");
    if (!canvas) return;
    canvas.setAttribute("tabindex", "0");
    canvas.focus();
  }

  function afterNextPaint(callback) {
    window.requestAnimationFrame(function () {
      window.requestAnimationFrame(callback);
    });
  }

  function revealGame() {
    if (!opened || !shadow) return;
    observeMobileControls();
    afterNextPaint(function () {
      if (!opened || !shadow) return;
      let loading = shadow.querySelector(".dee-loading");
      if (loading) loading.style.display = "none";
      focusGame();
    });
  }

  function handleDosEvent(eventName) {
    if (!shadow) return;
    if (eventName === "emu-ready") setLoadingStatus("Загрузка игры…");
    if (eventName === "bnd-play") setLoadingStatus("Запускаем эмулятор…");
    if (eventName !== "ci-ready") return;

    gameReady = true;
    setLoadingStatus("Готово");
    startAutosave();
    revealGame();
  }

  function showError(error) {
    if (!shadow) return;
    let loading = shadow.querySelector(".dee-loading");
    let status = shadow.querySelector(".dee-status");
    if (loading) {
      loading.style.display = "grid";
      loading.classList.add("dee-error");
    }
    if (status) status.textContent = "Не получилось запустить игру. Проверьте соединение и попробуйте ещё раз.";
    emit("error", { error: error });
    if (window.console) console.error("WAD Easter Egg:", error);
  }

  function open() {
    if (opened) return Promise.resolve();
    if (closing) return closing.then(open);
    if (gateCleanup) gateCleanup();
    if (host && dos) {
      opened = true;
      gateOpened = false;
      changeHostState("open");
      closeWeaponPicker(false);
      requestLandscape();
      setPlayerPaused(dos, false);
      startAutosave();
      emit("open");
      if (gameReady) revealGame();
      return Promise.resolve();
    }
    opened = true;
    gateOpened = false;
    attachHost();
    requestLandscape();
    renderGameShell();
    emit("open");

    let stylesReady = waitForShadowStyles().then(function () {
      if (opened && shadow) changeHostState("open");
    });
    return Promise.all([loadRuntime(), stylesReady])
      .then(function () {
        if (!window.Dos || !shadow) throw new Error("js-dos runtime is unavailable");
        let mount = shadow.querySelector("#dee-game-root");
        let saveKey = baseUrl + "game/game.changes";
        let token = ++playerToken;
        dos = window.Dos(mount, {
          url: baseUrl + "game/" + gameBundleName,
          fsChanges: { urlToKey: function () { return saveKey; }},
          pathPrefix: baseUrl + "runtime/emulators/",
          backend: "dosboxX",
          backendLocked: true,
          autoStart: true,
          autoSave: true,
          kiosk: true,
          noCloud: true,
          mouseCapture: false,
          workerThread: true,
          theme: "dark",
          lang: "ru",
          imageRendering: "pixelated",
          renderAspect: "4/3",
          scaleControls: 0,
          onEvent: function (eventName) {
            if (token === playerToken) handleDosEvent(eventName);
          }
        });
      })
      .catch(showError);
  }

  function close() {
    if (!opened) return closing || Promise.resolve();
    let activePlayer = dos;
    let saving = persistGame(activePlayer);
    stopAutosave();
    stopObservingMobileControls();
    closeWeaponPicker(false);
    setPlayerPaused(activePlayer, true);
    opened = false;
    gateOpened = false;
    let leavingLandscape = releaseLandscape();
    changeHostState("closed");
    emit("close");
    closing = Promise.all([saving, leavingLandscape]).then(function () {
      closing = null;
    });
    return closing;
  }

  function stopPlayer(player) {
    if (!player || typeof player.stop !== "function") return Promise.resolve();
    let stopping = Promise.resolve().then(function () {
      return player.stop();
    }).catch(function () {});

    function confirmExit() {
      if (!shadow) return;
      let dialog = shadow.querySelector("#save-dialog");
      let button = dialog && dialog.querySelector("button");
      if (button) button.click();
    }

    [0, 80, 250].forEach(function (delay) { setTimeout(confirmExit, delay); });
    return Promise.race([
      stopping,
      new Promise(function (resolve) { setTimeout(resolve, 1500); })
    ]);
  }

  function disposePlayer() {
    let activePlayer = dos;
    let saving = persistGame(activePlayer);
    stopAutosave();
    stopObservingMobileControls();
    playerToken++;
    dos = null;
    gameReady = false;
    opened = false;
    gateOpened = false;
    let leavingLandscape = releaseLandscape();
    return Promise.all([
      saving.then(function () { return stopPlayer(activePlayer); }),
      leavingLandscape
    ]).catch(function () {}).then(function () {
      gameReady = false;
      detachHost();
    });
  }

  function setTriggerListeners(active) {
    let method = active ? "addEventListener" : "removeEventListener";
    let passiveCapture = active ? { capture: true, passive: true } : true;
    document[method]("keydown", onKeyDown, true);
    document[method]("pointerdown", onPointerDown, passiveCapture);
    document[method]("pointerup", onPointerUp, passiveCapture);
    document[method]("pointercancel", onPointerCancel, passiveCapture);
    document[method]("touchstart", onTouchStart, passiveCapture);
    document[method]("touchend", onTouchEnd, passiveCapture);
    document[method]("touchcancel", onTouchCancel, passiveCapture);
    document[method]("visibilitychange", onPageLeaving);
    window[method]("beforeunload", onPageLeaving);
    window[method]("pagehide", onPageLeaving);
    window[method]("pageshow", onPageShown);
  }

  function destroy() {
    setTriggerListeners(false);
    return disposePlayer();
  }

  setTriggerListeners(true);

  const api = {
    open: open,
    close: close,
    save: function () { return persistGame(); },
    destroy: destroy,
    get isOpen() { return opened; },
    version: cacheVersion
  };
  window.Egg = api;
  emit("ready", { version: cacheVersion });
})();
