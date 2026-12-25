// The inspector uses isolated copies of the actual card DOM. Its only shared
// state with the portfolio is the projection function in the WASM instance.
(() => {
  const modal = document.getElementById("inspector");
  const find = selector => modal.querySelector(selector);
  const stage = find(".ix-stage");
  const scene = find(".ix-scene");
  const range = find("input");
  const picker = find("select");
  const editor = find("textarea");
  const notice = find(".ix-notice");
  const tabs = [...modal.querySelectorAll(".ix-tabs button")];
  const sources = [...document.querySelectorAll("#choice-board, .showcase-grid [data-project]")];
  const labels = ["Choice board", ...sources.slice(1).map(card =>
    card.getAttribute("aria-label").replace(/^Open | project$/g, ""))];
  labels.forEach((label, i) => picker.add(new Option(label, i)));

  let yaw, pitch, width, height, layers, selected, drag;
  let frame = 0;
  const time = find(".ix-lab input");
  const play = find(".ix-play");
  const lab = find(".ix-lab");
  const hero = document.getElementById("morph-layer");
  const ns = "http://www.w3.org/2000/svg";
  let pieces = [], playback = 0;
  const labOption = new Option("Intro animation", "intro");
  picker.add(labOption);
  const edits = new Map();
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

  // Drafting marks use the very same projected corners as the DOM planes.
  const paper = find(".ix-guides");
  const pen = paper.getContext("2d");
  const number = n => String(n).padStart(2, "0");
  let markers = [];
  function draft(spread) {
    const w = stage.clientWidth, h = stage.clientHeight;
    const dpr = Math.min(devicePixelRatio, 2);
    if (paper.width !== Math.round(w*dpr) || paper.height !== Math.round(h*dpr)) {
      paper.width = Math.round(w*dpr);
      paper.height = Math.round(h*dpr);
    }
    pen.setTransform(dpr, 0, 0, dpr, 0, 0);
    pen.clearRect(0, 0, w, h);
    pen.font = '11px "Space Mono", monospace';
    pen.textAlign = "center";
    pen.textBaseline = "middle";
    const line = ([x,y], [u,v], color) => {
      pen.strokeStyle = color;
      pen.beginPath(); pen.moveTo(x,y); pen.lineTo(u,v); pen.stroke();
    };
    const ink = "#9ceaff", white = "#e9faff", gold = "#ffdb76", blue = "#072d5b";
    const corners = layers.map(({matrix:m}) =>
      [[-1,-1],[1,-1],[1,1],[-1,1]].map(([i,j]) => {
        const x = i * width/2, y = j * height/2;
        const k = m[3]*x + m[7]*y + m[15];
        return [w/2 + (m[0]*x + m[4]*y + m[12])/k, h/2 + (m[1]*x + m[5]*y + m[13])/k];
      }));
    function dimension(a,b,value) {
      const dx = b[0]-a[0], dy = b[1]-a[1], length = Math.hypot(dx,dy);
      if (length < 78) return;
      pen.save();
      pen.translate(...a);
      const angle = Math.atan2(dy,dx);
      pen.rotate(angle);
      line([0,-21],[length,-21],ink);
      for (const x of [0,length]) {
        line([x,-4],[x,-28],ink);
        line([x-3,-18],[x+3,-24],white);
      }
      pen.translate(length/2,-21);
      if (Math.abs(angle)>Math.PI/2) pen.rotate(Math.PI);
      pen.fillStyle = blue;
      pen.fillRect(-30,-8,60,16);
      pen.fillStyle = white;
      pen.fillText(value+" px",0,0);
      pen.restore();
    }
    const front = corners.at(-1);
    dimension(front[0],front[1],width);
    dimension(front[1],front[2],height);
    pen.setLineDash([4,5]);
    front.forEach((p,i) => line(p,corners[0][i],"#8cdaed99"));
    pen.setLineDash([]);
    markers = [];
    // If the sheets nearly coincide, keep only the selected callout.
    const crowded = corners.slice(1).some((points,i) => {
      const [x,y] = corners[i][3];
      return Math.hypot(x-points[3][0], y-points[3][1]) < 26;
    });
    corners.forEach((points,i) => {
      const active = layers[i] === selected;
      const color = active ? gold : ink;
      if (spread || i === corners.length-1) {
        points.forEach(([x,y]) => {
          line([x-4,y],[x+4,y],color);
          line([x,y-4],[x,y+4],color);
        });
      }
      if (!selected || !spread || (crowded && !active)) return;
      const [x,y] = points[3];
      const at = [x-18,y+16];
      line([x,y],at,color);
      pen.fillStyle = active ? gold : blue;
      pen.strokeStyle = color;
      pen.beginPath(); pen.arc(...at,11,0,Math.PI*2); pen.fill(); pen.stroke();
      pen.fillStyle = active ? blue : white;
      pen.fillText(number(i+1),...at);
      markers.push({at,layer:layers[i]});
    });
    // Orientation indicator follows the camera rather than the page scroll.
    if (w>480 && h>320) {
      const m = layers[0].matrix;
      const unit = 25/Math.hypot(m[0],m[4],m[8]);
      const origin = [42,46];
      ["X","Y","Z"].forEach((axis,i) => {
        const x = unit*m[i*4], y = unit*m[i*4+1];
        if (Math.hypot(x,y)<7) return;
        const color = [white,ink,gold][i];
        line(origin,[42+x,46+y],color);
        pen.fillStyle = color;
        pen.fillText(axis,42+x*1.36,46+y*1.36);
      });
    }
  }

  portfolio.ui.sheet = (index, matrix) => {
    layers[index].matrix = matrix.slice();
    layers[index].plane.style.transform = "matrix3d(" + matrix.join(",") + ") translate(-50%, -50%)";
  };

  // One reversible timeline drives the drawing frame and the WASM camera.
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let progress = 1, closing = false, lastTick = 0;
  const phase = (start, end) => {
    const t = clamp((progress - start) / (end - start), 0, 1);
    return t * t * (3 - 2 * t);
  };
  function animateFrame() {
    const x = 49.9 * (1 - phase(0, .21));
    const y = 49.8 * (1 - phase(.16, .52));
    modal.style.setProperty("--frame-inset", `${y}% ${x}%`);
    modal.style.setProperty("--trace", 1 - phase(.25, .56));
    modal.style.setProperty("--labels", phase(.32, .63));
    modal.style.setProperty("--controls", phase(.43, .76));
    modal.style.setProperty("--sweep", phase(.29, .92));
    modal.style.setProperty("--paper", phase(.65, .98));
    modal.style.setProperty("--shade", phase(0, .38));
  }

  function draw(now) {
    frame = 0;
    if (!modal.open) return;
    if (closing || progress < 1) {
      const delta = Math.max(0, now - lastTick);
      lastTick = now;
      progress = reduced.matches ? (closing ? 0 : 1) :
        clamp(progress + delta / (closing ? -640 : 1080), 0, 1);
      if (closing && progress === 0) {
        modal.close();
        return;
      }
      if (!closing && progress === 1) finishEntry();
      else {
        animateFrame();
        schedule();
      }
    }
    const spread = range.valueAsNumber * phase(.44, 1);
    const turn = phase(.28, .86);
    portfolio.wasm.inspect_scene(Math.max(1,stage.clientWidth-64), Math.max(1,stage.clientHeight-60), width, height,
      layers.length, spread / 100, yaw * turn, pitch * turn);
    draft(spread);
    find(".ix-sheet span").textContent = number(picker.selectedIndex+1) + " / " + number(picker.length);
    find(".ix-range output").value = Math.round(spread) + "%";
    find(".ix-status output").value = "YAW " + Math.round(yaw * turn) + "°   PITCH " + Math.round(pitch * turn) + "°";
    scene.classList.toggle("ix-flat", range.valueAsNumber === 0);
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(draw);
  }

  function reset(front = false) {
    const narrow = stage.clientWidth < 480;
    yaw = front ? 0 : narrow ? 38 : 43;
    pitch = front ? 0 : narrow ? 16 : 26;
    range.value = front ? 0 : narrow ? 85 : 70;
    schedule();
  }

  // Parse declarations as data. Only local, visual longhands are applied.
  const allowed = new Set(("color background-color opacity font-size font-weight letter-spacing " +
    "line-height text-transform text-align border-radius border-color border-width border-style " +
    "padding margin transform scale rotate translate").split(" "));
  function apply(layer, css) {
    const rejected = [];
    const accepted = [];
    for (const declaration of css.split(";")) {
      if (!declaration.trim()) continue;
      const colon = declaration.indexOf(":");
      const key = declaration.slice(0, colon).trim().toLowerCase();
      const value = declaration.slice(colon + 1).trim();
      if (colon < 1 || !allowed.has(key) || !CSS.supports(key, value)) {
        rejected.push(key || declaration);
      } else accepted.push([key, value]);
    }
    layer.nodes.forEach((node, i) => {
      node.style.cssText = layer.initial[i];
      for (const [key, value] of accepted) node.style.setProperty(key, value, "important");
    });
    return rejected.length ? "Skipped unsupported CSS. Try color, opacity or scale." : "";
  }
  function selectLayer(layer) {
    selected = layer;
    schedule();
    for (const l of layers) {
      l.button.setAttribute("aria-pressed", String(l === layer));
      l.plane.classList.toggle("ix-selected", l === layer);
    }
    editor.value = edits.get(layer.key) || "";
    notice.textContent = apply(layer, editor.value);
    const node = layer.nodes[0];
    const markup = layer.original.cloneNode(true);
    markup.querySelectorAll("[id]").forEach(el => el.removeAttribute("id"));
    find(".ix-markup").textContent = markup.outerHTML.trim().replace(/^ {6}/gm, "");
    find(".ix-info").textContent = layer.selector + "  ·  " + node.offsetWidth + " × " + node.offsetHeight + " px";
    editor.placeholder = layer.base ? "background-color: #184056;\nborder-radius: 40px;" :
      "color: #ffc85c;\nscale: 1.15;";
  }

  function build() {
    if (!modal.open) return;
    if (picker.value === "intro") return buildHero();
    pieces = [];
    const source = sources[picker.selectedIndex];
    const board = source === sources[0];
    const old = selected?.selector;
    const model = source.cloneNode(true);
    model.removeAttribute("id");
    model.classList.remove("cb-building","cb-pending","cb-content-in");
    model.querySelectorAll("canvas,.cb-blueprint-frame").forEach(n => n.remove());
    const measure = document.createElement("div");
    measure.className = board ? "ix-measure" : "ix-measure showcase-grid";
    measure.inert = true;
    measure.append(model);
    modal.append(measure);
    if (board) {
      model.style.width = source.clientWidth + "px";
      model.style.height = source.clientHeight + "px";
    }
    width = model.offsetWidth;
    height = model.offsetHeight;
    const groups = board ? [
      ["Surface", ".choice-board"], ["Divider", ".choice-divider"],
      ["Index", ".choice-index"], ["Titles", ".choice-label"],
      ["Controls", ".choice-option.is-active .choice-confirm"]
    ] : [
      ["Surface", ".recessed-card"], ["Art", ".card-visual"],
      ["Label", ".card-subtitle"], ["Title", ".card-title"], ["Action", ".card-footer"]
    ];
    scene.replaceChildren();
    find(".ix-layers").replaceChildren();
    layers = [];
    for (const [label, selector] of groups) {
      const base = !layers.length;
      const original = base ? model : model.querySelector(selector);
      if (!original || original.getClientRects().length === 0) continue;
      const plane = document.createElement("div");
      plane.className = "ix-plane";
      plane.style.width = width + "px";
      plane.style.height = height + "px";
      const copy = model.cloneNode(true);
      const nodes = base ? [copy] : [...copy.querySelectorAll(selector)];
      copy.classList.add(base ? "ix-base" : "ix-glass");
      nodes.forEach(n => n.classList.add("ix-visible"));
      plane.append(copy);
      scene.append(plane);
      const button = document.createElement("button");
      button.dataset.index = number(layers.length + 1);
      button.textContent = label;
      const dimensions = document.createElement("span");
      dimensions.textContent = original.offsetWidth + " × " + original.offsetHeight;
      button.append(dimensions);
      find(".ix-layers").append(button);
      const key = picker.value + selector;
      const layer = {key, base, selector, original, plane, nodes, button, initial:nodes.map(n => n.style.cssText)};
      layers.push(layer);
      button.onclick = () => selectLayer(layer);
      apply(layer, edits.get(key) || "");
    }
    measure.remove();
    selectLayer(layers.find(l => l.selector === old) || layers.find(l => l.selector === ".choice-label") || layers[0]);
    schedule();
  }

  editor.oninput = () => {
    edits.set(selected.key, editor.value);
    notice.textContent = apply(selected, editor.value);
    const el = selected.nodes[0];
    selected.button.querySelector("span").textContent = el.offsetWidth + " × " + el.offsetHeight;
    find(".ix-info").textContent = selected.selector + "  ·  " + el.offsetWidth + " × " + el.offsetHeight + " px";
  };
  find(".ix-clear").onclick = () => { editor.value = ""; editor.oninput(); };
  find(".ix-copy").onclick = async () => {
    if (apply(selected, editor.value)) {
      notice.textContent = "Remove unsupported declarations before copying.";
      return;
    }
    const css = selected.selector + " {\n  " + editor.value.trim() + "\n}";
    if (!editor.value.trim()) { notice.textContent = "Enter a declaration first."; return; }
    try {
      await navigator.clipboard.writeText(css);
      notice.textContent = "CSS copied";
    } catch {
      editor.select();
      notice.textContent = "Use your keyboard to copy the selection.";
    }
  };
  function stop() {
    cancelAnimationFrame(playback);
    playback = 0;
    play.textContent = "Play";
  }

  function preview() {
    if (!pieces.length || !modal.open) return;
    portfolio.ui.previewFrame(pieces, time.valueAsNumber / 100);
    find(".ix-lab output").value = time.value + "%";
    const sample = pieces[Math.floor(pieces.length / 2)];
    find(".ix-lab pre").textContent = pieces.length + " SVG rectangles · 5 layers\n\nSample rectangle\n" + sample.outerHTML;
  }

  function buildHero() {
    width = 1200;
    height = 675;
    selected = null;
    scene.replaceChildren();
    layers = Array.from({length:5}, () => {
      const plane = document.createElement("div");
      plane.className = "ix-plane ix-bricks";
      plane.style.width = width + "px";
      plane.style.height = height + "px";
      const svg = document.createElementNS(ns, "svg");
      svg.setAttribute("viewBox", "0 0 1200 675");
      plane.append(svg);
      scene.append(plane);
      return {plane,svg};
    });
    pieces = [...hero.querySelectorAll("rect[data-column]")].map(rect => {
      const piece = rect.cloneNode(false);
      layers[rect.dataset.column].svg.append(piece);
      return piece;
    });
    preview();
    schedule();
  }
  document.fonts.ready.then(() => {
    if (modal.open && picker.value === "intro") buildHero();
  });
  time.oninput = () => { stop(); preview(); };
  play.onclick = () => {
    if (playback) return stop();
    if (time.valueAsNumber === 100) time.value = 0;
    const start = performance.now() - time.valueAsNumber * 40;
    play.textContent = "Pause";
    const animate = now => {
      time.value = Math.round((now - start) / 40);
      preview();
      if (time.valueAsNumber >= 100) stop();
      else playback = requestAnimationFrame(animate);
    };
    playback = requestAnimationFrame(animate);
  };
  find(".ix-export").onclick = () => {
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 1200 675");
    const backdrop = document.createElementNS(ns, "rect");
    backdrop.setAttribute("width","1200");
    backdrop.setAttribute("height","675");
    backdrop.setAttribute("fill","#2768b5");
    svg.append(backdrop, ...pieces.map(el => el.cloneNode(false)));
    saveFile("abdullah-frame-" + time.value + ".svg", new XMLSerializer().serializeToString(svg), "image/svg+xml");
  };
  function saveFile(name, contents, type) {
    const link = document.createElement("a");
    link.download = name;
    link.href = URL.createObjectURL(new Blob([contents], {type}));
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  }
  find(".ix-download").onclick = () => saveFile("inspect.rs", find(".ix-source pre").textContent, "text/plain");

  let lastCard = "0";
  function showTab(index) {
    stop();
    tabs.forEach((tab,i) => tab.setAttribute("aria-pressed", String(i === index)));
    find(".ix-inspect").hidden = index !== 0;
    lab.hidden = index !== 1;
    find(".ix-source").hidden = index !== 2;
    if (index === 1) picker.value = "intro";
    if (index === 0 && picker.value === "intro") picker.value = lastCard;
    if (picker.value !== "intro") lastCard = picker.value;
    build();
  }
  tabs.forEach((tab, index) => tab.onclick = () => showTab(index));
  function rotate(x, y) {
    yaw = clamp(x, -78, 78);
    pitch = clamp(y, -68, 68);
    schedule();
  }
  stage.onpointerdown = event => {
    const bounds = stage.getBoundingClientRect();
    const hit = markers.find(({at:[x,y]}) => Math.hypot(event.clientX-bounds.left-x,event.clientY-bounds.top-y)<15);
    if (hit && !find(".ix-inspect").hidden) {
      selectLayer(hit.layer);
      return;
    }
    stage.setPointerCapture(event.pointerId);
    drag = {x:event.clientX, y:event.clientY, yaw, pitch};
  };
  stage.onpointermove = event => {
    if (drag) rotate(drag.yaw + (event.clientX - drag.x)*0.4, drag.pitch - (event.clientY - drag.y)*0.4);
  };
  stage.onlostpointercapture = () => { drag = null; };
  stage.onkeydown = event => {
    const axis = {ArrowLeft:[-5,0],ArrowRight:[5,0],ArrowUp:[0,5],ArrowDown:[0,-5]}[event.key];
    if (axis) { event.preventDefault(); rotate(yaw + axis[0], pitch + axis[1]); }
  };
  picker.onchange = () => showTab(picker.value === "intro" ? 1 : 0);
  range.oninput = schedule;
  find(".ix-fit").onclick = () => reset(true);
  find(".ix-reset").onclick = () => { stop(); time.value = 38; edits.clear(); reset(); build(); };
  function finishEntry() {
    progress = 1;
    modal.classList.remove("ix-tracing");
    modal.style.removeProperty("--frame-inset");
  }
  function closeInspector() {
    if (!modal.open || closing) return;
    stop();
    drag = null;
    if (reduced.matches || progress === 0) {
      modal.close();
      return;
    }
    closing = true;
    lastTick = performance.now();
    modal.classList.add("ix-tracing", "ix-closing");
    animateFrame();
    schedule();
  }
  // Accept input immediately, even when the blueprint is still unfolding.
  function takeControl(event) {
    if (closing || progress === 1 || event.target.closest(".ix-close") || event.key === "Escape") return;
    finishEntry();
    schedule();
  }
  modal.addEventListener("pointerdown", takeControl, true);
  modal.addEventListener("keydown", takeControl, true);
  modal.addEventListener("cancel", event => {
    event.preventDefault();
    closeInspector();
  });
  document.querySelector(".ix-open").onclick = () => {
    picker.value = lastCard = "0";
    time.value = 38;
    closing = false;
    modal.classList.remove("ix-closing");
    finishEntry();
    if (!reduced.matches) {
      progress = 0;
      modal.classList.add("ix-tracing");
      animateFrame();
    }
    modal.showModal();
    reset();
    showTab(0);
    modal.scrollTop = 0;
    find(".ix-panel").scrollTop = 0;
    lastTick = performance.now();
  };
  modal.addEventListener("keydown", event => event.stopPropagation());
  modal.onclose = () => {
    if (modal.open) return;
    closing = false;
    modal.classList.remove("ix-closing");
    finishEntry();
    scene.replaceChildren();
    stop();
    pieces = [];
    layers = [];
    selected = null;
    edits.clear();
  };
  find(".ix-close").onclick = closeInspector;
  window.addEventListener("resize", build);
  window.addEventListener("hashchange", () => { if (modal.open) modal.close(); });
  new ResizeObserver(schedule).observe(stage);
})();
