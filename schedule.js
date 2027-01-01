// Reads a picture of a weekly class schedule, or text copied from one, inside the browser. Nothing is uploaded or kept.
// It doesn't read words freely. It compares each box with the sections Ohio State really offers, and leaves out any box it isn't sure about.
window.SCHEDULE_READER = (() => {
  "use strict";
  class ScheduleError extends Error {}
  const WEEK = "MTWRFSU";
  const GOOD = 0.8; // How closely a box has to match a real section.
  const CLOSE = 0.03; // Sections this near to the best match are offered as a choice.
  const INK = 0.2; // Anything fainter than this is background or blur.
  const FONTS = ["Arial", "bold Arial", "Segoe UI", "Roboto", "Helvetica Neue", "Verdana", "Nunito Sans"];

  const minutes = (t) => {
    const m = /^(\d+):(\d+)\s*([ap])\.?m/i.exec(t ?? "");
    return m ? (Number(m[1]) % 12 + (m[3].toLowerCase() === "p" ? 12 : 0)) * 60 + Number(m[2]) : null;
  };
  const asShown = (t) => t.replace(/\s+/g, "").toUpperCase();
  const average = (list) => list.reduce((a, b) => a + b, 0) / list.length;

  // Every class meeting that has a day and a time.
  function meetingsOf(courses) {
    const out = [];
    for (const [key, c] of Object.entries(courses)) {
      const [subject, number] = key.split(" ");
      for (const s of c.sections) {
        for (const m of s.meetings) {
          if (!m.days || minutes(m.start) === null) continue;
          const place = /online/i.test(m.place ?? "") ? [] : (m.place ?? "").split(/\s+/).filter(Boolean);
          out.push({ key, subject, number, s, days: m.days, start: asShown(m.start), end: asShown(m.end), room: place.length > 1 ? place[place.length - 1] : "", building: place.length > 1 ? place[0] : "" });
        }
      }
    }
    return out;
  }

  // ---------- Finding the boxes ----------
  async function pixels(file) {
    let image;
    try { image = await createImageBitmap(file); } catch { throw new ScheduleError("That file isn't a picture this page can open. Use a PNG or JPG screenshot."); }
    const scale = Math.min(1, Math.sqrt(12e6 / (image.width * image.height)));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    image.close();
    return { canvas, w: canvas.width, h: canvas.height, data: ctx.getImageData(0, 0, canvas.width, canvas.height).data };
  }

  // A class box is a large patch of one color.
  function boxesIn({ w, h, data }) {
    const seen = new Uint8Array(w * h);
    const stack = new Int32Array(w * h);
    const boxes = [];
    for (let first = 0; first < w * h; first++) {
      if (seen[first]) continue;
      const color = [data[first * 4], data[first * 4 + 1], data[first * 4 + 2]];
      const same = (i) => Math.abs(data[i * 4] - color[0]) < 13 && Math.abs(data[i * 4 + 1] - color[1]) < 13 && Math.abs(data[i * 4 + 2] - color[2]) < 13;
      let top = 0, count = 0, x0 = w, x1 = 0, y0 = h, y1 = 0;
      stack[top++] = first;
      seen[first] = 1;
      while (top) {
        const i = stack[--top];
        const x = i % w, y = (i - x) / w;
        count++;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x && !seen[i - 1] && same(i - 1)) { seen[i - 1] = 1; stack[top++] = i - 1; }
        if (x < w - 1 && !seen[i + 1] && same(i + 1)) { seen[i + 1] = 1; stack[top++] = i + 1; }
        if (y && !seen[i - w] && same(i - w)) { seen[i - w] = 1; stack[top++] = i - w; }
        if (y < h - 1 && !seen[i + w] && same(i + w)) { seen[i + w] = 1; stack[top++] = i + w; }
      }
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
      if (bw >= 40 && bh >= 28 && count / (bw * bh) >= 0.45) boxes.push({ x: x0, y: y0, w: bw, h: bh, color });
    }
    return boxes;
  }

  // How dark each spot is against the box color, from 0 to 1, split into lines of text.
  function linesIn({ w, data }, box) {
    const pad = 2;
    const bw = box.w - pad * 2, bh = box.h - pad * 2;
    const ink = new Float32Array(bw * bh);
    let most = 0;
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      const i = ((y + box.y + pad) * w + x + box.x + pad) * 4;
      const v = Math.abs(0.3 * (data[i] - box.color[0]) + 0.59 * (data[i + 1] - box.color[1]) + 0.11 * (data[i + 2] - box.color[2]));
      ink[y * bw + x] = v;
      if (v > most) most = v;
    }
    if (most < 60) return [];
    for (let i = 0; i < ink.length; i++) ink[i] = ink[i] / most < INK ? 0 : ink[i] / most;
    const lines = [];
    let from = -1;
    for (let y = 0; y <= bh; y++) {
      let any = false;
      if (y < bh) for (let x = 0; x < bw && !any; x++) any = ink[y * bw + x] > 0;
      if (any && from < 0) from = y;
      if (!any && from >= 0) { lines.push({ from, to: y }); from = -1; }
    }
    return lines.map(({ from: a, to: b }) => {
      const cols = Array.from({ length: bw }, (_, x) => { for (let y = a; y < b; y++) if (ink[y * bw + x] > 0) return true; return false; });
      const runs = [];
      cols.forEach((on, x) => { if (on) { if (x && cols[x - 1]) runs[runs.length - 1].to = x + 1; else runs.push({ from: x, to: x + 1 }); } });
      return { ink, bw, from: a, to: b, runs };
    }).filter((l) => l.runs.length);
  }

  // The top and bottom of the letters between two columns.
  function tall(l, from, to) {
    let a = l.to, b = l.from;
    for (let y = l.from; y < l.to; y++) for (let x = from; x < to; x++) if (l.ink[y * l.bw + x] > 0) { if (y < a) a = y; if (y >= b) b = y + 1; }
    return [a, b];
  }
  // Cuts the lines into words wherever the gap is wide enough for a space.
  function wordsIn(lines, gap) {
    const size = (lines[0].to - lines[0].from) / 0.716;
    const words = [];
    for (const l of lines) {
      const spans = [];
      let cut = true;
      for (const r of l.runs) {
        // A dash sits by itself in the middle of the line. It always ends a word.
        const [top, end] = tall(l, r.from, r.to);
        if (end - top <= size * 0.3 && top > l.from + size * 0.2 && end < l.from + size * 0.66) { cut = true; continue; }
        const last = spans[spans.length - 1];
        if (!cut && r.from - last.to < gap * size) last.to = r.to; else spans.push({ ...r });
        cut = false;
      }
      for (const { from, to } of spans) {
        const [a, b] = tall(l, from, to);
        if (b - a < size * 0.4) continue;
        const px = new Float32Array((to - from) * (b - a));
        for (let y = a; y < b; y++) for (let x = from; x < to; x++) px[(y - a) * (to - from) + x - from] = l.ink[y * l.bw + x];
        words.push({ w: to - from, h: b - a, px, size, like: new Map() });
      }
    }
    return words;
  }

  // ---------- Comparing words ----------
  const shapes = new Map();
  let pen;
  // The same word drawn large, so it can be shrunk to the size in the picture.
  function shape(text, font) {
    const id = `${font}|${text}`;
    if (shapes.has(id)) return shapes.get(id);
    pen ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    const bold = font.startsWith("bold ");
    const css = `${bold ? "bold " : ""}60px "${bold ? font.slice(5) : font}", Arial, sans-serif`;
    pen.font = css;
    const W = Math.ceil(pen.measureText(text).width) + 40, H = 100;
    pen.canvas.width = W; pen.canvas.height = H;
    pen.font = css;
    pen.fillText(text, 20, 70);
    const d = pen.getImageData(0, 0, W, H).data;
    let x0 = W, x1 = 0, y0 = H, y1 = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (d[(y * W + x) * 4 + 3] > 40) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    // Running totals make it quick to average any area.
    const sum = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) sum[(y + 1) * (w + 1) + x + 1] = d[((y + y0) * W + x + x0) * 4 + 3] / 255 + sum[y * (w + 1) + x + 1] + sum[(y + 1) * (w + 1) + x] - sum[y * (w + 1) + x];
    const out = { w, h, sum };
    shapes.set(id, out);
    return out;
  }
  // 1 means the word in the picture looks exactly like this text.
  function like(word, text, font) {
    if (!word || !text) return 0;
    const id = `${font}|${text}`;
    if (word.like.has(id)) return word.like.get(id);
    const t = shape(text, font);
    const ratio = (t.w / t.h) / (word.w / word.h);
    let best = 0;
    if (ratio > 0.76 && ratio < 1.32) {
      // Edges are soft in small or resized pictures, so the fit is also tried with some blur.
      for (const [edge, blur] of [[0, 0], [0.35, 0], [0.7, 0], [1.2, 0.5], [2, 1]]) {
        if (blur && word.size < 9 + blur * 4) continue;
        const sx = t.w / (word.w - edge), sy = t.h / (word.h - edge);
        const at = (x, max) => Math.max(0, Math.min(max, Math.round(x)));
        let a = 0, b = 0, aa = 0, bb = 0, ab = 0;
        const n = word.w * word.h;
        for (let y = 0; y < word.h; y++) {
          const r0 = at((y - edge / 2 - blur) * sy, t.h) * (t.w + 1), r1 = at((y + 1 - edge / 2 + blur) * sy, t.h) * (t.w + 1);
          for (let x = 0; x < word.w; x++) {
            const c0 = at((x - edge / 2 - blur) * sx, t.w), c1 = at((x + 1 - edge / 2 + blur) * sx, t.w);
            const v = (t.sum[r1 + c1] - t.sum[r0 + c1] - t.sum[r1 + c0] + t.sum[r0 + c0]) / (sx * sy);
            const p = word.px[y * word.w + x];
            a += p; b += v; aa += p * p; bb += v * v; ab += p * v;
          }
        }
        const top = ab - (a * b) / n, under = Math.sqrt((aa - (a * a) / n) * (bb - (b * b) / n));
        if (under > 0) best = Math.max(best, top / under);
      }
    }
    word.like.set(id, best);
    return best;
  }

  // Small letters snap to whole pixels, so the best guesses are also drawn at the picture's own size and compared spot by spot.
  const small = new Map();
  function drawn(text, font, size, shift) {
    const id = `${font}|${text}|${size}|${shift}`;
    if (small.has(id)) return small.get(id);
    const bold = font.startsWith("bold ");
    const css = `${bold ? "bold " : ""}${size}px "${bold ? font.slice(5) : font}", Arial, sans-serif`;
    pen.font = css;
    const W = Math.ceil(pen.measureText(text).width) + 8, H = Math.ceil(size * 1.6);
    pen.canvas.width = W; pen.canvas.height = H;
    pen.font = css;
    pen.fillText(text, 3 + shift, Math.round(size * 1.15));
    const d = pen.getImageData(0, 0, W, H).data;
    let x0 = W, x1 = -1, y0 = H, y1 = -1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (d[(y * W + x) * 4 + 3] > INK * 255) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    const out = { w: x1 - x0 + 1, h: y1 - y0 + 1, at: (x, y) => { const v = x + x0 < 0 || x + x0 >= W || y + y0 < 0 || y + y0 >= H ? 0 : d[((y + y0) * W + x + x0) * 4 + 3]; return v > INK * 255 ? v / 255 : 0; } };
    small.set(id, out);
    return out;
  }
  function near(word, text, font) {
    const rough = like(word, text, font);
    if (!word || !text || rough < 0.4 || word.size > 26) return rough;
    const id = `near|${font}|${text}`;
    if (word.like.has(id)) return word.like.get(id);
    let best = rough;
    for (const size of [-1, -0.5, 0, 0.5, 1].map((x) => Math.round(word.size * 2) / 2 + x)) for (const shift of [0, 0.25, 0.5, 0.75]) {
      const t = drawn(text, font, size, shift);
      if (Math.abs(t.w - word.w) > 2 || Math.abs(t.h - word.h) > 1) continue;
      for (const dx of [-1, 0, 1]) for (const dy of t.h === word.h ? [0] : [0, t.h - word.h]) {
        let a = 0, b = 0, aa = 0, bb = 0, ab = 0;
        for (let y = -1; y <= word.h; y++) for (let x = -2; x < word.w + 2; x++) {
          const p = x < 0 || y < 0 || x >= word.w || y >= word.h ? 0 : word.px[y * word.w + x];
          const v = t.at(x + dx, y + dy);
          a += p; b += v; aa += p * p; bb += v * v; ab += p * v;
        }
        const n = (word.h + 2) * (word.w + 4);
        best = Math.max(best, (ab - (a * b) / n) / Math.sqrt((aa - (a * a) / n) * (bb - (b * b) / n)));
      }
    }
    word.like.set(id, best);
    return best;
  }

  // Scores every real meeting that could be the one in this box, roughly at first and then closely for the best ones.
  function matches(words, list, font) {
    const rough = score(words, list, font, like);
    // Sections with the same time and room look the same here, so they all stay together.
    const look = (m) => `${m.key}|${m.start}|${m.end}|${m.building}|${m.room}`;
    const top = new Set([...new Set(rough.map((x) => look(x.m)))].slice(0, 14));
    return score(words, rough.filter((x) => top.has(look(x.m))).map((x) => x.m), font, near).filter((x) => x.score < GOOD || [[[words[1]], x.m.number], [words.slice(2), x.m.start], [words.slice(2), x.m.end]].every(([list, text]) => surest(list, text, font)));
  }
  // The planner doesn't list every class, so a number has to look more like itself than like any number one digit away.
  function surest(list, text, font) {
    const word = list.reduce((a, b) => (near(b, text, font) > near(a, text, font) ? b : a));
    const id = `sure|${font}|${text}`;
    if (word.like.has(id)) return word.like.get(id);
    const mine = near(word, text, font);
    const others = [...text].flatMap((c, i) => (/\d/.test(c) ? [..."0123456789"].filter((d) => d !== c).map((d) => text.slice(0, i) + d + text.slice(i + 1)) : []));
    const sure = others.map((t) => [like(word, t, font), t]).sort((a, b) => b[0] - a[0]).slice(0, 5).every(([, t]) => near(word, t, font) < mine);
    word.like.set(id, sure);
    return sure;
  }
  function score(words, list, font, like) {
    if (words.length < 5) return [];
    const subjects = [...new Set(list.map((m) => m.subject))].map((s) => [s, like(words[0], s, font)]).sort((a, b) => b[1] - a[1]).slice(0, 6).filter((x) => x[1] > 0.5);
    const scores = new Map();
    for (const [s, n] of subjects) for (const m of list) if (m.subject === s && !scores.has(m.key)) scores.set(m.key, { s: n, n: like(words[1], m.number, font) });
    const keys = new Set([...scores].sort((a, b) => b[1].s + b[1].n * 2 - a[1].s - a[1].n * 2).slice(0, 14).map((x) => x[0]));
    return list.filter((m) => keys.has(m.key)).map((m) => {
      let time = 0, start = 0, end = 0, after = 0;
      for (let i = 2; i < words.length - 1; i++) {
        const a = like(words[i], m.start, font);
        if (a < 0.4) continue;
        for (let j = i + 1; j < Math.min(words.length, i + 3); j++) {
          const b = like(words[j], m.end, font);
          if (a + b > time) { time = a + b; start = a; end = b; after = j + 1; }
        }
      }
      const { s, n } = scores.get(m.key);
      const rest = words.slice(after || words.length);
      const parts = [[s, 2], [n, 4], [start, 3], [end, 3]];
      const seen = (...texts) => Math.max(0, ...rest.flatMap((x) => texts.map((t) => like(x, t, font))));
      const room = m.room ? seen(m.room) : seen("Online", "ONLINE");
      parts.push([room, 3], [m.room ? seen(m.building) : room, 1]);
      const score = parts.reduce((t, [v, k]) => t + v * k, 0) / parts.reduce((t, x) => t + x[1], 0);
      // One wrong digit means a different class or time, so the weakest part counts too.
      return { m, room, score: score * 0.6 + Math.min(n, start, end) * 0.4 };
    }).sort((a, b) => b.score - a.score);
  }

  // ---------- Putting the week together ----------
  // Days come from which column each box is in. If the day names were cropped off, the classes themselves show which column is Monday.
  function solve(boxes) {
    const wide = Math.max(...boxes.map((b) => b.w)) + 1;
    const left = Math.min(...boxes.map((b) => b.x));
    for (const b of boxes) b.col = Math.round((b.x - left) / wide);
    const last = Math.max(...boxes.map((b) => b.col));
    const tries = [];
    for (let shift = 0; shift + last < 7; shift++) {
      const on = (b) => WEEK[b.col + shift];
      const sections = new Map();
      for (const b of boxes) for (const { m, score, room } of b.all) {
        if (score < GOOD || !m.days.includes(on(b))) continue;
        const id = `${m.key}|${m.s.id}`;
        if (!sections.has(id)) sections.set(id, { key: m.key, s: m.s, hits: new Map(), room: 1 });
        sections.get(id).room = Math.min(sections.get(id).room, room);
        sections.get(id).hits.set(b, Math.max(score, sections.get(id).hits.get(b) ?? 0));
      }
      // A class that meets three days a week needs all three boxes.
      const whole = [...sections.values()].filter((x) => {
        const need = new Set(x.s.meetings.filter((m) => m.days && minutes(m.start) !== null).flatMap((m) => [...m.days].map((d) => `${d}|${m.start}`)));
        x.score = average([...x.hits.values()]);
        return x.hits.size >= need.size;
      });
      const open = new Set(boxes);
      const found = [];
      let total = 0;
      while (open.size) {
        const fit = whole.map((x) => ({ x, hits: [...x.hits.keys()].filter((b) => open.has(b)) })).filter((f) => f.hits.length === f.x.hits.size)
          .sort((a, b) => b.x.score + b.hits.length * 0.02 - a.x.score - a.hits.length * 0.02);
        if (!fit.length) break;
        const best = fit[0];
        // If the room doesn't match, every section at that time is offered.
        const slack = best.x.room > 0.8 ? CLOSE : 1;
        const same = fit.filter((f) => f.x.key === best.x.key && f.hits.length === best.hits.length && f.hits.every((b) => best.hits.includes(b)) && f.x.score > best.x.score - slack);
        // Two different classes that fit equally well means it can't tell, so the box is left unread.
        const rival = fit.find((f) => f.x.key !== best.x.key && f.hits.some((b) => best.hits.includes(b)) && f.x.score > best.x.score - CLOSE);
        best.hits.forEach((b) => open.delete(b));
        if (rival) { total -= 1; best.hits.forEach((b) => { b.unsure = true; }); continue; }
        found.push({ key: best.x.key, score: best.x.score, options: same.map((f) => f.x.s.id) });
        total += best.x.score * best.hits.length;
      }
      tries.push({ shift, total, found, unread: boxes.filter((b) => open.has(b) || !found.length) });
    }
    tries.sort((a, b) => b.total - a.total);
    const best = tries[0];
    // When two ways of lining up the days fit equally well, every section that fits is offered.
    for (const t of tries.slice(1)) {
      if (t.total < best.total - 0.05 * boxes.length) continue;
      for (const f of t.found) {
        const mine = best.found.find((x) => x.key === f.key);
        if (mine) mine.options = [...new Set([...mine.options, ...f.options])];
      }
    }
    return best;
  }

  async function readPicture(file, courses) {
    const pic = await pixels(file);
    const list = meetingsOf(courses);
    const boxes = boxesIn(pic).map((b) => ({ ...b, lines: linesIn(pic, b) })).filter((b) => b.lines.length >= 3 && b.lines.length <= 14 && b.lines[0].to - b.lines[0].from >= 6);
    if (!boxes.length) throw new ScheduleError("No class boxes were found in that picture. Use a screenshot of your weekly schedule with the colored class boxes showing.");
    let best = null;
    for (const font of FONTS) {
      // Lets the page show that it's working.
      await new Promise((next) => setTimeout(next, 20));
      for (const b of boxes) {
        b.all = [];
        for (const gap of [0.17, 0.21, 0.25, 0.29, 0.33]) {
          const all = matches(wordsIn(b.lines, gap), list, font);
          if ((all[0]?.score ?? 0) > (b.all[0]?.score ?? 0)) b.all = all;
        }
      }
      const got = solve(boxes);
      if (!best || got.total > best.total) best = { ...got, font };
      // A close match means this is the right font, so another one wouldn't help.
      if (!got.unread.length || (got.found.length && average(got.found.map((f) => f.score)) > 0.92)) break;
    }
    if (!best.found.length) throw new ScheduleError("The classes in that picture couldn't be matched to real sections. Zoom in so the words are sharp and take a new screenshot, or type your class numbers instead.");
    const unread = best.unread.map((b) => {
      const c = document.createElement("canvas");
      c.width = b.w; c.height = b.h;
      c.getContext("2d").drawImage(pic.canvas, b.x, b.y, b.w, b.h, 0, 0, b.w, b.h);
      return c.toDataURL("image/png");
    });
    return { found: best.found, unread };
  }

  // ---------- Text ----------
  // Works with class numbers, like 10468, and with a schedule copied from BuckeyeLink.
  // A schedule copied from BuckeyeLink has times or dates in it, along with room numbers and years.
  // Anything else is a list the student typed, where every number that isn't a course number or a year is a class number.
  const PASTED = /\d:\d\d|\b\d\d?\/\d\d?\/\d{2,4}\b/;
  function typedList(text, courses, keys) {
    const subjects = new Set(keys.map((k) => k.split(" ")[0]));
    const ids = new Set(keys.flatMap((k) => courses[k].sections.map((s) => s.id)));
    const listed = (code) => keys.some((k) => k === code || k.startsWith(`${code}.`));
    const unknown = [];
    const rest = text.toUpperCase().replace(/\b(?:SPRING|SUMMER|AUTUMN|FALL)\s*20\d\d\b/g, " ")
      .replace(/\b([A-Z]{2,8})\s*(\d{4}(?:\.\d+)?[A-Z]?)\b/g, (all, subject, number) => {
        const code = `${subject} ${number}`;
        if (!subjects.has(subject)) return all;
        if (listed(code) || listed(code.replace(/(?:\.\d+)?[A-Z]?$/, ""))) return " ";
        if (ids.has(number)) return all; // "CSE 6594" means class number 6594.
        unknown.push(code);
        return " ";
      });
    return { numbers: new Set(rest.match(/\b\d{4,5}\b/g) ?? []), unknown };
  }
  function readText(text, courses) {
    const keys = Object.keys(courses);
    const named = [...text.toUpperCase().matchAll(/\b([A-Z]{2,8})\s*(\d{4}(?:\.\d+)?[A-Z]?)\b/g)].map((m) => ({ key: `${m[1]} ${m[2]}`, at: m.index })).filter((x) => keys.includes(x.key));
    const codes = new Set(named.map((x) => x.key));
    const typed = PASTED.test(text) ? null : typedList(text, courses, keys);
    const numbers = typed?.numbers ?? new Set(text.match(/\b\d{4,5}\b/g) ?? []);
    const found = [];
    const add = (key, options) => { if (!found.some((f) => f.key === key && options.every((o) => f.options.includes(o)))) found.push({ key, score: 1, options }); };
    for (const key of keys) {
      // In a paste, a room number can look like a class number, so only the courses it names are searched.
      if (!typed && codes.size && !codes.has(key)) continue;
      for (const s of courses[key].sections) if (numbers.has(s.id)) { add(key, [s.id]); numbers.delete(s.id); }
    }
    // Without a class number, the time, days and room have to point to a section.
    named.forEach(({ key, at }, i) => {
      if (found.some((f) => f.key === key && !f.byTime)) return;
      const part = text.slice(at, named[i + 1]?.at ?? at + 300);
      const t = /(\d{1,2}:\d{2}\s*[AP]M)\s*(?:-|–|to)\s*(\d{1,2}:\d{2}\s*[AP]M)/i.exec(part);
      if (!t) return;
      const days = /\b((?:Mo|Tu|We|Th|Fr|Sa|Su)+)\b/.exec(part)?.[1].match(/../g).map((d) => ({ Mo: "M", Tu: "T", We: "W", Th: "R", Fr: "F", Sa: "S", Su: "U" })[d]).join("");
      let fit = courses[key].sections.filter((s) => s.meetings.some((m) => minutes(m.start) === minutes(t[1]) && minutes(m.end) === minutes(t[2]) && (!days || m.days === days)));
      const room = fit.filter((s) => s.meetings.some((m) => { const p = (m.place ?? "").split(" "); return p.length > 1 && new RegExp(`\\b${p[0].replace(/\W/g, "\\$&")}\\b[^\\n]*\\b${p[p.length - 1].replace(/\W/g, "\\$&")}\\b`, "i").test(part); }));
      if (room.length) fit = room;
      if (fit.length) { add(key, fit.map((s) => s.id)); found[found.length - 1].byTime = true; }
    });
    if (!found.length) throw new ScheduleError("No classes were found in that text. Try your class numbers, like 10468, separated by spaces.");
    const empty = [...codes].filter((k) => !found.some((f) => f.key === k));
    const missed = typed ? [...numbers, ...empty, ...new Set(typed.unknown)] : empty;
    return { found: found.map(({ byTime, ...f }) => f), unread: [], missed, typed: Boolean(typed) };
  }

  return { readPicture, readText, ScheduleError };
})();
