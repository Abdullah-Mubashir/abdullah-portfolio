(() => {
  const SVG_NS = "http://www.w3.org/2000/svg";
  const morphLayer = document.getElementById("morph-layer");
  const morphSvg = document.getElementById("morph-svg");
  const heroTrack = document.getElementById("hero-track");
  const whiteStage = document.getElementById("white-stage");
  const scrollCue = document.getElementById("scroll-cue");

  // Palette
  const { wasm, ui } = portfolio;
  const PILL_COLORS = [
    [176, 0, 0],     // 0: Red (outer left)
    [40, 40, 40],    // 1: Charcoal (inner left)
    [247, 174, 64],  // 2: Amber Yellow (center)
    [40, 40, 40],    // 3: Charcoal (inner right)
    [176, 0, 0],     // 4: Red (outer right)
  ];

  // Target 5 pills in 1200x675 viewBox
  const PILL_W = 78;
  const PILL_RX = 39;
  const PILLS = [
    { x: 342 - PILL_W / 2, y: 337.5 - 230, w: PILL_W, h: 460, rx: PILL_RX, color: PILL_COLORS[0] },
    { x: 471 - PILL_W / 2, y: 337.5 - 112, w: PILL_W, h: 224, rx: PILL_RX, color: PILL_COLORS[1] },
    { x: 600 - PILL_W / 2, y: 337.5 - 172, w: PILL_W, h: 344, rx: PILL_RX, color: PILL_COLORS[2] },
    { x: 729 - PILL_W / 2, y: 337.5 - 112, w: PILL_W, h: 224, rx: PILL_RX, color: PILL_COLORS[3] },
    { x: 858 - PILL_W / 2, y: 337.5 - 230, w: PILL_W, h: 460, rx: PILL_RX, color: PILL_COLORS[4] },
  ];

  const MORPH_END_SCROLL = 0.48;

  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const { ease: easeInOutCubic, out: easeOutCubic } = wasm;
  const easeOutBack = (t) => {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  };

  // Crisp Turret Road wordmark for t=0
  const wordmarkText = document.createElementNS(SVG_NS, "text");
  wordmarkText.setAttribute("x", "600");
  wordmarkText.setAttribute("y", "378");
  wordmarkText.setAttribute("text-anchor", "middle");
  wordmarkText.setAttribute("fill", "rgb(248, 247, 242)");
  wordmarkText.setAttribute("font-family", "'Turret Road', sans-serif");
  wordmarkText.setAttribute("font-size", "168");
  wordmarkText.setAttribute("font-weight", "700");
  wordmarkText.setAttribute("letter-spacing", "3");
  wordmarkText.textContent = "Abdullah";

  const brickGroup = document.createElementNS(SVG_NS, "g");
  const outlineGroup = document.createElementNS(SVG_NS, "g");
  const pillGroup = document.createElementNS(SVG_NS, "g");
  morphLayer.appendChild(outlineGroup);
  morphLayer.appendChild(brickGroup);
  morphLayer.appendChild(pillGroup);
  morphLayer.appendChild(wordmarkText);

  let bricks = [];
  let outlinePills = [];
  let finalPills = [];
  let currentT = 0;
  let postDriftT = 0;
  let animRaf = null;

  // Dirty-tracking state to avoid redundant DOM & canvas work when idle
  let currentWhitePhase = 0;
  let lastWhitePhase = -1;
  let lastOutlinesVisible = false;

  // Apple-style ProMotion scroll smoothing state (frame-rate-independent damping)
  let cachedMaxScroll = 1;
  let targetScrollProgress = 0;
  let smoothScrollProgress = 0;
  let scrollDriven = false;
  let lastFrameTime = performance.now();

  function updateScrollBounds() {
    cachedMaxScroll = Math.max(1, heroTrack.offsetHeight - window.innerHeight);
  }
  updateScrollBounds();

  // Check if (px, py) lies inside rounded pill rect
  function insidePill(px, py, pill) {
    const cx = pill.x + pill.w / 2;
    const r = pill.rx;
    const topCy = pill.y + r;
    const botCy = pill.y + pill.h - r;

    if (px < pill.x || px > pill.x + pill.w || py < pill.y || py > pill.y + pill.h) {
      return false;
    }
    if (py < topCy) {
      return Math.hypot(px - cx, py - topCy) <= r;
    }
    if (py > botCy) {
      return Math.hypot(px - cx, py - botCy) <= r;
    }
    return true;
  }

  // Generate Lego grid slots inside a target pill
  function generatePillSlots(pill, count) {
    const cols = 4;
    const cellW = pill.w / cols;
    const rows = Math.ceil(pill.h / cellW);
    const validSlots = [];

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const sx = pill.x + c * cellW;
        const sy = pill.y + r * cellW;
        const cx = sx + cellW / 2;
        const cy = sy + cellW / 2;
        if (insidePill(cx, cy, pill)) {
          validSlots.push({ x: sx, y: sy, w: cellW, h: cellW });
        }
      }
    }

    // Map `count` bricks evenly onto validSlots (bottom-to-top for Lego stacking feel!)
    validSlots.sort((a, b) => b.y - a.y || a.x - b.x);
    const assigned = [];
    for (let i = 0; i < count; i++) {
      const slot = validSlots[i % validSlots.length];
      assigned.push(slot);
    }
    return assigned;
  }

  // Sample actual rendered Turret Road "Abdullah" into Lego bricks
  function buildLegoBricks() {
    brickGroup.innerHTML = "";
    outlineGroup.innerHTML = "";
    pillGroup.innerHTML = "";
    bricks = [];
    wasm.reset_bricks();
    outlinePills = [];
    finalPills = [];
    lastWhitePhase = -1;
    lastOutlinesVisible = false;

    const off = document.createElement("canvas");
    off.width = 1200;
    off.height = 675;
    const octx = off.getContext("2d");

    octx.clearRect(0, 0, 1200, 675);
    octx.fillStyle = "#ffffff";
    octx.font = "700 168px 'Turret Road', sans-serif";
    octx.textAlign = "center";
    octx.textBaseline = "alphabetic";
    if ("letterSpacing" in octx) {
      octx.letterSpacing = "3px";
    }
    octx.fillText("Abdullah", 600, 378);

    const imgData = octx.getImageData(0, 0, 1200, 675).data;
    const CELL = 10;
    const rawBricks = [];

    for (let y = 220; y <= 430; y += CELL) {
      for (let x = 180; x <= 1020; x += CELL) {
        const samples = [
          [x + 3, y + 3],
          [x + 7, y + 3],
          [x + 3, y + 7],
          [x + 7, y + 7],
        ];
        let hits = 0;
        for (const [sx, sy] of samples) {
          const idx = (Math.floor(sy) * 1200 + Math.floor(sx)) * 4 + 3;
          if (imgData[idx] > 95) hits++;
        }
        if (hits >= 2) {
          rawBricks.push({ x, y, size: CELL - 1.4 });
        }
      }
    }

    rawBricks.sort((a, b) => a.x - b.x || a.y - b.y);

    const totalH = PILLS.reduce((acc, p) => acc + p.h, 0);
    const totalBricks = rawBricks.length;
    const counts = PILLS.map((p) => Math.round((p.h / totalH) * totalBricks));
    const diff = totalBricks - counts.reduce((a, b) => a + b, 0);
    counts[2] += diff;

    let cursor = 0;
    for (let pIdx = 0; pIdx < PILLS.length; pIdx++) {
      const count = counts[pIdx];
      const pill = PILLS[pIdx];
      const slots = generatePillSlots(pill, Math.max(1, count));

      for (let j = 0; j < count && cursor < rawBricks.length; j++, cursor++) {
        const b = rawBricks[cursor];
        const slot = slots[j];
        const el = document.createElementNS(SVG_NS, "rect");
        brickGroup.appendChild(el);

        el.dataset.column = pIdx;
        bricks.push(el);
        wasm.add_brick(b.x, b.y, b.size, slot.x, slot.y, slot.w - 1.2, slot.h - 1.2,
          ...pill.color, j / count);
      }
    }

    for (const p of PILLS) {
      const oEl = document.createElementNS(SVG_NS, "rect");
      oEl.setAttribute("x", p.x.toFixed(2));
      oEl.setAttribute("y", p.y.toFixed(2));
      oEl.setAttribute("width", p.w.toFixed(2));
      oEl.setAttribute("height", p.h.toFixed(2));
      oEl.setAttribute("rx", p.rx.toFixed(2));
      oEl.setAttribute("fill", "none");
      oEl.setAttribute("stroke", `rgb(${p.color[0]}, ${p.color[1]}, ${p.color[2]})`);
      oEl.setAttribute("stroke-width", "2");
      oEl.setAttribute("opacity", "0");
      outlineGroup.appendChild(oEl);
      outlinePills.push({ ...p, el: oEl });
    }

    for (const p of PILLS) {
      const el = document.createElementNS(SVG_NS, "rect");
      el.setAttribute("x", p.x.toFixed(2));
      el.setAttribute("y", p.y.toFixed(2));
      el.setAttribute("width", p.w.toFixed(2));
      el.setAttribute("height", p.h.toFixed(2));
      el.setAttribute("rx", p.rx.toFixed(2));
      el.setAttribute("fill", `rgb(${p.color[0]}, ${p.color[1]}, ${p.color[2]})`);
      el.setAttribute("opacity", "0");
      pillGroup.appendChild(el);
      finalPills.push({ ...p, el });
    }

    renderMorph(currentT);
  }

  // The animation lab uses the same WASM positions with a separate set of SVG nodes.
  let previewBricks = null;
  ui.previewFrame = (nodes, time) => {
    previewBricks = nodes;
    try { wasm.draw_bricks(time); }
    finally { previewBricks = null; }
  };
  ui.brick = (index, x, y, w, h, radius, rotation, r, g, b) => {
    const el = (previewBricks || bricks)[index];
    el.setAttribute("x", x.toFixed(2));
    el.setAttribute("y", y.toFixed(2));
    el.setAttribute("width", w.toFixed(2));
    el.setAttribute("height", h.toFixed(2));
    el.setAttribute("rx", radius.toFixed(2));
    el.setAttribute("fill", `rgb(${r}, ${g}, ${b})`);
    el.setAttribute("transform",
      `rotate(${rotation.toFixed(2)} ${(x + w / 2).toFixed(2)} ${(y + h / 2).toFixed(2)})`);
  };

  function renderMorph(globalT) {
    const t = clamp01(globalT);

    // Seamless handoff: Turret Road <text> -> Lego bricks -> solid pills at ~87%
    const textOpacity = clamp01(1 - t / 0.07);
    const bricksOpacity = clamp01(t / 0.05) * clamp01(1 - (t - 0.87) / 0.08);

    wordmarkText.setAttribute("opacity", textOpacity.toFixed(3));
    brickGroup.setAttribute("opacity", bricksOpacity.toFixed(3));

    // Patch 1: Skip per-brick DOM writes completely when bricks are invisible
    if (bricksOpacity > 0.001) wasm.draw_bricks(t);

    // Blueprint borderlines (skip writes when fully transparent)
    const outlineIn = easeOutCubic(clamp01((t - 0.62) / 0.12));
    const outlineOut = clamp01(1 - (t - 0.87) / 0.07);
    const outlineOpacity = outlineIn * outlineOut * 0.4;
    if (outlineOpacity > 0.001 || lastOutlinesVisible) {
      const opStr = outlineOpacity.toFixed(3);
      for (const o of outlinePills) {
        o.el.setAttribute("opacity", opStr);
      }
      lastOutlinesVisible = outlineOpacity > 0.001;
    }

    // View 2 -> View 3: #FFF9F2 stage rises smoothly up from the bottom
    const whitePhase = easeInOutCubic(clamp01((postDriftT - 0.22) / 0.62));
    currentWhitePhase = whitePhase;

    // Patch 4: Only update whiteStage transform & SVG drop-shadow when whitePhase changes
    if (Math.abs(whitePhase - lastWhitePhase) > 0.0001) {
      const slideY = lerp(100, 0, whitePhase);
      whiteStage.style.transform = `translate3d(0, ${slideY.toFixed(2)}%, 0)`;

      const shadowAlpha = lerp(0.28, 0.16, whitePhase);
      const shadowBlur = lerp(36, 12, whitePhase);
      const shadowY = lerp(14, 7, whitePhase);
      morphSvg.style.filter = `drop-shadow(0 ${shadowY.toFixed(1)}px ${shadowBlur.toFixed(1)}px rgba(0, 0, 0, ${shadowAlpha.toFixed(3)}))`;

      lastWhitePhase = whitePhase;
    }

    // Final 5 solid rounded pills + ambient floating drift + parallax settle
    const pillOpacity = easeOutCubic(clamp01((t - 0.86) / 0.1));
    const pillScale = lerp(0.97, 1, easeOutBack(clamp01((t - 0.86) / 0.12)));
    const ambientWeight = clamp01((t - 0.96) / 0.04);
    const nowSec = performance.now() * 0.001;

    const parallaxBell = Math.sin(clamp01(postDriftT / 0.85) * Math.PI);
    const parallaxY = [-36, -14, -22, -14, -36];
    const parallaxX = [-18, -7, 0, 7, 18];

    finalPills.forEach((p, idx) => {
      const cx = p.x + p.w / 2;
      const cy = p.y + p.h / 2;
      const ambScale = ambientWeight * (1 - whitePhase * 0.65);
      const ambY = Math.sin(nowSec * 1.15 + idx * 1.25) * (6 + (idx % 2) * 3) * ambScale;
      const ambX = Math.cos(nowSec * 0.85 + idx * 0.95) * 2.5 * ambScale;
      const driftX = ambX + parallaxBell * parallaxX[idx];
      const driftY = ambY + parallaxBell * parallaxY[idx];

      p.el.setAttribute("opacity", pillOpacity.toFixed(3));
      p.el.setAttribute(
        "transform",
        `translate(${(cx * (1 - pillScale) + driftX).toFixed(2)} ${(cy * (1 - pillScale) + driftY).toFixed(2)}) scale(${pillScale.toFixed(4)})`
      );
    });

    scrollCue.classList.toggle("is-hidden", t > 0.12);
  }

  // Patch 3: Sync click-driven animation with scroll progress & window.scrollY
  function cancelClickAnim() {
    if (!animRaf) return;
    cancelAnimationFrame(animRaf);
    animRaf = null;
    scrollDriven = true;
    targetScrollProgress = clamp01(window.scrollY / cachedMaxScroll);
  }

  function animateTo(targetT, duration = 2000) {
    if (animRaf) cancelAnimationFrame(animRaf);
    scrollDriven = false;

    const startProgress = smoothScrollProgress;
    const endProgress = clamp01(targetT) * MORPH_END_SCROLL;
    const startTime = performance.now();

    function step(now) {
      const elapsed = now - startTime;
      const p = clamp01(elapsed / duration);
      const eased = easeInOutCubic(p);

      smoothScrollProgress = lerp(startProgress, endProgress, eased);
      targetScrollProgress = smoothScrollProgress;
      currentT = clamp01(smoothScrollProgress / MORPH_END_SCROLL);
      postDriftT = clamp01((smoothScrollProgress - MORPH_END_SCROLL) / 0.44);

      window.scrollTo({
        top: smoothScrollProgress * cachedMaxScroll,
        behavior: "instant",
      });
      renderMorph(currentT);

      if (p < 1) {
        animRaf = requestAnimationFrame(step);
      } else {
        animRaf = null;
        scrollDriven = true;
      }
    }
    animRaf = requestAnimationFrame(step);
  }

  // Interrupt click animation immediately if user scrolls or touches
  window.addEventListener("wheel", cancelClickAnim, { passive: true });
  window.addEventListener("touchstart", cancelClickAnim, { passive: true });

  // Scroll listener only updates targetScrollProgress (zero layout thrash; vsync RAF damps smoothly)
  window.addEventListener(
    "scroll",
    () => {
      if (animRaf) return;
      scrollDriven = true;
      targetScrollProgress = clamp01(window.scrollY / cachedMaxScroll);
    },
    { passive: true }
  );

  // Click SVG to toggle morph cleanly in sync with scroll position
  morphSvg.addEventListener("click", () => {
    animateTo(currentT > 0.5 ? 0 : 1, 2000);
  });

  // Track whether a full-window page is open (also used to pause background RAF work)
  let activePageId = null;

  const mainEl = document.querySelector("main");
  const choiceBoard = document.getElementById("choice-board");
  const pageViews = document.querySelectorAll(".page-view");

  if (choiceBoard && mainEl) {
    morphSvg.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        if (!event.repeat) morphSvg.dispatchEvent(new MouseEvent("click"));
      } else if (event.key === "Tab" && !event.shiftKey && choiceBoard.inert) {
        event.preventDefault();
        cancelClickAnim();
        document.getElementById("work").scrollIntoView({ behavior: "instant" });
        choiceBoard.addEventListener("boardready", () => {
          if (document.activeElement === morphSvg) choiceBoard.querySelector(".choice-hit-area").focus();
        }, { once: true });
      }
    });

    const options = choiceBoard.querySelectorAll(".choice-option");
    const TRANSITION_MS = 780;
    let pageTimer = null;

    const setTrack = portfolio.select;
    ui.track = (track) => {
      choiceBoard.dataset.active = track;
      options.forEach((opt) => {
        const active = opt.dataset.track === track;
        opt.classList.toggle("is-active", active);

        const hitArea = opt.querySelector(".choice-hit-area");
        const confirmBtn = opt.querySelector(".choice-confirm");
        if (hitArea) hitArea.setAttribute("aria-pressed", active ? "true" : "false");
        if (confirmBtn) confirmBtn.tabIndex = active ? 0 : -1;
      });
    };

    const openPage = (track) => {
      const target = document.getElementById(`page-${track}`);
      if (!target || activePageId === track) return;

      clearTimeout(pageTimer);
      const previous = activePageId
        ? document.getElementById(`page-${activePageId}`)
        : null;

      cancelClickAnim();
      mainEl.inert = true;
      if (previous) previous.inert = true;
      target.inert = false;
      activePageId = track;
      setTrack(track);

      target.hidden = false;
      target.scrollTop = 0;
      target.classList.remove("is-open");
      document.body.classList.add("is-page-open");

      const pushClass =
        target.dataset.from === "left" ? "is-pushed-right" : "is-pushed-left";

      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (activePageId !== track) return;
          mainEl.classList.remove("is-pushed-left", "is-pushed-right");
          mainEl.classList.add(pushClass);

          if (previous) previous.classList.remove("is-open");
          target.classList.add("is-open");
          if (!target.inert) target.querySelector(".page-back-btn").focus({ preventScroll: true });
        });
      });

      pageTimer = setTimeout(hideClosedPages, TRANSITION_MS);
    };

    function hideClosedPages() {
      pageViews.forEach(page => {
        if (page.id !== `page-${activePageId}`) page.hidden = true;
      });
    }

    const closePage = () => {
      if (!activePageId) return;
      clearTimeout(pageTimer);
      const current = document.getElementById(`page-${activePageId}`);
      activePageId = null;
      current.inert = true;
      current.classList.remove("is-open");
      mainEl.classList.remove("is-pushed-left", "is-pushed-right");
      mainEl.inert = false;
      document.body.classList.remove("is-page-open");
      window.scrollTo({ top: document.getElementById("work").offsetTop, behavior: "instant" });
      pageTimer = setTimeout(hideClosedPages, TRANSITION_MS);
      restoreBoardFocus();
    };

    function restoreBoardFocus() {
      if (!activePageId && !choiceBoard.inert && document.activeElement === document.body) {
        choiceBoard.querySelector(".is-active .choice-confirm")?.focus({ preventScroll: true });
      }
    }
    choiceBoard.addEventListener("boardready", restoreBoardFocus);

    options.forEach((opt) => {
      const hitArea = opt.querySelector(".choice-hit-area");
      const confirmBtn = opt.querySelector(".choice-confirm");

      if (hitArea) {
        hitArea.addEventListener("click", () => setTrack(opt.dataset.track));
      }
      if (confirmBtn) {
        confirmBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          navigate(confirmBtn.dataset.confirm);
        });
      }
    });

    document.querySelectorAll(".page-back-btn").forEach((btn) => {
      btn.addEventListener("click", goUp);
    });

    // ── Shared-element full-screen project view ──────────────────────────
    const projectView = document.getElementById("project-view");
    const translocationOverlay = document.getElementById("site-translocation");
    const translocationCanvas = document.getElementById("site-translocation-canvas");
    const translocationStatus = document.getElementById("translocation-status-text");
    const pvCloseBtn = document.getElementById("pv-close-btn");
    const pvTitle = document.getElementById("pv-title");
    const pvVisual = document.getElementById("pv-visual");
    const pvActions = document.getElementById("pv-actions");
    const pvInner = projectView?.querySelector(".project-view-inner") || null;
    const pvHeader = document.getElementById("pv-header");
    let restHeaderOffset = { x: 0, y: 0 };
    let restVisOffset = { x: 0, y: 0 };
    const EXPAND_MS = 580;
    let activeCardEl = null;
    let projectTimer = null;
    let revealCardTimer = null;
    let scriptIntroTimers = [];
    let playIntroSeen = false;

    // Skip control for the stage-play intro.
    const pvSkipBtn = document.createElement("button");
    pvSkipBtn.type = "button";
    pvSkipBtn.id = "pv-skip-btn";
    pvSkipBtn.className = "pill-btn";
    pvSkipBtn.textContent = "Skip intro";
    pvSkipBtn.hidden = true;
    pvCloseBtn?.parentElement?.append(pvSkipBtn);

    const clearScriptIntro = () => {
      scriptIntroTimers.forEach((id) => clearTimeout(id));
      scriptIntroTimers = [];
    };

    const revealScriptImmediately = () => {
      clearScriptIntro();
      if (document.activeElement === pvSkipBtn) pvCloseBtn.focus({ preventScroll: true });
      pvSkipBtn.hidden = true;
      pvVisual.classList.add("is-cover-out");
      projectView.querySelectorAll(".reveal-beat").forEach((el) => {
        el.classList.add("is-shown");
      });
      projectView.classList.add("is-script-ready");
    };

    const runScriptIntro = () => {
      clearScriptIntro();
      pvVisual.classList.remove("is-cover-out");
      projectView.classList.remove("is-script-ready");
      const beats = [...pvVisual.querySelectorAll(".reveal-beat")];
      if (!beats.length || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        revealScriptImmediately();
        return;
      }

      const later = (fn, delay) => scriptIntroTimers.push(setTimeout(fn, delay));
      [760, 1700, 2520, 3340].forEach((delay, index) => {
        later(() => beats[index]?.classList.add("is-shown"), delay);
      });
      later(revealScriptImmediately, 5050);
    };

    // A click, scroll, or swipe during the intro skips straight to the script.
    const skipIfIntroRunning = (event) => {
      if (event.target.closest("#pv-close-btn, #pv-skip-btn")) return;
      if (projectView.classList.contains("lion-intro")) {
        // A deliberate tap can skip the intro. Scrolling waits for the story.
        if (event.type !== "click") return;
        for (const animation of projectView.getAnimations({ subtree: true })) {
          if (animation.animationName?.startsWith("lion-")) animation.finish();
        }
        setLionIntro(false);
      }
      if (!scriptIntroTimers.length) return;
      revealScriptImmediately();
    };
    ["click", "wheel", "touchmove"].forEach((type) => {
      projectView?.addEventListener(type, skipIfIntroRunning, { passive: true });
    });
    pvSkipBtn.addEventListener("click", revealScriptImmediately);

    const setViewRect = (rect) => {
      projectView.style.top = `${rect.top}px`;
      projectView.style.left = `${rect.left}px`;
      projectView.style.width = `${rect.width}px`;
      projectView.style.height = `${rect.height}px`;
    };

    const setProjectVisualSize = (width, height) => {
      pvVisual.style.width = `${width}px`;
      pvVisual.style.height = `${height}px`;
    };

    const storyObserver = "IntersectionObserver" in window ? new IntersectionObserver((entries, observer) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add("in-view");
        observer.unobserve(entry.target);
      }
    }, { root: projectView, rootMargin: "0px 0px -64px 0px" }) : null;

    // Keep each walkthrough's decoded screens and selection independent.
    const fullImage = document.getElementById("nc-full");
    function closeImage(event) {
      event.preventDefault();
      if (history.state?.zoomStep != null) history.back();
      else fullImage.close();
    }
    fullImage.addEventListener("click", closeImage);
    fullImage.addEventListener("cancel", closeImage);
    fullImage.addEventListener("keydown", event => event.stopPropagation());
    const tours = new Map();
    const createTour = template => {
      const tour = document.importNode(template.content, true).firstElementChild;
      const steps = tour.querySelectorAll(".nc-steps button");
      const screens = tour.querySelectorAll("figure");
      const decoded = Array.from(screens, screen => screen.querySelector("img").decode().catch(() => {}));
      let requestedStep = 0;
      const showStep = async index => {
        requestedStep = index;
        await decoded[index];
        if (index !== requestedStep) return;
        steps.forEach((button, i) => button.setAttribute("aria-pressed", String(i === index)));
        screens.forEach((screen, i) => { screen.hidden = i !== index; });
      };
      steps.forEach((step, index) => step.addEventListener("click", () => showStep(index)));
      tour.querySelectorAll(".nc-zoom").forEach((button, index) => {
        button.addEventListener("click", () => {
          history.pushState({ ...history.state, zoomStep: index }, "");
          syncRoute();
        });
      });
      return { tour, showStep };
    };

    document.querySelectorAll("template").forEach(template => {
      if (template.content.querySelector(".nc-tour")) tours.set(template, createTour(template));
    });

    const populateProjectView = (card) => {
      portfolio.render(card);
      const slug = card.dataset.project;
      const story = document.getElementById("pv-story");
      const template = document.getElementById(slug + "-story");
      if (tours.has(template)) {
        const { tour, showStep } = tours.get(template);
        story.replaceChildren(tour);
        showStep(0);
      } else {
        story.replaceChildren(...(template ? [template.content.cloneNode(true)] : []));
      }
      story.hidden = !template;
      storyObserver?.disconnect();
      story.querySelectorAll("h3, p, img, video, .lion-icons").forEach(el => storyObserver?.observe(el));
      const isStagePlay = slug === "diogenes-alexander";
      projectView.classList.toggle("is-script-view", isStagePlay);
      projectView.classList.toggle("is-stage-play-view", isStagePlay);
      pvTitle.removeAttribute("aria-label");
      if (isStagePlay) {
        const title = pvTitle.textContent;
        const lead = document.createElement("small");
        lead.textContent = "Dialogue Between";
        pvTitle.replaceChildren(lead, title.slice(lead.textContent.length));
        pvTitle.setAttribute("aria-label", title);
      } else {
        const wordmark = card.querySelector(".nc-wordmark");
        if (wordmark) pvTitle.replaceChildren(wordmark.cloneNode(true));
      }

      const visual = card.querySelector(".card-visual");
      pvVisual.replaceChildren(...(visual ? [...visual.childNodes].map((node) => node.cloneNode(true)) : []));

      const hero = document.getElementById(slug + "-hero");
      if (hero) pvVisual.append(hero.content.cloneNode(true));
      pvVisual.classList.remove("is-cover-out");
      pvSkipBtn.hidden = !isStagePlay || playIntroSeen;
      if (isStagePlay) {
        const quote = document.createElement("p");
        quote.className = "script-preview-quote";
        ["“Between Heaven and Earth.", "A lone tree,", "a rock,", "and two souls waiting.”"]
          .forEach((text) => {
            const span = document.createElement("span");
            span.className = "reveal-beat";
            span.textContent = text;
            quote.append(span, " ");
          });
        pvVisual.append(quote);
        if (playIntroSeen) revealScriptImmediately();
      }

    };

    // Rust computes the tile geometry. The browser owns the canvas and navigation.
    const runTranslocation = (url = null) => {
      const returning = !url;
      const context = translocationCanvas?.getContext("2d");
      if (!context || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        if (url) window.location.assign(url);
        else if (translocationOverlay) {
          translocationOverlay.hidden = true;
          translocationOverlay.setAttribute("aria-hidden", "true");
        }
        return;
      }

      let width, height;
      const resize = () => {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        width = window.innerWidth;
        height = window.innerHeight;
        translocationCanvas.width = Math.floor(width * dpr);
        translocationCanvas.height = Math.floor(height * dpr);
        context.setTransform(dpr, 0, 0, dpr, 0, 0);
        context.fillStyle = "#E3E3E3";
      };
      resize();
      window.addEventListener("resize", resize);
      translocationOverlay.hidden = false;
      translocationOverlay.setAttribute("aria-hidden", "false");
      translocationStatus.textContent = returning
        ? "RETURNING FROM FINEASCENT.ORG..." : "TRANSLOCATING TO FINEASCENT.ORG...";
      if (returning) context.fillRect(0, 0, width, height);
      ui.flip = (x, y, w, h, alpha) => {
        if (returning) context.clearRect(x, y, w, h);
        else {
          context.globalAlpha = alpha;
          context.fillRect(x, y, w, h);
        }
      };
      const start = performance.now();
      const render = now => {
        context.clearRect(0, 0, width, height);
        if (returning) context.fillRect(0, 0, width, height);
        const done = wasm.draw_transition(width, height, now - start, returning);
        context.globalAlpha = 1;
        if (!done) {
          requestAnimationFrame(render);
          return;
        }
        window.removeEventListener("resize", resize);
        if (returning) {
          translocationOverlay.hidden = true;
          translocationOverlay.setAttribute("aria-hidden", "true");
          context.clearRect(0, 0, width, height);
          return;
        }
        context.fillRect(0, 0, width, height);
        requestAnimationFrame(() => {
          try {
            sessionStorage.setItem("fineascent-return-transition", "1");
          } catch {
            // Navigation works even when session storage is unavailable.
          }
          window.location.assign(url);
        });
      };
      requestAnimationFrame(render);
    };

    window.addEventListener("pageshow", () => {
      let shouldUncover = false;
      try {
        shouldUncover = sessionStorage.getItem("fineascent-return-transition") === "1";
        if (shouldUncover) {
          sessionStorage.removeItem("fineascent-return-transition");
        }
      } catch {
        // Ignore unavailable session storage and leave normal page restoration intact.
      }
      if (shouldUncover) {
        syncRoute();
        runTranslocation();
      }
    });

    pvActions.addEventListener("click", (event) => {
      const link = event.target.closest('a[data-translocation="fineascent"]');
      if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      runTranslocation(link.href);
    });

    const openProjectView = (card) => {
      if (activeCardEl === card && !projectView.classList.contains("is-collapsing")) return;
      projectView.inert = false;
      card.closest(".page-view").inert = true;
      clearScriptIntro();
      setLionIntro(false);
      projectView.querySelector("video")?.pause();
      projectView.classList.remove("is-script-ready", "play-scrolled");
      card.classList.remove("is-returning-source");
      clearTimeout(projectTimer);
      clearTimeout(revealCardTimer);

      if (activeCardEl && activeCardEl !== card) {
        activeCardEl.classList.remove("is-expanded-source", "is-returning-source");
      }
      populateProjectView(card);
      const rect = card.getBoundingClientRect();
      const sourceHeader = card.querySelector(".card-header");
      const sourceVisual = card.querySelector(".card-visual");
      const sourceHeaderRect = sourceHeader?.getBoundingClientRect() || rect;
      const sourceVisualRect = sourceVisual?.getBoundingClientRect();
      restHeaderOffset = { x: 0, y: 0 };
      restVisOffset = { x: 0, y: 0 };
      activeCardEl = card;
      projectView.classList.add("no-transition");
      pvHeader?.classList.add("no-transition");
      pvVisual.classList.add("no-transition");
      projectView.classList.remove("is-expanded", "is-collapsing");
      projectView.scrollTop = 0;
      if (pvInner) pvInner.style.transform = "translate3d(0, 0, 0)";
      if (pvHeader) pvHeader.style.transform = "translate3d(0, 0, 0) scale(1)";
      pvVisual.style.transform = "translate3d(0, 0, 0)";
      if (sourceVisualRect) {
        setProjectVisualSize(sourceVisualRect.width, sourceVisualRect.height);
      }
      setViewRect(rect);
      projectView.hidden = false;

      const initialHeaderRect = pvHeader?.getBoundingClientRect() || sourceHeaderRect;
      const initialVisualRect = pvVisual.getBoundingClientRect();
      restHeaderOffset = {
        x: sourceHeaderRect.left - initialHeaderRect.left,
        y: sourceHeaderRect.top - initialHeaderRect.top,
      };
      if (sourceVisualRect) {
        restVisOffset = {
          x: sourceVisualRect.left - initialVisualRect.left,
          y: sourceVisualRect.top - initialVisualRect.top,
        };
      }
      if (pvHeader) {
        pvHeader.style.transform = `translate3d(${restHeaderOffset.x}px, ${restHeaderOffset.y}px, 0) scale(1)`;
      }
      if (sourceVisualRect) {
        pvVisual.style.transform = `translate3d(${restVisOffset.x}px, ${restVisOffset.y}px, 0)`;
      }
      projectView.getBoundingClientRect();

      card.classList.add("is-expanded-source");
      projectView.classList.remove("no-transition");
      pvHeader?.classList.remove("no-transition");
      pvVisual.classList.remove("no-transition");
      document.body.classList.add("is-project-view-open");
      requestAnimationFrame(() => {
        if (activeCardEl !== card || projectView.classList.contains("is-collapsing")) return;
        projectView.classList.add("is-expanded");
        if (card.dataset.project === "lionos") {
          // Follow the actual reveal, including cancellation on a reduced-motion change.
          const reveal = projectContent.getAnimations().find(anim => anim.animationName === "lion-reveal");
          if (reveal) {
            setLionIntro(true, reveal);
            const unlock = () => {
              if (lionReveal === reveal) setLionIntro(false);
            };
            reveal.finished.then(unlock, unlock);
          }
        }
        if (projectView.classList.contains("is-script-view")) {
          if (!playIntroSeen) {
            playIntroSeen = true;
            runScriptIntro();
          }
        } else {
          clearScriptIntro();
          projectView.classList.remove("is-script-ready");
        }
        sizeExpandedVisual(card, sourceVisualRect);
      });
      projectTimer = setTimeout(() => {
        if (!projectView.contains(document.activeElement) && !fullImage.open) {
          pvCloseBtn.focus({ preventScroll: true });
        }
      }, EXPAND_MS);
    };

    function sizeExpandedVisual(card, sourceVisualRect) {
      if (sourceVisualRect) {
        const aspectRatio = sourceVisualRect.width / sourceVisualRect.height;
        const isMatte = projectView.classList.contains("is-matte-view");
        const isStage = projectView.classList.contains("is-stage-play-view");
        const maxTargetW = isStage ? 680 : window.innerWidth <= 900
          ? (isMatte ? 440 : 360)
          : (isMatte ? 640 : 460);
        const maxTargetH = isStage ? window.innerHeight * 0.6 : window.innerWidth <= 900
          ? (isMatte ? 390 : 310)
          : (isMatte ? 540 : 400);
        const maxWidth = Math.min(
          window.innerWidth * 0.84,
          maxTargetW,
          maxTargetH * aspectRatio
        );
        if (card.dataset.project === "noblecart-module") {
          pvVisual.style.width = "100%";
          pvVisual.style.height = "clamp(260px, 48vw, 520px)";
        } else if (card.dataset.project === "lionos") {
          // Use the unscaled title height to fit the eye above the fold.
          projectView.style.setProperty("--lion-title", pvHeader.offsetHeight + "px");
          pvVisual.style.width = "calc(var(--lion-height) * 800 / 440)";
          pvVisual.style.height = "var(--lion-height)";
        } else {
          setProjectVisualSize(maxWidth, maxWidth / aspectRatio);
        }
        const headerScale = window.innerWidth <= 900 ? 1.14 : 1.22;
        if (pvHeader) {
          pvHeader.style.transform = `translate3d(0, 0, 0) scale(${headerScale})`;
        }
        pvVisual.style.transform = "translate3d(0, 0, 0)";
      }
    }

    window.addEventListener("resize", () => {
      if (activeCardEl && projectView.classList.contains("is-expanded")) {
        sizeExpandedVisual(activeCardEl, activeCardEl.querySelector(".card-visual")?.getBoundingClientRect());
      }
    });

    const projectContent = projectView.querySelector(".project-view-content");
    let lionReveal = null;
    const setLionIntro = (playing, reveal = null) => {
      if (playing || lionReveal) projectView.scrollTop = 0;
      lionReveal = reveal;
      projectView.classList.toggle("lion-intro", playing);
      projectContent.inert = playing;
    };

    const closeProjectView = () => {
      if (!projectView || !activeCardEl || projectView.classList.contains("is-collapsing")) return;
      clearTimeout(projectTimer);
      clearTimeout(revealCardTimer);
      clearScriptIntro();
      projectView.inert = true;
      const isPlay = activeCardEl.dataset.project === "diogenes-alexander";
      if (!isPlay) projectView.classList.remove("is-script-ready");
      pvVisual.classList.remove("is-cover-out");
      const card = activeCardEl;
      const rect = card.getBoundingClientRect();
      const sourceVisualRect = card.querySelector(".card-visual")?.getBoundingClientRect();
      setLionIntro(false);
      storyObserver?.disconnect();
      projectView.querySelector("video")?.pause();
      const currentScroll = projectView.scrollTop;

      if (!isPlay && currentScroll > 0 && pvInner) {
        pvInner.classList.add("no-transition");
        pvInner.style.transform = `translate3d(0, ${-currentScroll}px, 0)`;
        projectView.scrollTop = 0;
        pvInner.getBoundingClientRect();
        pvInner.classList.remove("no-transition");
      }

      // Keep the current passage stationary while the original card contracts.
      if (isPlay) projectView.classList.toggle("play-scrolled", currentScroll > 0);
      projectView.classList.add("is-collapsing");
      setViewRect(rect);

      requestAnimationFrame(() => {
        if (!projectView.classList.contains("is-collapsing")) return;
        if (sourceVisualRect) {
          setProjectVisualSize(sourceVisualRect.width, sourceVisualRect.height);
        }
        if (pvHeader) {
          // The shrinking card centers its header naturally; carrying the opening
          // X offset into the reverse FLIP makes the title drift sideways.
          pvHeader.style.transform = `translate3d(0, ${restHeaderOffset.y}px, 0) scale(1)`;
        }
        pvVisual.style.transform = `translate3d(${restVisOffset.x}px, ${restVisOffset.y}px, 0)`;
        if (pvInner) pvInner.style.transform = "translate3d(0, 0, 0)";
        projectView.classList.remove("is-expanded");
      });

      revealCardTimer = setTimeout(() => {
        card.classList.remove("is-expanded-source");
        card.classList.add("is-returning-source");
      }, EXPAND_MS - (isPlay ? 260 : 140));
      projectTimer = setTimeout(() => {
        projectView.hidden = true;
        projectView.classList.remove("is-collapsing", "is-matte-view", "is-script-ready", "play-scrolled");
        card.classList.remove("is-expanded-source", "is-returning-source");
        pvVisual.style.width = "";
        pvVisual.style.height = "";
        pvVisual.style.transform = "";
        if (pvHeader) pvHeader.style.transform = "";
        if (pvInner) pvInner.style.transform = "";
        document.body.classList.remove("is-project-view-open");
        activeCardEl = null;
        restoreCardFocus(card);
      }, EXPAND_MS);
    };

    const cards = [...document.querySelectorAll(".showcase-grid [data-project]")];
    const concept = createConceptView(goUp, restoreCardFocus);
    let selectedCard = null;

    function restoreCardFocus(card) {
      const page = card.closest(".page-view");
      if (!selectedCard && page.id === `page-${activePageId}`) {
        page.inert = false;
        card.focus({ preventScroll: true });
      }
    }

    function navigate(route) {
      if (location.hash === "#" + route) return;
      history.pushState({ portfolioParent: location.hash }, "", "#" + route);
      syncRoute();
    }

    function goUp() {
      if (!activePageId) return;
      const parent = selectedCard ? "#" + activePageId : "";
      const previous = history.state?.portfolioParent;
      if (previous === parent || (!parent && previous === "#work")) {
        history.back();
      } else {
        // A direct link has no in-site history entry to return to.
        history.replaceState(null, "", location.pathname + location.search + parent);
        syncRoute();
      }
    }

    function syncRoute() { portfolio.route(); }

    ui.visit = (track, project) => {
      const page = [...pageViews].find(item => item.id === "page-" + track);
      const card = cards.find(item => page?.contains(item) && item.dataset.project === project);
      const zoomStep = history.state?.zoomStep;
      if (fullImage.open && (card !== selectedCard || zoomStep == null)) fullImage.close();
      selectedCard = card || null;
      const isConcept = card?.dataset.project === "game-concept";
      if (!isConcept) concept.close();
      if (!card || isConcept) closeProjectView();
      if (!page) return closePage();
      const entering = activePageId !== track;
      openPage(track);
      if (!card) return;
      if (entering) {
        // Measure a direct-linked card in its final position before expanding it.
        page.classList.add("is-open");
        page.getAnimations().forEach(animation => animation.finish());
      }
      const bounds = card.getBoundingClientRect();
      if (entering || bounds.bottom <= 0 || bounds.top >= window.innerHeight) {
        card.scrollIntoView({ block: "center", behavior: "instant" });
      }
      page.inert = true;
      if (isConcept) concept.open(card);
      else openProjectView(card);

      if (project === "noblecart-module" && zoomStep != null && !fullImage.open) {
        const tour = tours.get(document.getElementById(project + "-story"));
        const source = tour.tour.querySelectorAll(".nc-zoom img")[zoomStep];
        if (!source) return;
        tour.showStep(zoomStep);
        const enlarged = fullImage.querySelector("img");
        enlarged.src = source.currentSrc || source.src;
        enlarged.alt = source.alt;
        fullImage.showModal();
      }
    };

    cards.forEach(card => {
      const show = () => navigate(activePageId + "/" + card.dataset.project);
      card.addEventListener("click", show);
      card.addEventListener("keydown", event => {
        if (event.target === card && (event.key === "Enter" || event.key === " ")) {
          event.preventDefault();
          show();
        }
      });
    });
    pvCloseBtn.addEventListener("click", goUp);
    window.addEventListener("popstate", syncRoute);
    window.addEventListener("hashchange", syncRoute);
    syncRoute();

    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && activePageId) {
        e.preventDefault();
        if (!e.repeat) goUp();
        return;
      }

      if (selectedCard && e.key === "Tab") {
        const dialog = selectedCard.dataset.project === "game-concept"
          ? document.getElementById("concept-view")
          : projectView;
        const focusable = [...dialog.querySelectorAll("button:not([disabled]), a[href], summary, video[controls]")]
          .filter((element) => !element.closest("[inert]") && element.getClientRects().length);
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (!first) return;
        if (!dialog.contains(document.activeElement) || document.activeElement.id === "cv-scroll") {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        } else if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
        return;
      }

      if (e.key === "Escape") {
        if (choiceBoard.dataset.active) setTrack("");
      }
    });
  }

  // Wait for Turret Road font before sampling Lego bricks
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      buildLegoBricks();
    });
  } else {
    buildLegoBricks();
  }

  // ── Soft Procedural Retro Clouds on Canvas ───────────────────────────────
  const canvas = document.getElementById("cloud-canvas");
  const ctx = canvas.getContext("2d");
  let clouds = [];

  function initClouds() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    clouds = Array.from({ length: 18 }, (_, i) => ({
      x: (i / 18) * canvas.width * 1.2,
      y: Math.random() * canvas.height * 0.9,
      r: 90 + Math.random() * 170,
      speed: 0.12 + Math.random() * 0.22,
      alpha: 0.06 + Math.random() * 0.11,
    }));
  }

  function tick(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameTime) * 0.001));
    lastFrameTime = now;

    if (activePageId) {
      requestAnimationFrame(tick);
      return;
    }

    // Patch 2: Pause cloud redraws once #white-stage fully covers the sky
    if (currentWhitePhase < 0.995) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const frameScale = dt * 60;
      for (const c of clouds) {
        c.x += c.speed * frameScale;
        if (c.x - c.r > canvas.width) c.x = -c.r;

        const grad = ctx.createRadialGradient(c.x, c.y, c.r * 0.1, c.x, c.y, c.r);
        grad.addColorStop(0, `rgba(248, 247, 242, ${c.alpha})`);
        grad.addColorStop(0.55, `rgba(220, 236, 255, ${c.alpha * 0.45})`);
        grad.addColorStop(1, "rgba(255, 255, 255, 0)");

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Apple-style exponential damping on scroll progress (eliminates wheel-step judder)
    if (scrollDriven && !animRaf) {
      const diff = targetScrollProgress - smoothScrollProgress;
      const damp = 1 - Math.exp(-11.5 * dt);
      if (Math.abs(diff) > 0.00008) {
        smoothScrollProgress += diff * damp;
        currentT = clamp01(smoothScrollProgress / MORPH_END_SCROLL);
        postDriftT = clamp01((smoothScrollProgress - MORPH_END_SCROLL) / 0.44);
        renderMorph(currentT);
      } else if (smoothScrollProgress !== targetScrollProgress) {
        smoothScrollProgress = targetScrollProgress;
        currentT = clamp01(smoothScrollProgress / MORPH_END_SCROLL);
        postDriftT = clamp01((smoothScrollProgress - MORPH_END_SCROLL) / 0.44);
        renderMorph(currentT);
      } else if (currentT >= 0.96) {
        renderMorph(currentT);
      }
    } else if (currentT >= 0.96 && !animRaf) {
      renderMorph(currentT);
    }

    requestAnimationFrame(tick);
  }

  window.addEventListener("resize", () => {
    initClouds();
    updateScrollBounds();
    if (!animRaf) {
      scrollDriven = true;
      targetScrollProgress = clamp01(window.scrollY / cachedMaxScroll);
    }
  });
  initClouds();
  requestAnimationFrame(tick);

