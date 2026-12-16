// Recolors the page from one picked color. Every shade keeps its original
// brightness, so white text stays as readable as it is on scarlet.
(() => {
  "use strict";
  const KEY = "degree-planner-color";
  const root = document.documentElement;
  const NAMES = ["main", "ink", "ink-dark", "tint", "tint-dark", "header", "header-hover", "sky", "sky-low", "deep", "left", "ground", "pale", "path",
    "sun", "cloud", "far", "leaf-far", "leaf", "trunk", "wall", "shade", "roof", "edge", "door"];
  const PRESETS = [["Scarlet", null], ["Orange", 48], ["Green", 150], ["Teal", 200], ["Blue", 258], ["Purple", 305], ["Pink", 355], ["Gray", "gray"]];
  const OTHERS = ["plum", "teal", "gold", "blue"];

  // ---------- Color math (OKLCH) ----------
  const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const fromLinear = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
  const parse = (hex) => [1, 3, 5].map((i) => toLinear(parseInt(hex.slice(i, i + 2), 16) / 255));
  const light = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  function toLch([r, g, b]) {
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
    const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
    return { l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, c: Math.hypot(a, bb), h: (Math.atan2(bb, a) * 180) / Math.PI };
  }
  function toRgb(L, c, h) {
    const a = c * Math.cos((h * Math.PI) / 180);
    const b = c * Math.sin((h * Math.PI) / 180);
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  }
  // Fades the color until a screen can show it.
  function fit(L, c, h) {
    for (let i = 0; i < 40; i++, c *= 0.94) {
      const rgb = toRgb(L, c, h);
      if (rgb.every((v) => v >= -0.0005 && v <= 1.0005)) return rgb;
    }
    return toRgb(L, 0, h);
  }
  function shade(target, c, h) {
    let lo = 0, hi = 1, rgb;
    for (let i = 0; i < 18; i++) {
      const mid = (lo + hi) / 2;
      rgb = fit(mid, c, h);
      if (light(rgb) < target) lo = mid; else hi = mid;
    }
    return `#${rgb.map((v) => Math.round(fromLinear(Math.min(1, Math.max(0, v))) * 255).toString(16).padStart(2, "0")).join("")}`;
  }

  // ---------- Applying a color ----------
  const css = getComputedStyle(root);
  const read = (name) => parse(css.getPropertyValue(name).trim());
  const BASE = Object.fromEntries(NAMES.map((n) => { const rgb = read(`--k-${n}`); return [n, { ...toLch(rgb), y: light(rgb) }]; }));
  const otherHues = Object.fromEntries(OTHERS.map((n) => [n, toLch(read(`--c-${n}`)).h]));
  const HOME = { h: (BASE.main.h + 360) % 360, k: 1 };
  const gap = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
  const mix = (name, p) => shade(BASE[name].y, BASE[name].c * p.k, BASE[name].h + p.h - HOME.h);

  let pick = null;
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    if (Number.isFinite(saved?.h) && Number.isFinite(saved?.k)) pick = saved;
  } catch { /* A damaged save falls back to scarlet. */ }

  function apply() {
    for (const n of NAMES) pick ? root.style.setProperty(`--k-${n}`, mix(n, pick)) : root.style.removeProperty(`--k-${n}`);
    // If the new color looks like another class color, that one becomes scarlet so they stay easy to tell apart.
    for (const n of OTHERS) {
      const same = pick && pick.k > 0.25 && gap(pick.h, otherHues[n]) < 32;
      same ? root.style.setProperty(`--c-${n}`, "#ba0c2f") : root.style.removeProperty(`--c-${n}`);
      same ? root.style.setProperty(`--t-${n}`, "var(--t-spare)") : root.style.removeProperty(`--t-${n}`);
    }
  }
  apply();

  // ---------- The color wheel ----------
  addEventListener("DOMContentLoaded", () => {
    const wheel = document.getElementById("wheel");
    const knob = wheel.firstElementChild;
    const swatches = document.getElementById("swatches");
    const bright = (h, c = 0.2) => shade(0.32, c, h);
    wheel.style.background = `radial-gradient(closest-side, ${bright(0, 0)}, transparent 96%), conic-gradient(from 90deg, ${Array.from({ length: 37 }, (_, i) => bright(i * 10)).join(", ")})`;

    const choice = (v) => (v === null ? null : v === "gray" ? { h: HOME.h, k: 0 } : { h: v, k: 1 });
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    for (const [name, v] of PRESETS) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = name;
      b.style.setProperty("--s", mix("main", choice(v) ?? HOME));
      b.addEventListener("click", () => set(choice(v)));
      b.same = () => same(pick, choice(v));
      swatches.append(b);
    }

    function show() {
      const p = pick ?? HOME;
      const a = (p.h * Math.PI) / 180;
      knob.style.left = `${50 + 46 * p.k * Math.cos(a)}%`;
      knob.style.top = `${50 + 46 * p.k * Math.sin(a)}%`;
      const near = PRESETS.filter((x) => typeof x[1] === "number").concat([["Scarlet", HOME.h]]).sort((x, y) => gap(p.h, x[1]) - gap(p.h, y[1]))[0][0];
      wheel.setAttribute("aria-valuenow", Math.round(p.h));
      wheel.setAttribute("aria-valuetext", p.k < 0.1 ? "Gray" : `${near}, ${Math.round(p.k * 100)}% strength`);
      for (const b of swatches.children) b.setAttribute("aria-pressed", String(b.same()));
    }
    function set(p) {
      pick = p;
      apply();
      show();
      try { p ? localStorage.setItem(KEY, JSON.stringify(p)) : localStorage.removeItem(KEY); } catch { /* The color still works until the page closes. */ }
    }
    function fromPointer(e) {
      const r = wheel.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - 0.5;
      const y = (e.clientY - r.top) / r.height - 0.5;
      set({ h: Math.round((Math.atan2(y, x) * 180) / Math.PI + 360) % 360, k: Math.min(1, Math.round((Math.hypot(x, y) / 0.46) * 100) / 100) });
    }
    wheel.addEventListener("pointerdown", (e) => { wheel.setPointerCapture(e.pointerId); fromPointer(e); });
    wheel.addEventListener("pointermove", (e) => { if (wheel.hasPointerCapture(e.pointerId)) fromPointer(e); });
    wheel.addEventListener("keydown", (e) => {
      const step = { ArrowRight: [6, 0], ArrowLeft: [-6, 0], ArrowUp: [0, 0.1], ArrowDown: [0, -0.1] }[e.key];
      if (!step) return;
      e.preventDefault();
      const p = pick ?? HOME;
      set({ h: (p.h + step[0] + 360) % 360, k: Math.min(1, Math.max(0, p.k + step[1])) });
    });
    show();
  });
})();
