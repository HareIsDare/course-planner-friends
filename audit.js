// Reads an OSU degree audit PDF inside the browser. Nothing is uploaded, and the name and student ID are never kept.
window.AUDIT_READER = (() => {
  "use strict";
  class AuditError extends Error {}

  // ---------- PDF text ----------
  const latin = new TextDecoder("latin1");
  async function inflate(bytes) {
    const out = new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate")));
    return latin.decode(await out.arrayBuffer());
  }

  function openPdf(bytes) {
    const text = latin.decode(bytes);
    const at = new Map();
    for (const m of text.matchAll(/(?:^|[\r\n\s])(\d+) 0 obj\b/g)) at.set(m[1], m.index + m[0].length);
    const head = (id) => {
      const from = at.get(String(id));
      if (from === undefined) return "";
      const ends = [text.indexOf("endobj", from), text.indexOf("stream", from)].filter((i) => i >= 0);
      return text.slice(from, Math.min(...ends));
    };
    const stream = async (id) => {
      const dict = head(id);
      let from = at.get(String(id)) + dict.length;
      if (text.slice(from, from + 6) !== "stream") return "";
      from += 6;
      if (text[from] === "\r") from++;
      if (text[from] === "\n") from++;
      const direct = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict);
      const linked = /\/Length\s+(\d+)\s+\d+\s+R/.exec(dict);
      const size = Number(linked ? head(linked[1]).trim() : direct?.[1]);
      const to = size ? from + size : text.indexOf("endstream", from);
      const raw = bytes.subarray(from, to);
      if (!/\/Filter/.test(dict)) return latin.decode(raw);
      if (!/FlateDecode/.test(dict)) return "";
      return inflate(raw);
    };
    return { text, at, head, stream };
  }

  function fontMap(cmap) {
    const map = new Map();
    const chars = (hex) => hex.replace(/\s/g, "").match(/.{4}/g)?.map((x) => String.fromCharCode(parseInt(x, 16))).join("") ?? "";
    for (const block of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
      for (const m of block[1].matchAll(/<([0-9a-f]+)>\s*<([0-9a-f\s]+)>/gi)) map.set(parseInt(m[1], 16), chars(m[2]));
    }
    for (const block of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
      for (const m of block[1].matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]+)>\s*(?:\[([^\]]*)\]|<([0-9a-f\s]+)>)/gi)) {
        const from = parseInt(m[1], 16);
        if (m[3] !== undefined) [...m[3].matchAll(/<([0-9a-f\s]*)>/gi)].forEach((x, i) => map.set(from + i, chars(x[1])));
        else for (let i = from, n = parseInt(m[4], 16); i <= parseInt(m[2], 16); i++, n++) map.set(i, String.fromCharCode(n));
      }
    }
    return map;
  }

  // Returns each piece of text with its place on the page.
  function readPage(content, fonts) {
    const items = [];
    const times = (a, b) => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];
    const ONE = [1, 0, 0, 1, 0, 0];
    let ctm = ONE, tm = ONE, line = ONE, font = null, size = 0, lead = 0;
    const saved = [];
    let args = [];
    const move = (x, y) => { line = times([1, 0, 0, 1, x, y], line); tm = line; };
    const show = (hexes) => {
      const text = hexes.map((x) => (x.startsWith("<")
        ? (x.slice(1, -1).replace(/\s/g, "").match(/.{1,4}/g) ?? []).map((q) => font?.get(parseInt(q, 16)) ?? "").join("")
        : x.slice(1, -1).replace(/\\([()\\])/g, "$1"))).join("");
      const at = times(tm, ctm);
      if (text.trim()) items.push({ x: at[4], y: at[5], size: size * Math.abs(at[3] || 1), text: text.trim() });
    };
    for (const m of content.matchAll(/<[0-9a-fA-F\s]*>|\((?:\\.|[^\\()])*\)|\[|\]|\/[^\s/<>[\]()]+|[-+]?\d*\.?\d+(?:e-?\d+)?|[A-Za-z'"][A-Za-z0-9*]*/g)) {
      const t = m[0];
      if (/^[A-Za-z'"]/.test(t)) {
        const n = args.filter((a) => /^[-+.\d]/.test(a)).map(Number);
        if (t === "q") saved.push(ctm);
        else if (t === "Q") ctm = saved.pop() ?? ONE;
        else if (t === "cm" && n.length >= 6) ctm = times(n.slice(-6), ctm);
        else if (t === "BT") { tm = ONE; line = ONE; }
        else if (t === "Tm" && n.length >= 6) { line = n.slice(-6); tm = line; }
        else if (t === "Td") move(n[0], n[1]);
        else if (t === "TD") { lead = -n[1]; move(n[0], n[1]); }
        else if (t === "TL") lead = n[0];
        else if (t === "T*") move(0, -lead);
        else if (t === "Tf") { font = fonts.get(args.find((a) => a.startsWith("/"))?.slice(1)); size = n[n.length - 1]; }
        else if (t === "Tj" || t === "TJ") show(args.filter((a) => /^[<(]/.test(a)));
        args = [];
      } else args.push(t);
    }
    return items;
  }

  async function pdfPages(bytes) {
    const pdf = openPdf(bytes);
    if (!pdf.text.startsWith("%PDF")) throw new AuditError("That file isn't a PDF. Save your degree audit as a PDF and try that one.");
    if (/\/Encrypt\s/.test(pdf.text)) throw new AuditError("That PDF is locked with a password, so it can't be read here.");
    const root = /\/Type\s*\/Catalog\b[^>]*?\/Pages\s+(\d+)/.exec(pdf.text) ?? /\/Pages\s+(\d+)\s+\d+\s+R/.exec(pdf.text);
    const pages = [];
    const walk = (id, seen) => {
      if (seen.has(id)) return;
      seen.add(id);
      const dict = pdf.head(id);
      const kids = /\/Kids\s*\[([^\]]*)\]/.exec(dict);
      if (kids) for (const k of kids[1].matchAll(/(\d+)\s+\d+\s+R/g)) walk(k[1], seen);
      else if (/\/Contents/.test(dict)) pages.push(dict);
    };
    if (root) walk(root[1], new Set());
    const maps = new Map();
    const out = [];
    for (const dict of pages) {
      const res = /\/Resources\s+(\d+)\s+\d+\s+R/.exec(dict);
      let list = /\/Font\s*<<([\s\S]*?)>>/.exec(res ? pdf.head(res[1]) : dict)?.[1];
      if (!list) { const ref = /\/Font\s+(\d+)\s+\d+\s+R/.exec(res ? pdf.head(res[1]) : dict); list = ref ? pdf.head(ref[1]) : ""; }
      const fonts = new Map();
      for (const f of list.matchAll(/\/([^\s/<>]+)\s+(\d+)\s+\d+\s+R/g)) {
        if (!maps.has(f[2])) {
          const uni = /\/ToUnicode\s+(\d+)/.exec(pdf.head(f[2]));
          maps.set(f[2], uni ? fontMap(await pdf.stream(uni[1])) : null);
        }
        fonts.set(f[1], maps.get(f[2]));
      }
      const parts = /\/Contents\s*\[([^\]]*)\]/.exec(dict)?.[1] ?? /\/Contents\s+(\d+\s+\d+\s+R)/.exec(dict)?.[1] ?? "";
      let content = "";
      for (const p of parts.matchAll(/(\d+)\s+\d+\s+R/g)) content += `${await pdf.stream(p[1])}\n`;
      out.push(readPage(content, fonts));
    }
    return out;
  }

  // ---------- Audit layout ----------
  const TERM_X = 450;
  const GRADE_X = 516;
  // Words arrive one at a time. Pieces split after a hyphen or slash go back together.
  const glue = (items) => items.reduce((s, i) => (!s ? i.text : /[^\s\-/][-/]$/.test(s) ? s + i.text : `${s} ${i.text}`), "");

  function rowsOf(pages) {
    const rows = [];
    for (const items of pages) {
      const lines = [];
      for (const item of items.filter((i) => i.y > 30).sort((a, b) => b.y - a.y)) {
        const last = lines[lines.length - 1];
        if (last && Math.abs(last.y - item.y) < 3) last.items.push(item);
        else lines.push({ y: item.y, items: [item] });
      }
      let y = Infinity;
      for (const line of lines) {
        line.items.sort((a, b) => a.x - b.x);
        const main = line.items.filter((i) => i.x < TERM_X);
        const size = line.items[0].size;
        const last = rows[rows.length - 1];
        const dashes = /^–+$/.test(main[0]?.text ?? "") ? main[0].text.length : 0;
        // Wrapped lines sit closer together than new rows do.
        const wraps = last && !dashes && last.size < 12 && size < 12 && (y - line.y < 12.6 || (y === Infinity && (last.main.split("(").length > last.main.split(")").length)));
        const text = { main: glue(dashes ? main.slice(1) : main), term: glue(line.items.filter((i) => i.x >= TERM_X && i.x < GRADE_X)), grade: glue(line.items.filter((i) => i.x >= GRADE_X)) };
        if (wraps) {
          last.main = /[^\s\-/][-/]$/.test(last.main) ? last.main + text.main : `${last.main} ${text.main}`.trim();
          last.term ||= text.term;
          last.grade ||= text.grade;
          last.items.push(...line.items);
        } else rows.push({ ...text, size, depth: dashes / 2, items: line.items });
        y = line.y;
      }
    }
    return rows;
  }

  const FILLS = [
    [/^Race, Ethnicity/i, "ge-diversity"], [/^Writing and Information/i, "ge-writing"], [/^Literary, Visual/i, "ge-arts"],
    [/^Historical and Cultural/i, "ge-history"], [/^Social and Behavioral/i, "ge-social"], [/Launch Seminar/i, "ge-launch"],
    [/^Theme: Citizenship/i, "ge-citizen"], [/^Theme: Student Choice/i, "theme"],
    [/^Non-CSE Technical Elective/i, "tech-other"], [/^CSE\b.*Technical Elective/i, "tech-cse"], [/^Math and Science Elective/i, "mathsci"],
  ];
  const THEMES = ["Lived Environments", "Origins and Evolution", "Health and Well-being", "Migration, Mobility, and Immobility", "Number, Nature, Mind", "Sustainability", "Traditions, Cultures, & Transformations"];
  const letters = (s) => s.toLowerCase().replace(/&|\band\b/g, "").replace(/[^a-z]/g, "");
  const COURSE = /(?:^|\(through\s+|[,;]\s+)([A-Z][A-Z&]{1,9}) (\d{4}(?:\.\d{1,2})?[A-Z]{0,2}) (.*?) ?\((\d+(?:\.\d+)?) hours?\b/g;
  const FAILED = /^#?K?(E|EN|EU|NP|U|W|I)$/;

  function totals(rows) {
    const facts = {};
    const i = rows.findIndex((r) => /^Courses Taken\b|^Taken\b/.test(r.main) && /\d+ courses? \(/.test(`${r.main} ${rows[rows.indexOf(r) + 1]?.main ?? ""}`));
    if (i >= 0) {
      const names = rows[i].items.filter((t) => /^(Taken|In|Remaining|Unmatched)$/.test(t.text));
      // The numbers can land in the same row or the next one.
      const both = /\d+ courses? \(/.test(rows[i].main) ? [rows[i]] : rows.slice(i, i + 2);
      const near = both.flatMap((r) => r.items);
      const text = both.map((r) => r.main).join(" ");
      const found = [...text.matchAll(/(\d+) courses? \(([\d.]+) hours?\)/g)];
      const starts = near.filter((t, n) => /^\d+$/.test(t.text) && /^courses?/.test(near[n + 1]?.text ?? ""));
      found.forEach((f, n) => {
        const x = starts[n]?.x;
        const name = x === undefined ? null : names.reduce((a, b) => (Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a)).text;
        if (name) facts[{ Taken: "taken", In: "now", Remaining: "left", Unmatched: "unmatched" }[name]] = { courses: Number(f[1]), hours: Number(f[2]) };
      });
    }
    const all = rows.flatMap((r) => r.items);
    const label = all.find((t) => t.text === "CGPA");
    const at = all.indexOf(label);
    const value = label && all.slice(at).find((t) => Math.abs(t.x - label.x) < 4 && /^\d\.\d+$/.test(t.text));
    if (value) facts.cgpa = value.text;
    return facts;
  }

  function parse(pages) {
    const rows = rowsOf(pages);
    const text = rows.map((r) => r.main).join("\n");
    if (!rows.length || !/audit|requirement/i.test(text)) throw new AuditError("No audit was found in that PDF. A scan or photo won't work, so save the PDF straight from OSU's degree audit page.");
    if (!/BSCSE|CSENG-\s?BS/.test(text)) throw new AuditError("This looks like an audit for a different major. The planner only knows the BS in Computer Science and Engineering right now.");

    const found = new Map();
    const repeated = [];
    const spec = { name: "", needs: [] };
    let section = "";
    let heading = false;
    let path = [];
    for (const r of rows) {
      if (r.size > 12.5) { section = heading ? `${section} ${r.main}` : r.main; heading = true; path = []; continue; }
      heading = false;
      const name = r.main.replace(/\s*:.*$/, (m) => (/^(Theme):/.test(r.main) ? m : "")).trim();
      const title = /^Theme:/.test(r.main) ? r.main.replace(/\s*(\(|-\s*Choose).*$/, "") : name;
      path = [...path.slice(0, r.depth), title];
      while (path.length <= r.depth) path.unshift("");

      const inSpec = path.findIndex((p) => /^Specialization Requirements/.test(p ?? ""));
      if (inSpec >= 0 && r.depth > inSpec) {
        if (r.depth === inSpec + 1) spec.name = title.replace(/\s+- .*$/, "").replace(/(\w)&(\w)/g, "$1 & $2");
        const codes = [...(title.match(/\bCSE \d{4}\b|(?<=\bor )\d{4}\b/g) ?? [])].map((c) => (c.startsWith("CSE") ? c : `CSE ${c}`));
        if (/remaining/i.test(r.main) && codes.length === 1) spec.needs.push(codes[0]);
      }

      if (!r.term && !r.grade) continue;
      const when = /(Spring|Summer|Autumn) ?['’]?(\d{2})$/.exec(r.term);
      const term = when ? `${when[1]} 20${when[2]}` : "Before Ohio State";
      const going = /\(In[ -]Progress\)/i.test(r.main) || !r.grade;
      const unmatched = /Unmatched/.test(section);
      for (const m of r.main.matchAll(COURSE)) {
        const course = { code: `${m[1]} ${m[2]}`, title: m[3].replace(/[:,]$/, ""), hours: Number(m[4]), term, status: going ? "in-progress" : "done" };
        if (!going) course.grade = r.grade.replace(/\s/g, "");
        if (unmatched) {
          const dropped = /does not apply/i.test(r.main);
          if (/Repeated/i.test(r.main) || dropped || FAILED.test(course.grade ?? "")) {
            repeated.push({ code: course.code, title: course.title, hours: course.hours, term, grade: dropped && !/^#/.test(course.grade ?? "") ? `#${course.grade ?? ""}` : course.grade ?? "", retaken: /Repeated/i.test(r.main) });
            continue;
          }
        }
        const key = `${course.code}|${term}`;
        const known = found.get(key) ?? course;
        found.set(key, known);
        const fill = FILLS.find(([re]) => path.some((p) => re.test(p ?? "")));
        if (fill && !known.fills) {
          known.fills = fill[1];
          if (fill[1] === "theme") known.theme = THEMES.find((t) => path.some((p) => letters(p ?? "").includes(letters(t))));
        }
      }
    }
    const courses = [...found.values()];
    if (!courses.length) throw new AuditError("No classes could be read from that audit. Try saving it again from OSU's degree audit page.");
    const facts = totals(rows);
    const audit = { program: "BS Computer Science and Engineering", courses, oldGE: !/New General Education/i.test(text), leftHours: facts.left?.hours };
    if (spec.name && spec.needs.length) audit.spec = { name: spec.name, needs: [...new Set(spec.needs)] };
    return { audit, grades: { repeated, cgpa: facts.cgpa }, facts };
  }

  // Accepts an audit PDF, or a backup file saved from this planner.
  async function read(file) {
    if (file.size > 15e6) throw new AuditError("That file is too big to be a degree audit.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (/\.json$/i.test(file.name) || bytes[0] === 123) return readBackup(new TextDecoder().decode(bytes));
    if (typeof DecompressionStream === "undefined") throw new AuditError("This browser is too old to read PDFs here. Update it, or try Chrome or Edge.");
    try { return parse(await pdfPages(bytes)); }
    catch (e) {
      if (e instanceof AuditError) throw e;
      console.error(e);
      throw new AuditError("That PDF couldn't be read. Save it straight from OSU's degree audit page, then try again.");
    }
  }

  const isText = (v, max = 200) => typeof v === "string" && v.length <= max;
  const okCourse = (c) => c && isText(c.code, 30) && isText(c.title) && isText(c.term, 40) && Number.isFinite(c.hours) && (c.grade === undefined || isText(c.grade, 8));
  function readBackup(text) {
    let b;
    try { b = JSON.parse(text); } catch { throw new AuditError("That backup file is damaged and can't be opened."); }
    if (b?.kind !== "degree-planner-backup" || !Array.isArray(b.audit?.courses) || !b.audit.courses.every(okCourse) || !(b.grades?.repeated ?? []).every(okCourse) || (b.track !== undefined && !isText(b.track, 20))) {
      throw new AuditError("That isn't a backup from this planner.");
    }
    return { audit: b.audit, grades: b.grades, backup: b };
  }

  return { read, AuditError };
})();
