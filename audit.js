// Reads an OSU degree audit PDF inside the browser. Nothing is uploaded, and the name and student ID are never kept.
window.AUDIT_READER = (() => {
  "use strict";
  class AuditError extends Error {}

  // ---------- PDF text ----------
  // A plan made from only some of the pages would be missing requirements.
  const DAMAGED = "Part of that PDF is missing or damaged. Save it again straight from OSU's degree audit page, then try that one.";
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
      if (!ends.length) throw new AuditError(DAMAGED);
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
      if (to > bytes.length) throw new AuditError(DAMAGED);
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
      if (!pdf.at.has(id)) throw new AuditError(DAMAGED);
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
      for (const p of parts.matchAll(/(\d+)\s+\d+\s+R/g)) {
        if (!pdf.at.has(p[1])) throw new AuditError(DAMAGED);
        content += `${await pdf.stream(p[1])}\n`;
      }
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
        // Wrapped lines sit closer together than new rows do. At the top of a page, a class still missing its hours goes on.
        const cut = (s) => s.split("(").length > s.split(")").length || /^[A-Z][A-Z&]{1,9} \d{4}[^(]*$/.test(s);
        const wraps = last && !dashes && last.size < 12 && size < 12 && (y - line.y < 12.6 || (y === Infinity && cut(last.main)));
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
    // Transfer credit also names the class at the other college. Only Ohio State's own code counts here.
    for (const r of rows) { r.moved = /Transferred from /.test(r.main); r.main = r.main.replace(/\s*Transferred from .*$/, ""); }
    return rows.filter((r) => r.main || !r.moved);
  }
  // Transfer credit is listed under the semester it arrived, which isn't when it was taken.
  function termOf(r) {
    const when = /(Spring|Summer|Autumn) ?['’]?(\d{2})$/.exec(r.term);
    return r.moved || /^#?K/.test(r.grade) ? "Transfer Credit" : when ? `${when[1]} 20${when[2]}` : "Before Ohio State";
  }

  const FILLS = [
    [/^Race, Ethnicity/i, "ge-diversity"], [/^Writing and Information/i, "ge-writing"], [/^Literary, Visual/i, "ge-arts"],
    [/^Historical and Cultural/i, "ge-history"], [/^Social and Behavioral/i, "ge-social"], [/Launch Seminar/i, "ge-launch"],
    [/^Theme: Citizenship/i, "ge-citizen"], [/^Theme: Student Choice/i, "theme"],
    [/^Non-CSE Technical Elective/i, "tech-other"], [/^CSE\b.*Technical Elective/i, "tech-cse"], [/^Math and Science Elective/i, "mathsci"],
  ];
  const THEMES = ["Lived Environments", "Origins and Evolution", "Health and Well-being", "Migration, Mobility, and Immobility", "Number, Nature, Mind", "Sustainability", "Traditions, Cultures, & Transformations"];
  const letters = (s) => s.toLowerCase().replace(/&|\band\b/g, "").replace(/[^a-z]/g, "");
  const COURSE = /(?:^|\(through\s+|[,;]\s+)([A-Z][A-Z&]{1,9}) (\d{4}(?:\.\d{1,2})?[A-Z]{0,2}|SPL|[GST]\d{3}(?:\.\d{1,2})?) (.*?) ?\((\d+(?:\.\d+)?) hours?\b/g;
  // Marks that never earn credit. R means the student only sat in on the class.
  const FAILED = /^#?K?(E|EN|EU|NP|NEN|U|UEN|W|I|IX|R)$/;

  // ---------- Majors other than CSE ----------
  // Their rules aren't in this planner, so it goes by what the audit itself says is left.
  // The majors it covers are listed in data/requirements.js. An empty match would let every audit in, so the name steps in for it.
  const majors = () => window.REQUIREMENTS?.majors ?? [];
  const covered = (program) => majors().some((m) => new RegExp(m.match || m.name, "i").test(program));
  const inWords = (list) => (list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`);
  const GE_OTHER = [...FILLS.slice(0, 8), [/^Math(ematical)? and Quantitative|^Mathematical/i, "ge-math"], [/^Natural Science/i, "ge-science"], [/^GE Reflection/i, "ge-reflect"]];
  // Goes up when audits saved by an older version of this page should be added again.
  const READER = 2;
  const NOT_CLASSES = /\bCheck\b|Residency|\bGPA\b|Transfer Credit|Total .*Hours|\s-\s[\d.]+ Hours\b|^ORC /i;

  function programOf(rows) {
    const at = rows.findIndex((r) => r.size < 12.5 && / - [A-Z&]{2,}-[A-Z]{2,}\b/.test(r.main));
    return at >= 0 && at < 20 ? rows[at].main.split(" - ")[0].trim() : "";
  }

  // Classes named in a line, like "CSE 3231 or 3241", and ranges, like "CSE 3000-5999".
  function codesIn(text) {
    const known = new Set(window.REQUIREMENTS?.majorSubjects ?? []);
    const subject = (w) => (w && !/^(ORC|AU|SP|SU|GE|GPA|BS|BA|UG|ABET|THE|AND|OR)$/.test(w) && (/^[A-Z&]{2,10}$/.test(w) || known.has(w.toUpperCase())) ? w.toUpperCase() : "");
    const ranges = [];
    let rest = text.replace(/\b(except|excluding|not including|without)\b.*$/i, "");
    rest = rest.replace(/\b([A-Za-z&]{2,10}) (\d)(?:000|xxx)(?:\s*(?:-|to|through)\s*(\d)(?:999|xxx)|[\s-]*(?:level|or (?:higher|above)|and (?:higher|above)|\+)?)(?!\d)/gi, (all, w, from, to) => {
      const s = subject(w);
      if (!s) return all;
      ranges.push({ subject: s, from: Number(`${from}000`), to: Number(`${to ?? (/level/i.test(all) || /xxx/i.test(all) ? from : 5)}999`) });
      return " ";
    });
    const codes = [];
    let last = "";
    for (const m of rest.matchAll(/(?:\b([A-Za-z&]{2,10}) )?\b(\d{4}(?:\.\d{1,2})?[A-Z]{0,2})(?![\d.]\d)\b/g)) {
      last = subject(m[1]) || (m[1] && !/^(or|and|both|take|from)$/i.test(m[1]) ? "" : last);
      if (last) codes.push(`${last} ${m[2]}`);
    }
    return { codes: [...new Set(codes)], ranges };
  }

  // Turns the audit's indented lines back into a tree.
  function outline(rows) {
    const sections = [];
    let heading = false;
    let stack = [];
    for (const r of rows) {
      if (r.size > 14) { heading = false; sections.push({ title: "", kids: [], skip: true }); continue; }
      if (r.size > 12.5) {
        if (heading) sections[sections.length - 1].title += ` ${r.main}`;
        else sections.push({ title: r.main, kids: [] });
        heading = true; stack = [];
        continue;
      }
      heading = false;
      const section = sections[sections.length - 1];
      if (!section || section.skip) continue;
      const counts = /Courses: \(([^)]*)\)/.exec(r.main)?.[1] ?? "";
      const count = (word) => Number(new RegExp(`(\\d+) ${word}`).exec(counts)?.[1] ?? 0);
      if (/^(Courses|Milestones): \(/.test(r.main)) { section.left = count("remaining"); continue; }
      const taken = r.term || r.grade ? [...r.main.matchAll(COURSE)] : [];
      const title = r.main.replace(/\s*\((Courses|Milestones): .*$/, "").replace(/\s*\(through .*$/, "").replace(/\s*\([\d.]+ hours enrolled\)/g, "").replace(/\s*\([\d.]+ hours?\).*$/, "").replace(/\s+remaining$/, "").trim();
      const node = {
        title, kids: [], taken, through: /\(through /.test(r.main),
        left: taken.length ? 0 : count("remaining") || (/\bremaining$/i.test(r.main) ? 1 : 0),
        has: count("taken") + count("in progress"),
        other: /Milestones: \([^)]*remaining/.test(r.main),
        hours: Number(/\(([\d.]+) hours?\)(?! enrolled)/.exec(r.main)?.[1] ?? 0) || undefined,
        term: termOf(r),
      };
      stack = stack.slice(0, r.depth);
      const parent = stack.filter(Boolean).pop() ?? section;
      parent.kids.push(node);
      stack[r.depth] = node;
    }
    return sections.filter((s) => !s.skip);
  }

  // Some majors list every track, but the totals above them only count one. That's the track to follow.
  function branchOf(n, open) {
    if (open.length < 2 || !open.every((k) => k.kids.length)) return null;
    const exact = open.filter((k) => k.left === n.left);
    if (exact.length === 1) return exact[0];
    if (n.left < 3) return null;
    return [...(exact.length ? exact : open)].sort((a, b) => b.has - a.has || a.left - b.left)[0];
  }

  function readNeeds(rows, program, oldGE) {
    const needs = [];
    const met = new Map();
    const ge = new Set();
    const geDone = new Set();
    const checks = new Set();
    const tracks = [];
    const shortName = (t) => {
      const s = t.replace(/^[A-Z&]{2,10} \d{4}\S*\s+(?=\S)(?!or\b|and\b)/, "").split(" - ")[0].replace(/\s*[-:]\s*(choose|take|pick|select|courses taken)\b.*$/i, "").replace(/[:,]$/, "").trim();
      return /^[A-Z ]{6,}$/.test(s) ? s.toLowerCase().replace(/\b[a-z]/g, (x) => x.toUpperCase()) : s;
    };
    const geOf = (n, inGE) => (inGE && !oldGE ? GE_OTHER.find(([re]) => re.test(n.title))?.[1] : null);
    const deep = (n) => [n, ...n.kids.flatMap(deep)];
    let want = 0;
    let got = 0;
    for (const s of outline(rows)) {
      if (/Unmatched|General Graduation|A Maximum Of|Approved Hours/i.test(s.title)) continue;
      // A part that only counts total hours, like "Mechanical Engineering - 129 Hours", has no classes to plan.
      if (s.kids.length && s.kids.every((k) => NOT_CLASSES.test(k.title))) continue;
      const inGE = /General Education/i.test(s.title);
      const name = inGE ? "General Education Extras" : /Language|Civic Literacy/i.test(s.title) ? "College and State Requirements" : program;
      const trail = [];
      const emit = (n, group, count, all) => {
        const from = all ? deep(n).filter((x) => !x.taken.length) : [n];
        const found = from.map((x) => codesIn(x.title));
        const long = n.title.includes(" - ") ? n.title.slice(n.title.indexOf(" - ") + 3) : "";
        const ways = all ? [...new Set(n.kids.filter((k) => k.left).map((k) => shortName(k.title)))].slice(0, 6) : [];
        got += count;
        needs.push({
          group, name: shortName(n.title) || group, n: count, hours: n.hours, path: (trail.length ? trail : [n.title]).join(" > ").slice(-600),
          codes: [...new Set(found.flatMap((f) => f.codes))], ranges: found.flatMap((f) => f.ranges),
          note: ways.length > 1 ? `Your audit gives more than one way to finish this: ${ways.join("; ")}.` : long ? `Your audit says: ${long}.` : undefined,
        });
      };
      const walk = (n, group, parent) => { trail.push(n.title); step(n, group, parent); trail.pop(); };
      const step = (n, group, parent) => {
        if (NOT_CLASSES.test(n.title)) return;
        const id = geOf(n, inGE);
        if (id) { (n.left ? ge : geDone).add(id); got += n.left; return; }
        for (const m of n.taken) {
          const label = n.through ? shortName(n.title) : parent ? shortName(parent.title) : shortName(n.title);
          const key = `${group}|${label}`;
          if (!met.has(key)) met.set(key, { group, name: label, codes: [] });
          met.get(key).codes.push(`${m[1]} ${m[2]}|${n.term}`);
        }
        if (!n.left && n.other && !n.kids.length) checks.add(shortName(n.title));
        const open = n.kids.filter((k) => k.left && !NOT_CLASSES.test(k.title));
        const sum = open.reduce((t, k) => t + k.left, 0);
        const known = inGE && deep(n).some((k) => k !== n && geOf(k, inGE));
        const one = !known && sum > n.left ? branchOf(n, open) : null;
        if (one) {
          tracks.push({ name: shortName(one.title), others: open.filter((k) => k !== one).map((k) => shortName(k.title)) });
          n.kids.filter((k) => k === one || !open.includes(k)).forEach((k) => walk(k, group, n));
          return;
        }
        if (n.left && !known && (!open.length || sum > n.left)) {
          emit(n, group, n.left, open.length > 0);
          n.kids.filter((k) => !k.left || k.taken.length).forEach((k) => walk(k, group, n));
          return;
        }
        n.kids.forEach((k) => walk(k, group, n));
        if (n.left > sum && open.length && !known) emit(n, group, n.left - sum, false);
      };
      want += s.left ?? 0;
      for (const n of s.kids) walk(n, n.kids.length ? shortName(n.title) : name, null);
      // Some requirements are only a heading and a count, with no lines under them.
      if (s.left && !s.kids.length) emit({ title: s.title.replace(/^General (?=World|Foreign)/, "").replace(/ Requirement$/, ""), kids: [], taken: [] }, name, s.left, false);
    }
    return { needs, met: [...met.values()], ge: [...ge], geDone: [...geDone].filter((id) => !ge.has(id)), checks: [...checks], tracks, want, got };
  }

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
    // OSU's old audit system still makes a one-page PDF that only says to use the new one.
    if (/NO LONGER ACTIVE/i.test(text) && /DEGREEPLANNER\.OSU\.EDU/i.test(text)) throw new AuditError("That PDF is from OSU's old audit system, which is no longer used. Open Buckeye Degree Planner at degreeplanner.osu.edu, run your audit there, and save that one as a PDF.");
    const cse = /BSCSE|CSENG-\s?BS/.test(text);
    const program = cse ? "BS Computer Science and Engineering" : programOf(rows);
    if (!cse && !(program && covered(program))) {
      throw new AuditError(program ? `This planner covers ${inWords(majors().map((m) => m.name))} majors. This audit is for ${program}, so it can't be used here yet. The planner is open source, so anyone can add a major. See "Add Your Major" at github.com/HareIsDare/course-planner-friends.` : "The major on this audit couldn't be read. Try saving it again from OSU's degree audit page.");
    }
    const fillers = cse ? FILLS : GE_OTHER;
    // The General Education rules from Autumn 2022 on have a Launch Seminar, Themes and a Reflection, whatever the heading says.
    const oldGE = !/New General Education|GE Launch Seminar|^Theme: |GE Reflection|Race, Ethnicity,? and Gender Diversity/im.test(text);

    const found = new Map();
    const seen = new Map();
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
      const term = termOf(r);
      const going = /\(In[ -]Progress\)/i.test(r.main) || !r.grade;
      const unmatched = /Unmatched/.test(section);
      for (const m of r.main.matchAll(COURSE)) {
        const loose = !/^\d/.test(m[2]);
        const course = { code: `${m[1]} ${m[2]}`, title: loose ? "Transfer Credit With No Ohio State Match" : m[3].replace(/[:,]$/, ""), hours: Number(m[4]), term, status: going ? "in-progress" : "done" };
        if (!going) course.grade = r.grade.replace(/\s/g, "");
        if (unmatched) {
          const dropped = /does not apply/i.test(r.main);
          if (/Repeated/i.test(r.main) || dropped || FAILED.test(course.grade ?? "")) {
            repeated.push({ code: course.code, title: course.title, hours: course.hours, term, grade: dropped && !/^#/.test(course.grade ?? "") ? `#${course.grade ?? ""}` : course.grade ?? "", retaken: /Repeated/i.test(r.main) });
            continue;
          }
        }
        // Unmatched transfer credit can repeat the same code, so each line in a section counts by itself.
        let key = `${course.code}|${term}`;
        if (loose) { const same = `${section}|${key}`; seen.set(same, (seen.get(same) ?? 0) + 1); key += `|${seen.get(same)}`; }
        const known = found.get(key) ?? course;
        found.set(key, known);
        const fill = (cse || /General Education/i.test(section)) && fillers.find(([re]) => path.some((p) => re.test(p ?? "")));
        if (fill && !known.fills) {
          known.fills = fill[1];
          if (fill[1] === "theme") known.theme = THEMES.find((t) => path.some((p) => letters(p ?? "").includes(letters(t))));
        }
      }
    }
    const courses = [...found.values()];
    const facts = totals(rows);
    // A new student's audit has no classes yet, and says so in its totals.
    const fresh = facts.left?.courses > 0 && facts.taken?.courses === 0 && facts.now?.courses === 0;
    if (!courses.length && !fresh) throw new AuditError("No classes could be read from that audit. Try saving it again from OSU's degree audit page.");
    const audit = { program, courses, oldGE, leftHours: facts.left?.hours };
    if (!cse) {
      const { want, got, ...rest } = readNeeds(rows, program, oldGE);
      Object.assign(audit, rest);
      facts.open = { want, got };
      // Every engineering audit lists the total hours for each major, so use the one that matches.
      const hours = new Map(rows.map((r) => /^(.+?) - ([\d.]+) Hours\b/.exec(r.main)).filter(Boolean).map((m) => [letters(m[1]), Number(m[2])]));
      audit.degreeHours = hours.get(letters(program)) ?? (Number(rows.map((r) => /^(\d{3}) Total Degree Hours \(/.exec(r.main)?.[1]).find(Boolean)) || undefined);
      audit.reader = READER;
    }
    // Some audits count a class without ever naming it, which is common with transfer credit.
    const done = courses.filter((c) => c.status === "done");
    const gap = { courses: (facts.taken?.courses ?? 0) - done.length, hours: (facts.taken?.hours ?? 0) - done.reduce((n, c) => n + c.hours, 0) };
    if (gap.courses > 0 && gap.hours > 0) audit.unlisted = gap;
    if (cse && spec.name && spec.needs.length) audit.spec = { name: spec.name, needs: [...new Set(spec.needs)] };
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
  const isList = (v, ok, max = 400) => v === undefined || (Array.isArray(v) && v.length <= max && v.every(ok));
  const okNeed = (n) => n && isText(n.group, 400) && isText(n.name, 400) && Number.isInteger(n.n) && n.n > 0 && n.n < 60 && (n.hours === undefined || Number.isFinite(n.hours)) && (n.note === undefined || isText(n.note, 3000)) && (n.path === undefined || isText(n.path, 600))
    && Array.isArray(n.codes) && n.codes.every((c) => isText(c, 30)) && Array.isArray(n.ranges) && n.ranges.every((x) => x && isText(x.subject, 12) && Number.isFinite(x.from) && Number.isFinite(x.to));
  const okMet = (m) => m && isText(m.group, 400) && isText(m.name, 400) && Array.isArray(m.codes) && m.codes.every((c) => isText(c, 80));
  const okOther = (a) => isList(a.needs, okNeed) && (a.needs === undefined || (Array.isArray(a.met) && a.met.every(okMet) && Array.isArray(a.ge) && a.ge.every((x) => isText(x, 20)))) && isList(a.checks, (c) => isText(c, 400)) && isList(a.geDone, (x) => isText(x, 20)) && (a.unlisted === undefined || (Number.isFinite(a.unlisted.courses) && Number.isFinite(a.unlisted.hours)))
    && isList(a.tracks, (t) => t && isText(t.name, 400) && Array.isArray(t.others) && t.others.every((x) => isText(x, 400)));
  function readBackup(text) {
    let b;
    try { b = JSON.parse(text); } catch { throw new AuditError("That backup file is damaged and can't be opened."); }
    if (b?.kind !== "degree-planner-backup" || !Array.isArray(b.audit?.courses) || !b.audit.courses.every(okCourse) || !okOther(b.audit) || !(b.grades?.repeated ?? []).every(okCourse) || (b.track !== undefined && !isText(b.track, 20))) {
      throw new AuditError("That isn't a backup from this planner.");
    }
    return { audit: b.audit, grades: b.grades, backup: b };
  }

  return { read, AuditError, READER };
})();
