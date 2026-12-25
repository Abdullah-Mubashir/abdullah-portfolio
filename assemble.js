(() => {
  const board = document.getElementById("choice-board");
  if (!board || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  const RED = "#b00000";
  const YELLOW = "#f7ae40";
  const CHARCOAL = "#282828";

  board.classList.add("cb-pending");
  board.inert = true;
  board.setAttribute("aria-busy", "true");

  const frame = document.createElement("div");
  frame.className = "cb-blueprint-frame";
  frame.setAttribute("aria-hidden", "true");
  const canvas = document.createElement("canvas");
  canvas.className = "cb-build-canvas";
  canvas.setAttribute("aria-hidden", "true");
  board.prepend(frame);
  board.prepend(canvas);

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    board.classList.remove("cb-pending");
    board.inert = false;
    board.setAttribute("aria-busy", "false");
    return;
  }

  const setCanvasSize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, board.clientWidth);
    const height = Math.max(1, board.clientHeight);
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    return { width, height };
  };

  const colors = [RED, YELLOW, CHARCOAL];
  portfolio.ui.tile = (x, y, width, height, alpha, color) => {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = colors[color];
    ctx.fillRect(x, y, width, height);
  };

  let playhead = 0;
  let entering = false;
  let animationId = 0;
  let previousTime = 0;
  let grid;

  const draw = (now) => {
    const delta = Math.max(0, now - previousTime);
    previousTime = now;
    playhead = portfolio.wasm.advance(playhead, delta, entering);
    ctx.clearRect(0, 0, grid.width, grid.height);
    const flags = portfolio.wasm.draw_board(grid.width, grid.height, playhead, entering);
    ctx.globalAlpha = 1;
    board.classList.toggle("cb-content-in", Boolean(flags & 1));

    if (!(flags & 2)) {
      animationId = requestAnimationFrame(draw);
      return;
    }

    animationId = 0;
    canvas.classList.remove("is-active");
    board.classList.remove("cb-building");
    board.classList.toggle("cb-pending", !entering);
    board.inert = !entering;
    board.setAttribute("aria-busy", "false");
    if (entering) board.dispatchEvent(new Event("boardready"));
  };

  const showBoard = (visible) => {
    if (visible === entering) return;
    entering = visible;
    board.inert = true;
    board.setAttribute("aria-busy", "true");
    board.classList.toggle("cb-building", entering);
    if (!entering) board.classList.remove("cb-content-in");

    if (animationId) return;
    grid = setCanvasSize();
    if (!entering) {
      // Cover the solid background before switching to the tile layer.
      ctx.fillStyle = RED;
      ctx.fillRect(0, 0, grid.width, grid.height);
    }
    canvas.classList.add("is-active");
    board.classList.add("cb-pending");
    previousTime = performance.now();
    animationId = requestAnimationFrame(draw);
  };

  let wasPageOpen = document.body.classList.contains("is-page-open");
  let returnTimer = 0;
  const syncVisibility = () => {
    if (wasPageOpen || returnTimer) return;
    const rect = board.getBoundingClientRect();
    const overlap = Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0);
    const visible = overlap / Math.min(rect.height, window.innerHeight);
    showBoard(Boolean(portfolio.wasm.board_visible(visible, entering)));
  };

  const pageObserver = new MutationObserver(() => {
    const pageOpen = document.body.classList.contains("is-page-open");
    if (pageOpen === wasPageOpen) return;
    wasPageOpen = pageOpen;
    clearTimeout(returnTimer);

    if (pageOpen) {
      showBoard(false);
    } else {
      returnTimer = window.setTimeout(() => {
        returnTimer = 0;
        syncVisibility();
      }, 180);
    }
  });
  pageObserver.observe(document.body, { attributes: true, attributeFilter: ["class"] });

  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(syncVisibility, { threshold: [0, 0.5, 0.6, 1] });
    observer.observe(board);
  } else {
    window.addEventListener("scroll", syncVisibility, { passive: true });
    syncVisibility();
  }
})();