/* Game Concept: expanded long-form view.
   The card FLIPs (a clone grows from the card's rect to the full window), then
   swaps for the real scrollable view, whose hero is identical to the card. */
function createConceptView(goUp, restoreCardFocus) {

  var view = document.getElementById("concept-view");
  if (!view) return;

  var scroller = document.getElementById("cv-scroll");
  var bar = document.getElementById("cv-progress-bar");
  var closeBtns = view.querySelectorAll("[data-cv-close]");
  var requested = null;

  var DUR = 820;
  var EASE = "cubic-bezier(0.7, 0, 0.2, 1)";
  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  var sourceCard = null;
  var isOpen = false;
  var busy = false;
  var observer = null;

  function setViewportVars() {
    view.style.setProperty("--cv-vh", window.innerHeight + "px");
  }

  function makeClone(card, rect) {
    var c = card.cloneNode(true);
    c.removeAttribute("role");
    c.removeAttribute("tabindex");
    c.removeAttribute("data-project");
    c.removeAttribute("aria-label");
    c.setAttribute("aria-hidden", "true");
    c.classList.add("cv-flip");
    var s = c.style;
    s.position = "fixed";
    s.margin = "0";
    s.minHeight = "0";
    s.zIndex = "190";
    s.pointerEvents = "none";
    s.visibility = "visible";
    s.transition = "none";
    s.top = rect.top + "px";
    s.left = rect.left + "px";
    s.width = rect.width + "px";
    s.height = rect.height + "px";
    return c;
  }

  function flipTo(clone, rect, radius, shadow, borderColor, done) {
    var s = clone.style;
    s.transition = [
      "top " + DUR + "ms " + EASE,
      "left " + DUR + "ms " + EASE,
      "width " + DUR + "ms " + EASE,
      "height " + DUR + "ms " + EASE,
      "border-radius " + DUR + "ms " + EASE,
      "box-shadow " + DUR + "ms ease",
      "border-color " + DUR + "ms ease"
    ].join(", ");
    s.top = rect.top + "px";
    s.left = rect.left + "px";
    s.width = rect.width + "px";
    s.height = rect.height + "px";
    s.borderRadius = radius;
    s.boxShadow = shadow;
    s.borderColor = borderColor;
    window.setTimeout(done, DUR + 60);
  }

  function setupReveals() {
    var items = view.querySelectorAll(".cv-reveal");
    if (reduce || !("IntersectionObserver" in window)) {
      items.forEach(function (el) { el.classList.add("is-in"); });
      return;
    }
    observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) {
          en.target.classList.add("is-in");
          observer.unobserve(en.target);
        }
      });
    }, { root: scroller, threshold: 0.18, rootMargin: "0px 0px -6% 0px" });
    items.forEach(function (el) {
      el.classList.remove("is-in");
      observer.observe(el);
    });
  }

  function teardownReveals() {
    if (observer) { observer.disconnect(); observer = null; }
  }

  function onScroll() {
    var max = scroller.scrollHeight - scroller.clientHeight;
    var p = max > 0 ? scroller.scrollTop / max : 0;
    bar.style.transform = "scaleX(" + Math.min(1, Math.max(0, p)) + ")";
  }

  function finishOpen(clone) {
    view.classList.add("is-open");
    if (clone && clone.parentNode) clone.parentNode.removeChild(clone);
    isOpen = true;
    busy = false;
    if (!requested) return close();
    view.inert = false;
    scroller.focus({ preventScroll: true });
  }

  function open(card) {
    if (busy || isOpen) return;
    busy = true;
    sourceCard = card;
    view.inert = false;

    setViewportVars();
    scroller.scrollTop = 0;
    onScroll();
    setupReveals();

    document.body.classList.add("is-concept-open");
    view.hidden = false;

    if (reduce) {
      card.style.visibility = "hidden";
      finishOpen(null);
      return;
    }

    var from = card.getBoundingClientRect();
    var clone = makeClone(card, from);
    document.body.appendChild(clone);
    card.style.visibility = "hidden";
    clone.getBoundingClientRect();

    window.requestAnimationFrame(function () {
      clone.classList.add("is-flipping");
      flipTo(
        clone,
        { top: 0, left: 0, width: window.innerWidth, height: window.innerHeight },
        "0px",
        "0 0 0 rgba(0,0,0,0)",
        "transparent",
        function () { finishOpen(clone); }
      );
    });
  }

  function finishClose(clone) {
    if (clone && clone.parentNode) clone.parentNode.removeChild(clone);
    if (sourceCard) sourceCard.style.visibility = "";
    view.hidden = true;
    teardownReveals();
    document.body.classList.remove("is-concept-open");
    isOpen = false;
    busy = false;
    if (requested) open(requested);
    else restoreCardFocus(sourceCard);
  }

  function close() {
    if (!isOpen || busy || !sourceCard) return;
    busy = true;

    if (reduce) {
      view.classList.remove("is-open");
      finishClose(null);
      return;
    }

    var to = sourceCard.getBoundingClientRect();
    var radius = getComputedStyle(sourceCard).borderRadius;
    var restShadow = getComputedStyle(sourceCard).boxShadow;
    var restBorder = getComputedStyle(sourceCard).borderTopColor;
    var clone = makeClone(sourceCard, {
      top: 0, left: 0, width: window.innerWidth, height: window.innerHeight
    });
    clone.style.borderRadius = "0px";
    clone.style.boxShadow = "0 0 0 rgba(0,0,0,0)";
    clone.style.borderColor = "transparent";
    clone.classList.add("is-flipping");
    document.body.appendChild(clone);

    view.classList.remove("is-open");
    scroller.scrollTop = 0;
    clone.getBoundingClientRect();

    window.requestAnimationFrame(function () {
      clone.classList.remove("is-flipping");
      clone.classList.add("is-closing");
      flipTo(clone, to, radius, restShadow, restBorder, function () {
        finishClose(clone);
      });
    });
  }

  closeBtns.forEach(button => button.addEventListener("click", goUp));
  scroller.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", function () { if (isOpen) setViewportVars(); });
  return {
    open(card) {
      requested = card;
      open(card);
    },
    close() {
      requested = null;
      view.inert = true;
      close();
    }
  };
}
})();
