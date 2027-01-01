// Works out what a student still needs from the classes on their audit, then suggests a plan.
window.DEGREE = (() => {
  "use strict";
  const base = (code) => code.replace(/\.\d+[A-Z]*$/, "");
  const plain = (code) => base(code).replace(/(\d)[A-Z]+$/, "$1");
  const SEASON = { Spring: 2, Summer: 4, Autumn: 8 };
  const termCode = (name) => {
    const m = /^(Spring|Summer|Autumn) (\d{4})$/.exec(name ?? "");
    return m ? `1${m[2].slice(2)}${SEASON[m[1]]}` : "";
  };
  const termName = (code) => `${{ 2: "Spring", 4: "Summer", 8: "Autumn" }[code[3]]} 20${code.slice(1, 3)}`;
  const isSummer = (code) => code[3] === "4";
  // The next posted semester this student takes. Summer only counts for students who chose summer classes.
  const coming = (DATA, away, summers) => Object.keys(DATA.terms).sort().find((t) => !away[t] && (!isSummer(t) || summers));
  // How far ahead the planner can reach, in semesters counting summers. It has to fit a one-class pace
  // with every semester a student can mark off, or what's left over gets piled into the last one.
  const FAR = 150;
  function termsFrom(first, count) {
    const list = [first];
    while (list.length < count) {
      const last = list[list.length - 1];
      const year = Number(last.slice(1, 3));
      list.push(last[3] === "2" ? `1${last.slice(1, 3)}4` : last[3] === "4" ? `1${last.slice(1, 3)}8` : `1${String(year + 1).padStart(2, "0")}2`);
    }
    return list;
  }

  const minutes = (t) => {
    const m = /^(\d+):(\d+)\s*([ap])m$/i.exec(t ?? "");
    return m ? (Number(m[1]) % 12 + (m[3].toLowerCase() === "p" ? 12 : 0)) * 60 + Number(m[2]) : null;
  };
  const times = (s) => s.meetings.filter((m) => m.days && minutes(m.start) !== null);
  // Finding times compares the same sections thousands of times, so each one is worked out once.
  const clocks = new WeakMap();
  const clock = (s) => {
    if (!clocks.has(s)) clocks.set(s, times(s).map((m) => ({ days: [...m.days], a: minutes(m.start), b: minutes(m.end), from: m.from, to: m.to })));
    return clocks.get(s);
  };
  const overlaps = (a, b) => clock(a).some((m) => clock(b).some((n) => m.a < n.b && n.a < m.b && m.days.some((d) => n.days.includes(d)) && !(m.from > n.to || n.from > m.to)));
  const isOpen = (s) => Boolean(s.seats && s.seats[0] < s.seats[1]);

  // Some lectures and labs name each other in OSU's list. The lecture leads, so its labs sit under it.
  const lead = (s) => (s.type === "Lecture" ? 0 : s.type === "Seminar" ? 1 : 2);
  function pairUp(course) {
    const byId = new Map(course.sections.map((s) => [s.id, s]));
    for (const s of [...course.sections].sort((a, b) => lead(a) - lead(b))) s.auto = s.auto.filter((id) => !byId.get(id)?.auto.includes(s.id));
  }
  // OSU can post a class before its title, hours or section types are filled in. Blank parts get safe values here,
  // so one unfinished class can't stop the planner. Hours that aren't known stay null and are never guessed.
  const text = (x) => (typeof x === "string" ? x : "");
  const items = (x) => (Array.isArray(x) ? x.filter(Boolean) : []);
  const number = (x) => (Number.isFinite(x) ? x : null);
  function tidyUp(c) {
    for (const k of ["title", "about", "prereq"]) c[k] = text(c[k]);
    for (const k of ["themes", "ge"]) c[k] = items(c[k]);
    c.min = number(c.min) ?? number(c.max);
    c.max = number(c.max) ?? c.min;
    c.sections = items(c.sections).filter((s) => s.id);
    for (const s of c.sections) {
      s.type = text(s.type) || "Section";
      for (const k of ["auto", "teachers", "meetings"]) s[k] = items(s[k]);
      for (const m of s.meetings) if (minutes(m.end) === null) m.start = null;
    }
    pairUp(c);
  }
  for (const term of Object.values(window.CLASSES?.terms ?? {})) for (const [key, c] of Object.entries(term.courses)) if (c) tidyUp(c); else delete term.courses[key];

  // Majors other than CSE need more class lists, so those files only load for the students who use them.
  let loading = null;
  let loaded = false;
  let missed = false; // A class list that did not arrive.
  function loadSubjects() {
    loading ??= Promise.all(window.REQUIREMENTS.majorSubjects.map((s) => new Promise((next) => {
      const el = document.createElement("script");
      // The stamp changes with the data, so the browser never pairs new classes with an old list.
      el.src = `data/subjects/${s}.js?v=${encodeURIComponent(window.CLASSES.stamp ?? window.CLASSES.fetched)}`;
      el.onload = next;
      el.onerror = () => { missed = true; next(); };
      document.head.append(el);
    }))).then(() => {
      for (const file of window.SUBJECTS ?? []) {
        for (const [term, list] of Object.entries(file.terms)) {
          const courses = window.CLASSES.terms[term]?.courses;
          if (courses) for (const [key, c] of Object.entries(list)) if (c && !courses[key]) { tidyUp(c); courses[key] = c; }
        }
      }
      loaded = true;
    });
    return loading;
  }

  // Picks one time for each class so nothing overlaps, choosing open seats and later mornings first.
  // want.early is the earliest start the student likes, in minutes after midnight, and want.days the days they'd rather keep free.
  function pickTimes(codes, courses, most = 40000, want = {}) {
    const choices = codes.map((code) => {
      const ways = [];
      for (const key of Object.keys(courses).filter((k) => k === code || base(k) === code)) {
        const all = courses[key].sections.filter((s) => s.type !== "Independent Study");
        for (const top of all.filter((s) => !s.auto.some((a) => all.some((x) => x.id === a)))) {
          const kids = all.filter((s) => s.auto.includes(top.id));
          let sets = [[top]];
          for (const type of new Set(kids.map((k) => k.type))) {
            sets = sets.flatMap((set) => kids.filter((k) => k.type === type).map((k) => [...set, k])).slice(0, 80);
          }
          ways.push(...sets.map((set) => ({ key, set })));
        }
      }
      const early = want.early || 540;
      const cost = ({ set }) => set.reduce((n, s) => n + (isOpen(s) ? 0 : 100) + (times(s).some((m) => minutes(m.start) < early) ? (want.early ? 30 : 10) : 0) + (times(s).some((m) => minutes(m.start) >= 1020) ? 12 : 0)
        + (want.days && times(s).some((m) => [...m.days].some((d) => want.days.includes(d))) ? 30 : 0), 0);
      // Sections that meet at the same times are the same choice here, so keep only the best one of each.
      const seen = new Set();
      return ways.map((w) => [cost(w), w]).sort((a, b) => a[0] - b[0]).map((x) => x[1]).filter((w) => {
        const when = w.set.flatMap(times).map((m) => `${m.days}${m.start}${m.end}${m.from}`).sort().join();
        return !seen.has(when) && seen.add(when);
      }).slice(0, 80);
    }).filter((list) => list.length).sort((a, b) => a.length - b.length);
    let best = [];
    let tries = 0;
    const walk = (i, chosen) => {
      if (chosen.length > best.length) best = chosen;
      if (i === choices.length || best.length === choices.length || tries++ > most) return;
      for (const way of choices[i]) {
        if (!chosen.some((c) => c.set.some((a) => way.set.some((b) => overlaps(a, b))))) walk(i + 1, [...chosen, way]);
        if (best.length === choices.length) return;
      }
      walk(i + 1, chosen);
    };
    walk(0, []);
    return best.flatMap(({ key, set }) => set.map((s) => `${key}|${s.id}`));
  }

  // The specialization to plan for: the student's own choice, or the one on their audit.
  const letters = (s) => s.toLowerCase().replace(/&|\band\b/g, "").replace(/[^a-z]/g, "");
  // ---------- Majors other than CSE ----------
  // Reads the order of classes from OSU's prereq wording. It's only a guide, so the page always shows the wording too.
  // Words OSU writes before a year or a number that aren't subjects, like "Autumn 2024" or "Concur 2010".
  const NOT_SUBJECTS = /^(?:or|and|the|in|of|to|for|both|either|prereqs?|concur|numbered|autumn|spring|summer|exp|course|courses)$/i;
  // The last two are how OSU misspells them.
  const LONG_NAMES = { CHEMISTRY: "CHEM", MATHEMATICS: "MATH", STATISTICS: "STAT", GEDED: "GENED", MATSCENG: "MATSCEN" };
  function orderFrom(key, text, subjects, exists) {
    const own = key.split(" ")[0];
    const rule = { before: [], with: [] };
    // Some classes have different prereqs for different majors.
    // Old course numbers in brackets are dropped, and the gaps they leave are closed so "2255 (255) or 5520H" still reads as one list.
    const mixed = /\bIf [A-Z]|\bOption 1\b/.test(text);
    const clean = text.replace(/\([^)]*\)/g, "").replace(/\s+(?=[,;.])/g, "").replace(/\s{2,}/g, " ").replace(/\bNot open\b[\s\S]*$/i, "").replace(/\bboth ((?:[A-Za-z]+ )?\S+) and (?:[A-Za-z]+ )?\d\S*/gi, "$1").replace(/\b\d{4}\S* and (\d{4}\S*), or (?=(?:[A-Za-z]+ )?\d{4})/gi, "$1, or ");
    for (const part of clean.split(/(?=\b(?:prereqs?(?: or concur)?|concur)\b)/i)) {
      const groups = /concur/i.test(part.slice(0, 20)) ? rule.with : rule.before;
      let last = [];
      for (const clause of part.split(/;|\.\s+(?=[A-Z])/)) {
        let before = "";
        const made = [];
        for (const full of clause.split(/,?\s+and\s+/i)) {
          const vague = /placement|subscore|standing/i.test(full);
          const chunk = full.replace(/,?\s*(or )?credit for\b.*$/i, "");
          const pieces = chunk.split(/,\s*/).filter((p) => /\d{4}/.test(p));
          const end = pieces[pieces.length - 1] ?? "";
          // "1250, 1260 or 1270" is a list of choices, but "2800, Math 2174 or 2415" is two separate needs.
          const any = pieces.length < 2 || /,\s*or\b/i.test(chunk) || (/^\d{4}\S* or\b/i.test(end) && pieces.slice(0, -1).every((p) => !/ or /i.test(p)));
          let subject = "";
          const lists = pieces.map((p) => [...p.matchAll(/(?:\b([A-Za-z]+) )?\b(\d{4})(\.[\dx]+)?[A-Z]?(?!\d)/g)].map((m) => {
            const word = LONG_NAMES[m[1]?.toUpperCase()] ?? m[1]?.toUpperCase();
            // The first half of a two-part class, like 4901.01 before 4901.02.
            if (`${own} ${m[2]}` === base(key) && /^\.\d+$/.test(m[3] ?? "") && (!word || word === own || !subjects.has(word))) return `${own} ${m[2]}${m[3]}`;
            if (word && subjects.has(word)) { subject = word; return `${subject} ${m[2]}`; }
            // A subject this planner has no classes for, like Anatomy 2300 for a physiology class.
            if (word && /^[A-Z]/.test(m[1]) && !NOT_SUBJECTS.test(word)) { subject = word; return `${subject} ${m[2]}`; }
            // A number on its own belongs to the subject just named, or to this class's own subject.
            if (subject) return `${subject} ${m[2]}`;
            return `${before && exists(`${before} ${m[2]}`) && !exists(`${own} ${m[2]}`) ? before : own} ${m[2]}`;
          }));
          before = subject || before;
          if (!vague) made.push(...(any ? [lists.flat()] : lists).filter((g) => g.length));
        }
        // "Or" after a semicolon is another way to meet what came just before it.
        if (/^\s*or\b/i.test(clause)) last.forEach((g) => g.push(...made.flat()));
        else { groups.push(...made); last = made; }
      }
    }
    const tidy = (list) => list.map((g) => [...new Set(g)].filter((c) => c !== base(key) && c !== key)).filter((g) => g.length);
    const found = { before: tidy(rule.before), with: tidy(rule.with) };
    return mixed ? { before: found.before.length ? [[...new Set(found.before.flat())]] : [], with: [], mixed } : found;
  }

  // Builds the requirement list from what the audit says is left.
  // Many audits leave elective lists unnamed. OSU publishes those lists, so they fill in the gaps.
  const pagesFor = (REQ, AUDIT) => (AUDIT.needs ? (REQ.published ?? []).filter((p) => new RegExp(p.major, "i").test(AUDIT.program)) : []);
  function publishedList(pages, x) {
    if (x.codes.length || x.ranges.length) return null;
    const path = x.path ?? `${x.group} > ${x.name}`;
    const last = path.split(" > ").pop();
    return pages.flatMap((p) => p.lists.map((l) => ({ ...l, url: p.url }))).find((l) => new RegExp(l.name, "i").test(last) && (!l.in || new RegExp(l.in, "i").test(path))) ?? null;
  }

  function auditRules(REQ, DATA, AUDIT) {
    const pages = pagesFor(REQ, AUDIT);
    const all = {};
    for (const t of Object.keys(DATA.terms).sort().reverse()) Object.assign(all, DATA.terms[t].courses);
    const keys = Object.keys(all);
    const subjects = new Set([...REQ.majorSubjects, ...keys.map((k) => k.split(" ")[0])]);
    const bases = new Set(keys.map(base));
    const prereqs = {};
    for (const k of keys) if (all[k].prereq) { const rule = orderFrom(k, all[k].prereq, subjects, (c) => bases.has(c)); prereqs[k] = rule; prereqs[base(k)] ??= rule; }
    const listed = (code) => (all[code] ? code : base(code));
    const info = (code) => all[code] ?? all[keys.find((k) => base(k) === code)];
    const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60);
    const ids = new Map();
    const needs = AUDIT.needs.flatMap((x) => (x.n > 1 && x.codes.length === x.n && !x.ranges.length ? x.codes.map((c) => ({ ...x, n: 1, codes: [c], hours: undefined, name: `${x.name}: ${c}` })) : [x]));
    const made = needs.map((need) => {
      const page = publishedList(pages, need);
      const x = page ? { ...need, codes: page.options, ranges: (page.ranges ?? []).map(([subject, from, to]) => ({ subject, from, to })) } : need;
      let options = [...new Set(x.codes.map(listed))];
      // With no class named, a class with exactly the same title is the one it means.
      if (!options.length && !x.ranges.length && x.n === 1) options = [...new Set(keys.filter((k) => all[k].title && letters(all[k].title) === letters(x.name) && !/H$/.test(k)).map(base))];
      const single = x.n === 1 && options.length === 1 && !x.ranges.length;
      const enough = options.length > x.n || x.ranges.length > 0;
      const name = (/^[A-Z&]+ \d{4}\S*$/.test(x.name) && info(listed(x.name))?.title) || x.name;
      const said = Number(/(\d+) (?:credit )?hours/i.exec(x.path?.split(" > ").pop() ?? "")?.[1] ?? 0) / x.n;
      const each = x.hours ?? page?.hours ?? (said >= 1 && said <= 5 ? Math.ceil(said) : undefined) ?? (options.length && options.length < 4 && !x.ranges.length ? options.map((o) => info(o)?.max).find(Boolean) : undefined) ?? 3;
      let id = `n-${slug(x.group)}-${slug(x.name)}`;
      ids.set(id, (ids.get(id) ?? 0) + 1);
      if (ids.get(id) > 1) id += `-${ids.get(id)}`;
      const levels = [...options.map((o) => Number(/\d/.exec(o)?.[0] ?? 4)), ...x.ranges.map((g) => g.from / 1000)];
      const level = /capstone|senior/i.test(x.name) ? 6 : levels.length ? levels.reduce((a, b) => a + b, 0) / levels.length : 4;
      const open = !single && !enough;
      const mine = single ? AUDIT.courses.find((c) => c.status === "done" && (c.code === options[0] || base(c.code) === options[0])) : null;
      const note = [x.note, page?.note, mine ? `You already have ${mine.code}, but your audit isn't counting it here. Ask your advisor why.` : "", open && !page?.note ? "Your audit doesn't name every class that counts here. Check it with your advisor, then search for the one you want." : single || open || x.n === 1 ? "" : `Pick ${x.n}.`,
        page?.url && options.length + x.ranges.length ? `Your audit doesn't name ${single ? "the class" : "these classes"}, so ${single ? "it comes" : "they come"} from OSU's page for your major.` : ""].filter(Boolean).join(" ");
      return { id, need: true, group: x.group, name, hours: each * x.n, rank: page?.rank ?? level, overlay: page?.overlay, closed: page?.closed, minHours: level === 6 ? 85 : undefined, options, ranges: x.ranges, kind: single ? undefined : open ? "open" : "list", note: note || undefined, slots: Array.from({ length: x.n }, (_, i) => ({ id: `${id}-${i + 1}`, hours: each })) };
    });
    // A math or science class the major still needs also covers that part of General Education.
    const covered = new Set(made.filter((r) => !r.kind).flatMap((r) => info(r.options[0])?.ge ?? []));
    const early = { "ge-launch": 1, "ge-writing": 1.2, "ge-citizen": 3.4, theme: 3.6, "ge-reflect": 6 };
    const general = [...REQ.requirements, ...REQ.otherMajors].filter((r) => r.group === "General education")
      .filter((r) => !(["ge-math", "ge-science"].includes(r.id) && covered.has(r.id)) || AUDIT.geDone?.includes(r.id))
      .map((r) => ({ ...r, rank: early[r.id] ?? 2.4 }));
    return { ...REQ, requirements: [...made, ...general], prereqs, shared: [], degreeHours: AUDIT.degreeHours, specializations: [] };
  }

  function specOf(REQ, AUDIT, choice) {
    if (AUDIT.needs) return null;
    if (choice === "none") return null;
    if (choice) return REQ.specializations.find((s) => s.id === choice) ?? null;
    if (!AUDIT.spec?.name) return null;
    const known = REQ.specializations.find((s) => letters(s.name) === letters(AUDIT.spec.name));
    return { id: known?.id, name: AUDIT.spec.name, requires: [...new Set([...(known?.requires ?? []), ...(AUDIT.spec.needs ?? [])])], pick: known?.pick ?? [] };
  }
  const specCodes = (spec) => new Set(spec ? [...spec.requires, ...spec.pick.flatMap((g) => g.from)] : []);

  // Fills the coming semester to a full-time load, using classes that have seats and prereqs that look met.
  // Full time is 12 to 18 hours. It aims for about 15, starting with what the plan already wanted first.
  function fillFirst({ REQ, DATA, AUDIT, first, plan, queue, courses, have, now, isCse, earned, most = Infinity, want = {} }) {
    const all = DATA.terms[first].courses;
    const keys = Object.keys(all);
    const subjects = new Set([...(REQ.majorSubjects ?? []), ...keys.map((k) => k.split(" ")[0])]);
    const bases = new Set(keys.map(base));
    const met = (c) => have.has(c) || (now.has(c) && now.get(c) < first);
    const already = courses.filter((c) => c.status !== "done" && termCode(c.term) === first);
    const taking = already.reduce((n, c) => n + c.hours, 0);
    // A part-time student gives the most classes they want each semester.
    const heavy = (code) => ((all[code] ?? all[keys.find((k) => base(k) === code)])?.max ?? 3) > 1;
    const room = most - already.filter((c) => c.hours > 1).length;
    const busy = () => codes.filter(heavy).length;
    const set = new Map();
    let codes = [];
    let picks = [];
    const ideas = new Set();
    const held = new Set(queue.filter((x) => x.course).map((x) => base(x.course)));
    const here = (c) => codes.some((x) => x === c || base(x) === c);
    const rows = (list) => list.map((p) => { const [key, id] = p.split("|"); return { key, s: all[key].sections.find((x) => x.id === id) }; });
    const hours = (list, onlyOpen) => {
      const r = rows(list);
      return taking + [...new Set(r.map((x) => x.key))].filter((k) => !onlyOpen || r.every((x) => x.key !== k || isOpen(x.s))).reduce((n, k) => n + (all[k].max ?? 3), 0);
    };
    const wording = (c) => c.prereq.replace(/^Prereq(?: or concur)?:\s*/i, "").split(/(?<=\.)\s+(?=[A-Z])/).filter((s) => !/^(Not open|Cross-?listed|This course|Repeatable|Intended|GE (?!foundation))/i.test(s)).join(" ").trim();
    const wrote = !AUDIT.ge?.includes("ge-writing") && ([...have, ...now.keys()].some((c) => /^ENGLISH 1110/.test(c)) || AUDIT.geDone?.includes("ge-writing") || courses.some((c) => c.fills === "ge-writing"));
    const ready = (key, r) => {
      const c = all[key];
      const text = wording(c);
      const rule = REQ.prereqs[key] ?? REQ.prereqs[base(key)] ?? (text ? orderFrom(key, c.prereq, subjects, (x) => bases.has(x)) : null);
      if (!rule && !text) return true;
      if (!(rule.before ?? []).every((g) => g.some(met)) || !(rule.with ?? []).every((g) => g.some((x) => have.has(x) || (now.has(x) && now.get(x) <= first) || here(x)))) return /^(English 1110|GE foundation writing)/i.test(text) && wrote;
      if ((rule.before ?? []).length + (rule.with ?? []).length) return !["ge", "citizen", "theme"].includes(r.kind) || !/\b(major|minor|honors|admission|enrollment)\b/i.test(text);
      if (!text || REQ.prereqs[key] && !r.need) return true;
      const year = /^(Soph|Jr|Junior|Sr|Senior)\w*\.? standing\.?$/i.exec(text)?.[1].toLowerCase();
      return year ? earned >= { s: 30, j: 60 }[year[0]] + (/^s[er]/.test(year) ? 60 : 0) : /^(Completion of )?(the )?GE foundation writing/i.test(text) && wrote;
    };
    const ODD = /honors|seminar|research|independent|internship|workshop|topics|co-?op|abroad|thesis|individual|practicum/i;
    const odd = (c) => !c.title || ODD.test(c.title);
    const civic = queue.find((x) => x.r.overlay)?.r.options ?? [];
    const covered = (r) => r.overlay && codes.some((c) => r.options.includes(base(c)));
    function ways({ s, r }) {
      const fits = (k) => {
        const c = all[k];
        const named = r.options.includes(k) || r.options.includes(base(k));
        if (r.need || ["hours", undefined].includes(r.kind)) return named || (!odd(c) && (r.ranges ?? []).some((x) => k.startsWith(`${x.subject} `) && Number(/\d{4}/.exec(k)) >= x.from && Number(/\d{4}/.exec(k)) <= x.to));
        if (odd(c) || c.max < 3) return false;
        const other = !(r.taken ?? []).some((t) => k.startsWith(`${t.code.split(" ")[0]} `));
        if (r.kind === "ge") return c.ge?.includes(r.id) && c.max <= 5;
        if (r.kind === "citizen") return c.ge?.includes(r.id) && (c.max >= 4 || (Boolean(r.taken?.length) && other));
        if (r.kind === "theme") return c.themes.length > 0 && (c.max >= 4 || (r.near ?? []).some((n) => c.themes.some((t) => t.endsWith(n.theme)) && !k.startsWith(`${n.not} `)));
        // Blank prereqs on CSE electives don't mean there are none, so only ones with known rules are suggested.
        return r.kind === "cse-elective" && /^CSE [345]/.test(k) && !REQ.cseElectiveExclude.includes(base(k)) && Boolean(REQ.prereqs[k] ?? REQ.prereqs[base(k)]);
      };
      const score = (k) => {
        const open = all[k].sections.filter(isOpen);
        const seats = open.reduce((n, x) => n + x.seats[1] - x.seats[0], 0);
        const level = Number(/\d/.exec(k)[0]);
        const named = r.options.findIndex((o) => o === k || o === base(k));
        return (named >= 0 && r.options.length < 4 ? named * 0.5 : level * (r.need ? 1 : level > 2 ? 2 : 0.3)) - Math.min(seats, 60) / 60 - (all[k].prereq ? 0 : 0.5) - (!r.need && civic.includes(base(k)) ? 3 : 0) + (open.some((x) => !x.session || x.session === "Regular Academic Term") ? 0 : 3);
      };
      return keys.filter((k) => !/[HE]$/.test(k) && ![k, base(k)].some((c) => have.has(c) || now.has(c) || held.has(c)) && fits(k) && all[k].sections.some((x) => x.type !== "Independent Study" && isOpen(x)) && ready(k, r))
        .map((k) => [score(k), k]).sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : 1)).map((x) => x[1]).slice(0, 12);
    }
    const take = (x, code, mustBeOpen) => {
      if (heavy(code) && busy() >= room) return false;
      const next = pickTimes([...codes, code], all, mustBeOpen ? 600 : 3000, want);
      const got = new Set(next.map((p) => base(p.split("|")[0])));
      if (got.size !== codes.length + 1 || hours(next) > 17) return false;
      // Adding a class can move an earlier suggestion to another section, so they're all checked again.
      if (mustBeOpen && rows(next).some((p) => !isOpen(p.s) && (base(p.key) === base(code) || ideas.has(base(p.key))))) return false;
      codes = [...codes, next.map((p) => p.split("|")[0]).find((k) => k === code || base(k) === code) ?? code];
      picks = next;
      if (mustBeOpen) ideas.add(base(code));
      set.set(x.s.id, code);
      held.add(base(code));
      return true;
    };
    const cseCount = () => codes.filter((c) => c.startsWith("CSE")).length;
    const inFirst = (x) => plan[x.s.id].term === first;
    // Classes the plan already placed here go in first, even when they're full, since they're required.
    for (const x of queue.filter((q) => inFirst(q) && q.course)) take(x, x.course, false);
    const general = (x) => ["ge", "citizen", "theme"].includes(x.r.kind);
    const line = [...queue.filter(inFirst), ...queue.filter((q) => !inFirst(q))];
    // No more than two General Education suggestions, unless nothing else fits.
    for (const [x, limit] of [...line.map((x) => [x, 2]), ...line.map((x) => [x, 9])]) {
      if (hours(picks, true) >= 14 || busy() >= room) break;
      if (general(x) && queue.filter((q) => set.has(q.s.id) && general(q)).length >= limit) continue;
      if (set.has(x.s.id) || x.r.minHours || x.r.overlay || covered(x.r) || (x.r.after && !x.r.after.every(met)) || (isCse(x) && cseCount() >= 3)) continue;
      // A 4-hour theme class finishes the theme, so the second spot isn't needed.
      if (x.r.pair && x.r.slots.some((s) => set.has(s.id))) continue;
      const list = x.course ? keys.filter((k) => (k === x.course || base(k) === x.course) && ready(k, x.r)).slice(0, 3) : ways(x);
      list.some((k) => take(x, k, true));
    }
    return { set, picks };
  }

  // Taking one of a few electives leaves fewer spots, and it's the last ones that go away.
  // What was planned there moves up into the spot of the class that was taken, or into an empty one.
  function moveUp({ left, requirements, have, now }, saved) {
    const slots = { ...saved };
    const taken = (v) => Boolean(v.course) && (have.has(v.course) || now.has(v.course));
    for (const r of left) {
      const mine = r.slots.map((s) => s.id);
      const all = requirements.find((x) => x.id === r.id)?.slots.map((s) => s.id) ?? [];
      const gone = Object.keys(slots).filter((id) => !mine.includes(id) && (all.includes(id) || (r.need && id.startsWith(`${r.id}-`) && /^\d+$/.test(id.slice(r.id.length + 1)))))
        .map((id) => slots[id]).filter((v) => v && !taken(v)).sort((a, b) => Boolean(b.course) - Boolean(a.course));
      const free = mine.filter((id) => slots[id] && (!slots[id].course || taken(slots[id])));
      for (const v of gone) {
        const id = free.find((x) => taken(slots[x])) ?? (v.course ? free[0] : null);
        if (!id) continue;
        free.splice(free.indexOf(id), 1);
        // When a later class was taken early, the spot still open is the later one.
        slots[id] = v.course || slots[id].term < v.term ? v : { ...v, term: slots[id].term };
      }
    }
    return slots;
  }

  // ---------- Keeping a plan that no longer works ----------
  // What each class in a plan still has ahead of it, like a prereq that isn't done by then.
  // Needs that no class here could ever meet are left out, since moving a class wouldn't help.
  // placed holds the classes that count as done by then, which is all of them unless some are still waiting.
  function unmet(PLAN, slots, placed = slots) {
    const { have, now, prereqs } = PLAN;
    const reqOf = new Map(PLAN.left.flatMap((r) => r.slots.map((s) => [s.id, r])));
    const planned = Object.values(slots).filter((v) => v.course);
    const is = (o, c) => o.course === c || base(o.course) === c;
    const ready = Object.values(placed).filter((v) => v.course);
    const can = (c) => have.has(c) || now.has(c) || planned.some((o) => is(o, c));
    const done = (c, term, same) => have.has(c) || (now.has(c) && (same ? now.get(c) <= term : now.get(c) < term))
      || ready.some((o) => is(o, c) && (same ? o.term <= term : o.term < term));
    return (id, term, course) => {
      const rule = course && (prereqs[course] ?? prereqs[base(course)]);
      return [...(rule?.before ?? []).map((g) => [g, false]), ...(rule?.with ?? []).map((g) => [g, true]), ...(reqOf.get(id)?.after ?? []).map((c) => [[c], false])]
        .filter(([g, same]) => g.some(can) && !g.some((c) => done(c, term, same))).map(([g]) => `${course ?? id}:${g.join("|")}`);
    };
  }
  // Hours and classes in each semester, counting what the student is already signed up for.
  function loads(PLAN, slots, size) {
    const out = {};
    const count = (term, hours) => { if (term) { const x = (out[term] ??= [0, 0]); x[0] += hours; x[1] += hours > 1 ? 1 : 0; } };
    PLAN.courses.filter((c) => c.status !== "done").forEach((c) => count(termCode(c.term), c.hours));
    for (const [id, v] of Object.entries(slots)) count(v.term, size(id, v));
    return out;
  }
  // How a plan stands now, to compare with after something changes. size(id, slot) gives a slot's hours.
  function standing(PLAN, slots, size) {
    const wrong = unmet(PLAN, slots);
    return {
      ids: Object.keys(slots),
      at: Object.fromEntries(Object.entries(slots).map(([id, v]) => [id, v.term])),
      early: Object.entries(slots).flatMap(([id, v]) => wrong(id, v.term, v.course)),
      load: loads(PLAN, slots, size),
    };
  }
  // Fixes only what newly stopped working since "was": a class now ahead of something it needs, or a semester
  // now over its limit. Every other class stays where the student put it.
  // later holds the first semester a class may go to, and locked holds classes the student is enrolled in.
  function mend(DATA, PLAN, slots, was, size, { later = {}, locked = new Set() } = {}) {
    const out = JSON.parse(JSON.stringify(slots));
    const reqOf = new Map(PLAN.left.flatMap((r) => r.slots.map((s) => [s.id, r])));
    const ids = Object.keys(out).filter((id) => reqOf.has(id));
    const rank = (id) => reqOf.get(id).rank;
    const summers = Number(PLAN.pace.summer) || 0;
    const terms = termsFrom(PLAN.terms[0].code, FAR).filter((t) => !PLAN.away[t] && (!isSummer(t) || summers || ids.some((id) => out[id].term === t)));
    const limit = (t) => (isSummer(t) ? summers : Number(PLAN.pace.classes) || 0);
    const enrolled = loads(PLAN, {}, size);
    // Classes a newer audit brought back, ones the student dropped, and ones left where no semester is.
    const waiting = ids.filter((id) => !was.ids.includes(id) || !terms.includes(out[id].term) || out[id].term < (later[id] ?? ""));
    const kept = ids.filter((id) => !waiting.includes(id));
    const placed = new Set(kept);
    const needs = (id, term) => unmet(PLAN, out, Object.fromEntries([...placed].map((x) => [x, out[x]])))(id, term, out[id].course);
    const load = (t) => [...placed].filter((id) => out[id].term === t).reduce((x, id) => { const n = size(id, out[id]); return [x[0] + n, x[1] + (n > 1 ? 1 : 0)]; }, enrolled[t] ?? [0, 0]);
    const over = (t) => {
      const [hours, classes] = load(t);
      const [h, n] = was.load[t] ?? [0, 0];
      return (hours > 18 && hours > h) || (limit(t) > 0 && classes > limit(t) && classes > n);
    };
    const fits = (id, t) => {
      const [hours, classes] = load(t);
      const n = size(id, out[id]);
      // A class may go back where it was, even if the student had filled that semester past the limit.
      const [h, c] = was.at[id] === t ? was.load[t] ?? [0, 0] : [0, 0];
      return hours + n <= Math.max(18, h) && (!limit(t) || classes + (n > 1 ? 1 : 0) <= Math.max(limit(t), c));
    };
    const offered = (id, t) => { const c = out[id].course; return !c || !DATA.terms[t] || Object.keys(DATA.terms[t].courses).some((k) => k === c || base(k) === c); };
    const takeOut = (id) => { placed.delete(id); waiting.push(id); };
    for (const t of terms) {
      const here = () => [...placed].filter((id) => out[id].term === t && !locked.has(id));
      for (;;) {
        const early = here().find((id) => needs(id, t).some((n) => !was.early.includes(n)));
        if (early) { takeOut(early); continue; }
        if (!over(t)) break;
        // Electives and General Education make room first.
        const last = here().filter((id) => size(id, out[id]) > 0).sort((a, b) => rank(b) - rank(a))[0];
        if (!last) break;
        takeOut(last);
      }
      for (;;) {
        const next = [...waiting].sort((a, b) => rank(a) - rank(b)).find((id) => t >= (later[id] ?? "") && (!isSummer(t) || summers) && offered(id, t) && fits(id, t) && !needs(id, t).length);
        if (!next) break;
        out[next].term = t;
        waiting.splice(waiting.indexOf(next), 1);
        placed.add(next);
      }
    }
    // Anything that can never be ready goes right after the rest.
    for (const id of waiting.splice(0)) {
      const end = ids.filter((x) => placed.has(x)).map((x) => out[x].term).sort().pop() ?? terms[0];
      out[id].term = terms.find((t) => t >= end && fits(id, t)) ?? terms[terms.length - 1];
      placed.add(id);
    }
    return { slots: out, moved: ids.filter((id) => was.ids.includes(id) && was.at[id] !== out[id].term), back: ids.filter((id) => !was.ids.includes(id) && out[id].course) };
  }

  // opts.track is the specialization the student chose. opts.keep is a plan to change as little as possible.
  // opts.pace is how the student wants to go: the most classes each semester (classes), the most in summer (summer),
  // semesters with no classes (off), and the times they like for the coming semester (early, days).
  function build(REQ, DATA, AUDIT, marked = [], opts = {}) {
    const byAudit = Boolean(AUDIT.needs);
    if (byAudit) REQ = auditRules(REQ, DATA, AUDIT);
    const spec = specOf(REQ, AUDIT, opts.track);
    const inSpec = specCodes(spec);
    const pace = opts.pace ?? {};
    const away = { ...(AUDIT.away ?? {}) };
    if (Array.isArray(pace.off)) {
      for (const t of Object.keys(away)) if (!pace.off.includes(t)) delete away[t];
      for (const t of pace.off) away[t] ??= "Time Off";
    }
    const summers = Number(pace.summer) || 0;
    const perTerm = Number(pace.classes) || Infinity;
    const cap = (t) => (isSummer(t) ? summers : perTerm);
    // A 1-hour seminar is light, so it doesn't use up one of the classes a part-time student picked.
    const weight = (hours) => (hours > 1 ? 1 : 0);
    const custom = Boolean(pace.classes || summers || Array.isArray(pace.off));
    const likes = { early: Number(pace.early) || 0, days: typeof pace.days === "string" ? pace.days : "" };
    const courses = AUDIT.courses.map((c) => ({ ...c, hint: c.fills, fills: null }));
    const done = [];
    const left = [];
    const want = (r, codes) => codes.flatMap((o) => courses.filter((c) => !c.fills && (c.code === o || base(c.code) === o || plain(c.code) === o)));
    const use = (r, list) => list.forEach((c) => { c.fills ??= r.id; });
    const total = (list) => list.reduce((n, c) => n + c.hours, 0);
    const cut = (r, hours) => {
      const slots = [];
      for (const s of r.slots) { if (hours > 0) slots.push({ ...s, hours: Math.min(s.hours, hours) }); hours -= s.hours; }
      return slots;
    };
    const results = new Map();
    const settle = (r, list, need) => { use(r, list); results.set(r, { list, need }); };

    // Exact classes first, then General Education as the audit lists it, then electives from what's left over.
    const kinds = { hours: 3, "cse-elective": 3, ge: 2, citizen: 2, theme: 2 };
    const step = (r) => kinds[r.kind] ?? 1;
    const general = new Set(REQ.requirements.filter((r) => r.group === "General education").map((r) => r.id));
    for (const r of [...REQ.requirements].sort((a, b) => step(a) - step(b))) {
      if (AUDIT.oldGE && r.group === "General education") continue;
      if (marked.includes(r.id)) { results.set(r, { list: [], need: 0, marked: true }); continue; }
      if (r.need) { settle(r, [], r.hours); continue; }
      // The audit can count one class for the major and for the General Education part it's listed under.
      const hinted = courses.filter((c) => c.hint === r.id && (!c.fills || (r.group === "General education" && !general.has(c.fills))));
      if (step(r) === 1) {
        const list = [...want(r, [...r.options.filter((o) => inSpec.has(o)), ...r.options, ...(r.also ?? [])]), ...(general.has(r.id) ? hinted : [])].slice(0, 1);
        settle(r, list, list.length ? 0 : r.hours);
      } else if (r.kind === "ge") {
        const list = hinted.length ? hinted : want(r, r.options).slice(0, 1);
        settle(r, list, list.length ? 0 : r.hours);
      } else if (r.kind === "citizen" || r.kind === "theme") {
        const pair = (c) => hinted.some((x) => x !== c && (r.kind === "citizen" || !c.theme || x.theme === c.theme));
        const full = hinted.some((c) => c.hours >= 4 || pair(c));
        settle(r, hinted, full ? 0 : hinted.length ? 3 : r.hours);
      } else {
        const fits = r.kind === "cse-elective"
          ? courses.filter((c) => !c.fills && /^CSE [345]\d{3}/.test(c.code) && (inSpec.has(base(c.code)) || !REQ.cseElectiveExclude.includes(base(c.code))))
          : want(r, r.options);
        const list = [];
        for (const c of [...hinted, ...fits]) if (!list.includes(c) && total(list) < r.hours) list.push(c);
        settle(r, list, Math.max(0, r.hours - total(list)));
      }
    }

    if (byAudit) {
      // The audit decides which General Education parts are still open.
      for (const [r, x] of results) {
        if (r.need || x.marked) continue;
        if (!AUDIT.ge.includes(r.id)) { if (x.list.length) x.need = 0; else if (AUDIT.geDone?.includes(r.id)) { x.need = 0; x.counted = true; } else results.delete(r); }
        else x.need ||= Math.min(3, r.hours);
      }
      AUDIT.met.forEach((m, i) => {
        const list = courses.filter((c) => m.codes.includes(`${c.code}|${c.term}`));
        // The same class can sit under two headings with the same name.
        if (list.length && !done.some((d) => d.name === m.name && d.courses.length === list.length && d.courses.every((c) => list.includes(c)))) { list.forEach((c) => { c.fills = `m-${i}`; }); done.push({ id: `m-${i}`, group: m.group, name: m.name, courses: list }); }
      });
    }
    for (const r of REQ.requirements) {
      const x = results.get(r);
      if (!x) continue;
      if (!x.need) { done.push({ id: r.id, group: r.group, name: r.name, courses: x.list, marked: x.marked, counted: x.counted, main: byAudit && r.kind ? undefined : r.options[0] }); continue; }
      const slots = r.kind ? cut(r, x.need) : r.slots;
      const entry = { ...r, hours: x.need, slots, taken: x.list };
      if (r.kind === "theme" || r.kind === "citizen") entry.pair = !x.list.length;
      if (r.kind === "theme" && x.list.length) {
        entry.near = x.list.filter((c) => c.theme).map((c) => ({ theme: c.theme, not: c.code.split(" ")[0] }));
        const names = entry.near.map((n) => n.theme);
        entry.note = names.length
          ? `You have ${names.map((n) => `${/^[AEIOU]/.test(n) ? "an" : "a"} ${n} class`).join(" and ")}. Take a 3-hour class in ${names.length > 1 ? "one of those themes" : "that theme"} from another department, or a single 4-hour class in any of these themes.`
          : r.note;
      } else if (r.kind && x.list.length) {
        entry.note = `You have ${x.list.map((c) => c.code).join(" and ")} so far. ${r.note ?? ""}`.trim();
      }
      const named = spec && !r.kind && r.options.length > 1 ? r.options.find((o) => spec.requires.includes(o)) : null;
      if (named) {
        entry.prefer = entry.named = named;
        entry.note = `Your specialization, ${spec.name}, needs ${named}.`;
      }
      left.push(entry);
    }
    for (const s of REQ.shared) {
      const from = done.find((r) => r.id === s.from);
      if (from && !AUDIT.oldGE) done.push({ id: s.id, group: s.group, name: s.name, courses: from.courses, marked: from.marked });
    }
    const spare = courses.filter((c) => !c.fills);
    if (spare.length) { use({ id: "extra" }, spare); done.push({ id: "extra", group: "Extra credit hours", name: "Classes not filling a requirement", courses: spare }); }

    // Which classes count toward prereqs. Classes still being taken count once their semester is over.
    const have = new Set();
    const now = new Map();
    const learn = (code, c) => {
      for (const k of [code, base(code), plain(code)]) {
        if (!c || c.status === "done") have.add(k); else now.set(k, termCode(c.term));
      }
    };
    courses.forEach((c) => learn(c.code, c));
    for (const r of done) if (r.main) r.courses.length ? r.courses.forEach((c) => learn(r.main, c)) : learn(r.main);

    // ---------- Specialization ----------
    const single = left.filter((r) => !r.kind);
    const choiceOf = (r) => r.prefer ?? r.options[0];
    const planned = new Set([...have, ...now.keys(), ...single.filter((r) => r.id !== "capstone").map(choiceOf)]);
    const reachable = (code) => (REQ.prereqs[code]?.before ?? []).every((g) => g.some((c) => planned.has(c)));
    const capstone = single.find((r) => r.id === "capstone");
    if (capstone && !reachable(choiceOf(capstone))) capstone.prefer = capstone.options.find(reachable) ?? capstone.options[0];
    const wants = [];
    if (spec) {
      const got = (c) => have.has(c) || now.has(c);
      wants.push(...spec.requires.filter((c) => !got(c) && !single.some((r) => choiceOf(r) === c)));
      wants.forEach((c) => planned.add(c));
      const used = new Set();
      const offered = (code) => Object.values(DATA.terms).some((t) => Object.keys(t.courses).some((k) => base(k) === code));
      for (const g of spec.pick) {
        let need = g.n;
        for (const c of g.from) if (need && got(c) && !used.has(c)) { used.add(c); need--; }
        const score = (c) => (REQ.prereqs[c] && reachable(c) ? 0 : 2) + (offered(c) ? 0 : 1);
        const ways = g.from.filter((c) => !got(c) && !used.has(c) && !wants.includes(c) && !REQ.cseElectiveExclude.includes(c));
        // A class the student already planned comes before a new suggestion.
        const mine = new Set(Object.values(opts.keep?.slots ?? {}).map((v) => v.course && base(v.course)));
        for (const c of ways.sort((a, b) => mine.has(b) - mine.has(a) || score(a) - score(b)).slice(0, need)) { used.add(c); wants.push(c); }
      }
    }
    const tech = left.find((r) => r.kind === "cse-elective");
    // Classes the specialization needs that don't fit in the CSE elective hours still open.
    const spill = wants.splice(tech?.slots.length ?? 0);
    if (tech && spec && inSpec.size) tech.note = `${specText(spec)} ${tech.note}`;

    // ---------- Suggested plan ----------
    const posted = Object.keys(DATA.terms).sort();
    const slots = left.flatMap((r) => r.slots.map((s) => ({ s, r })));
    // The list of semesters starts at the first one posted. Suggestions are for the first one the student takes.
    const first = coming(DATA, away, summers) ?? posted[0];
    const plan = {};
    let picks = {};
    const filled = [];
    const unlisted = AUDIT.unlisted?.hours ?? 0;
    let terms;
    let keep = opts.keep;
    if (AUDIT.suggested && !keep && !custom) {
      const regular = termsFrom(posted[0], 40).filter((t) => !isSummer(t));
      const free = regular.filter((t) => !away[t]);
      for (const { s, r } of slots) {
        const [course, term] = AUDIT.suggested.slots[s.id] ?? [s.course ?? null, regular[0]];
        plan[s.id] = { course: r.options.length === 1 ? r.options[0] : course, term: free[regular.indexOf(term)] ?? term };
      }
      picks = JSON.parse(JSON.stringify(AUDIT.suggested.picks));
      if (opts.track && opts.track !== "none") keep = { slots: JSON.parse(JSON.stringify(plan)), picks };
    }
    if (!AUDIT.suggested || keep || custom) {
      // The coming semester stays put, so nothing already scheduled gets moved. So does a class put in a summer before it.
      const settledIn = (t) => t === first || (t >= posted[0] && t < first && !away[t]);
      const queue = slots.map(({ s, r }) => ({ s, r, course: s.course ?? (r.kind ? null : choiceOf(r)) })).sort((a, b) => a.r.rank - b.r.rank);
      const old = moveUp({ left, requirements: REQ.requirements, have, now }, keep?.slots);
      for (const x of queue) {
        const was = old[x.s.id]?.course;
        if (!was || have.has(base(was)) || now.has(base(was))) continue;
        const stays = settledIn(old[x.s.id].term) || inSpec.has(base(was)) || !keep.drop?.has(base(was));
        if (x.r.kind ? stays : stays && !x.r.named && x.r.options.includes(base(was)) && (x.r.id !== "capstone" || reachable(base(was)))) x.course = was;
      }
      const open = queue.filter((x) => x.r === tech && !wants.includes(x.course && base(x.course)));
      const late = (x) => old[x.s.id]?.term ?? "";
      open.sort((a, b) => Boolean(a.course) - Boolean(b.course) || (keep ? (late(a) < late(b) ? 1 : -1) : 0));
      for (const c of wants) if (!queue.some((x) => x.course && base(x.course) === c)) open.shift().course = c;
      // With only a few ways to fill a spot, later classes wait for it even before one is picked.
      const gives = (x) => (x.course ? [x.course, base(x.course)] : byAudit && x.r.slots.length === 1 && !x.r.ranges?.length && x.r.options.length < 4 ? x.r.options : []);
      const can = new Set([...have, ...now.keys(), ...queue.flatMap(gives)]);
      const possible = (g) => g.some((c) => can.has(c));
      if (byAudit) {
        // A class that later ones depend on goes ahead of others at its level.
        const order = new Map(queue.map((x) => [x, x.r.rank]));
        for (const x of queue) {
          const opens = queue.filter((o) => o !== x && o.course && [...(REQ.prereqs[o.course] ?? REQ.prereqs[base(o.course)])?.before ?? []].some((g) => !g.some((c) => have.has(c) || now.has(c)) && g.some((c) => gives(x).includes(c))));
          if (opens.length) order.set(x, Math.min(x.r.rank, ...opens.map((o) => o.r.rank - 0.6)));
        }
        queue.sort((a, b) => order.get(a) - order.get(b));
      }
      // How many classes in a plan come before something they need.
      const early = (p) => slots.reduce((n, { s }) => {
        const v = p[s.id];
        const rule = v?.course && (REQ.prereqs[v.course] ?? REQ.prereqs[base(v.course)]);
        const by = (c, same) => have.has(c) || (now.has(c) && (same ? now.get(c) <= v.term : now.get(c) < v.term)) || Object.values(p).some((o) => o.course && base(o.course) === c && (same ? o.term <= v.term : o.term < v.term));
        return rule ? n + [...(rule.before ?? []).map((g) => [g, false]), ...(rule.with ?? []).map((g) => [g, true])].filter(([g, same]) => possible(g) && !g.some((c) => by(c, same))).length : n;
      }, 0);
      const swapped = keep && slots.every(({ s }) => old[s.id]) ? Object.fromEntries(queue.map((x) => [x.s.id, { course: x.course, term: old[x.s.id].term }])) : null;
      // Classes left in a semester that's over need a new place, so then the whole plan is arranged again.
      const simple = swapped && early(swapped) <= early(old) && Object.values(swapped).every((v) => v.term >= posted[0]);
      const fixed = new Map(keep ? queue.filter((x) => settledIn(old[x.s.id]?.term)).map((x) => [x.s.id, old[x.s.id].term]) : []);
      const isCse = (x) => x.r.kind === "cse-elective" || /^CSE/.test(x.course ?? "");
      const free = termsFrom(first, FAR).filter((t) => (!isSummer(t) || summers) && !away[t]);
      const end = free[free.length - 1];
      // Two classes that must be taken together, like a lecture and its separate lab.
      const asks = (a, b) => [a, base(a)].some((k) => REQ.prereqs[k]?.with?.some((g) => g.includes(b) || g.includes(base(b))));
      const together = (a, b) => byAudit && asks(a, b) && asks(b, a);
      let pinned = false;
      const arrange = (most, mostCse) => {
        // A capstone waits for 85 hours, or for everything else when the plan never gets that high.
        const most1 = total(courses) + unlisted + queue.filter((x) => !x.r.minHours).reduce((n, x) => n + x.s.hours, 0);
        const waiting = queue.filter((x) => !fixed.has(x.s.id));
        const placed = new Map();
        const plan = {};
        let settled = 0;
        for (const x of queue.filter((q) => fixed.has(q.s.id))) { const term = fixed.get(x.s.id); plan[x.s.id] = { course: x.course, term }; settled += x.s.hours; gives(x).forEach((c) => placed.set(c, term)); }
        let count = 0;
        let earned = unlisted + total(courses.filter((c) => c.status === "done"));
        for (const t of free) {
          if (!waiting.length) break;
          count++;
          if (t === first && (keep || pinned)) { earned += settled; continue; }
          const taking = courses.filter((c) => c.status !== "done" && termCode(c.term) === t);
          let hours = total(taking);
          let cse = taking.filter((c) => c.code.startsWith("CSE")).length;
          let classes = taking.filter((c) => weight(c.hours)).length;
          const before = (c) => have.has(c) || (now.has(c) && now.get(c) < t) || (placed.has(c) && placed.get(c) < t);
          const same = (c) => before(c) || (now.has(c) && now.get(c) <= t) || placed.has(c);
          const pair = (o, c) => together(o, c) && (REQ.prereqs[o]?.before ?? []).every((g) => !possible(g) || g.some(before));
          const past = earned + total(courses.filter((c) => c.status !== "done" && termCode(c.term) < t));
          const ready = (x) => {
            if (x.r.minHours && past < Math.min(x.r.minHours, most1)) return false;
            // Nothing goes in the coming semester unless what OSU lists before it is done.
            const blocked = (c) => [...(REQ.prereqs[c]?.before ?? []), ...(REQ.prereqs[c]?.with ?? [])].some((g) => (t === first && !possible(g)) || (possible(g) && !g.some((o) => same(o) || pair(o, c))));
            if (byAudit && x.course && t === first && blocked(x.course)) return false;
            // A choice waits until at least one of its classes could be taken.
            if (byAudit && !x.course && x.r.options.length && t !== end && x.r.options.every(blocked)) return false;
            if (x.r.after && !x.r.after.every(before)) return false;
            if (x.course && DATA.terms[t] && !Object.keys(DATA.terms[t].courses).some((k) => k === x.course || base(k) === x.course)) return false;
            const rule = REQ.prereqs[x.course];
            return !rule || ((rule.before ?? []).every((g) => !possible(g) || g.some(before)) && (rule.with ?? []).every((g) => !possible(g) || g.some((o) => same(o) || pair(o, x.course))));
          };
          let here = 0;
          for (;;) {
            const i = waiting.findIndex((x) => hours + x.s.hours <= most && classes + weight(x.s.hours) <= cap(t) && !(isCse(x) && cse >= mostCse) && ready(x));
            if (i < 0) break;
            const [x] = waiting.splice(i, 1);
            plan[x.s.id] = { course: x.course, term: t };
            gives(x).forEach((c) => placed.set(c, t));
            hours += x.s.hours;
            here += x.s.hours;
            classes += weight(x.s.hours);
            if (isCse(x)) cse++;
          }
          earned += here;
        }
        if (byAudit && waiting.length) {
          // Anything that couldn't be placed goes after the rest, not years away.
          let i = free.indexOf(Object.values(plan).map((v) => v.term).sort().pop() ?? first) + 1;
          let hours = 0;
          let classes = 0;
          for (const x of waiting.splice(0)) {
            if (hours + x.s.hours > most || classes + weight(x.s.hours) > cap(free[Math.min(i, free.length - 1)])) { i++; hours = 0; classes = 0; }
            plan[x.s.id] = { course: x.course, term: free[Math.min(i, free.length - 1)] };
            hours += x.s.hours;
            classes += weight(x.s.hours);
          }
        }
        for (const x of waiting) plan[x.s.id] = { course: x.course, term: end };
        return { plan, count };
      };
      // A heavier semester is only worth it when it saves a whole one.
      if (simple) Object.assign(plan, swapped);
      // Between plans that take the same time, the one that stays full time in every semester is better.
      const lightest = (p) => { const load = {}; for (const x of queue) load[p[x.s.id].term] = (load[p[x.s.id].term] ?? 0) + x.s.hours; return Math.min(12, ...Object.entries(load).filter(([t]) => t !== first).map((e) => e[1])); };
      const shortest = () => [[16, 3], [16, 4], [17, 3], [17, 4], ...(byAudit ? [[15, 4], [14, 4], [13, 4]] : [])].map(([most, mostCse]) => arrange(most, mostCse)).reduce((a, b) => (b.count < a.count || (byAudit && b.count === a.count && lightest(b.plan) > lightest(a.plan)) ? b : a)).plan;
      if (!simple) Object.assign(plan, shortest());
      if (keep) {
        const gone = new Set(queue.filter((x) => old[x.s.id]?.course && old[x.s.id].course !== x.course).map((x) => base(old[x.s.id].course)));
        queue.forEach((x) => x.course && gone.delete(base(x.course)));
        picks = Object.fromEntries(Object.entries(keep.picks ?? {}).map(([t, list]) => [t, list.filter((p) => !gone.has(base(p.split("|")[0])))]));
      } else if (DATA.terms[first] && !away[first] && cap(first)) {
        const full = fillFirst({ REQ, DATA, AUDIT, first, plan, queue, courses, have, now, isCse, earned: unlisted + total(courses), most: cap(first), want: likes });
        picks = { [first]: full.picks };
        // The coming semester is now set, so the rest is arranged around it.
        for (const x of queue) if (full.set.has(x.s.id)) { if (!x.course) filled.push(x.s.id); x.course = full.set.get(x.s.id); fixed.set(x.s.id, first); }
        // A 4-hour theme class finishes its theme, so the second spot doesn't take up room. It waits in the last semester.
        const spare = queue.filter((x) => x.r.pair && !full.set.has(x.s.id) && x.r.slots.some((s) => full.set.has(s.id)));
        for (const x of spare) { queue.splice(queue.indexOf(x), 1); delete plan[x.s.id]; }
        // Choices the student still has to make keep their place here when there's room.
        // Classes the student already signed up for there take up room too.
        const enrolled = courses.filter((c) => c.status !== "done" && termCode(c.term) === first);
        const busy = enrolled.reduce((n, c) => n + weight(c.hours), 0);
        let load = queue.reduce((n, x) => n + (fixed.has(x.s.id) ? x.s.hours : 0), 0) + total(enrolled);
        let count = queue.filter((x) => fixed.has(x.s.id)).reduce((n, x) => n + weight(x.s.hours), 0) + busy;
        for (const x of queue) if (!x.course && plan[x.s.id].term === first && load + x.s.hours <= 17 && count + weight(x.s.hours) <= cap(first)) { fixed.set(x.s.id, first); load += x.s.hours; count += weight(x.s.hours); }
        pinned = true;
        const ends = (p) => Object.values(p).map((v) => v.term).sort().pop();
        let next = shortest();
        if (ends(next) > ends(plan)) {
          // Waiting on a required class whose times didn't fit would add a semester, so it stays in this one.
          const stay = queue.filter((x) => x.course && plan[x.s.id].term === first && !fixed.has(x.s.id));
          if ([...queue.filter((x) => fixed.has(x.s.id)), ...stay].reduce((n, x) => n + x.s.hours, 0) + total(enrolled) <= 18 && [...queue.filter((x) => fixed.has(x.s.id)), ...stay].reduce((n, x) => n + weight(x.s.hours), 0) + busy <= cap(first)) {
            stay.forEach((x) => fixed.set(x.s.id, first));
            next = shortest();
          }
        }
        Object.assign(plan, next);
        for (const x of spare) plan[x.s.id] = { course: null, term: ends(plan) ?? first };
      }
    }
    const lastUsed = Object.values(plan).map((v) => v.term).sort().pop() ?? first;
    terms = termsFrom(posted[0], FAR);
    terms = terms.slice(0, Math.max(9, terms.indexOf(lastUsed) + (AUDIT.suggested ? 1 : 4)));
    return { left, done, courses, have, now, away, pace, plan, picks, filled, pages: pagesFor(REQ, AUDIT), spec, inSpec, spill, byAudit, requirements: REQ.requirements, prereqs: REQ.prereqs, degreeHours: REQ.degreeHours, terms: terms.map((code) => ({ code, name: termName(code) })) };
  }

  const join = (items, word) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} ${word} ${items[items.length - 1]}`);
  function specText(spec) {
    const picks = spec.pick.map((g) => `${g.n} of ${join(g.from, "or")}`);
    return `${spec.name} needs ${[spec.requires.length ? join(spec.requires, "and") : "", ...picks].filter(Boolean).join(", plus ")}.`;
  }

  // A made-up student, for anyone who wants to look around first.
  const c = (code, title, hours, term, grade, fills, theme) => ({ code, title, hours, term, status: grade ? "done" : "in-progress", grade, fills, theme });
  const SAMPLE = {
    program: "BS Computer Science and Engineering", sample: true,
    courses: [
      c("ENGR 1100.06", "Engineering Survey", 1, "Autumn 2025", "A"), c("ENGR 1181.01", "Fundamentals of Engineering I", 2, "Autumn 2025", "A-"),
      c("MATH 1151", "Calculus I", 5, "Autumn 2025", "B+"), c("CSE 1223", "Introduction to Computer Programming in Java", 3, "Autumn 2025", "A"),
      c("GENED 1201", "GE Launch Seminar", 1, "Autumn 2025", "S"), c("ENGLISH 1110.01", "First-Year English Composition", 3, "Autumn 2025", "B+", "ge-writing"),
      c("ENGR 1182.01", "Fundamentals of Engineering II", 2, "Spring 2026", "A"), c("MATH 1172", "Engineering Mathematics A", 5, "Spring 2026", "B"),
      c("CSE 2221", "Software I: Software Components", 4, "Spring 2026", "A-"), c("SOCIOL 1101", "Introductory Sociology", 3, "Spring 2026", "B+", "ge-social"),
      c("CSE 2231", "Software II: Software Development and Design", 4, "Autumn 2026"), c("CSE 2321", "Foundations I: Discrete Structures", 3, "Autumn 2026"),
      c("PHYSICS 1250", "Mechanics, Work and Energy, Thermal Physics", 5, "Autumn 2026"), c("THEATRE 2100", "Introduction to Theatre", 3, "Autumn 2026", undefined, "ge-arts"),
    ],
  };
  return { build, moveUp, standing, mend, loadSubjects, hasSubjects: () => loaded, missedSubjects: () => missed, specOf, specCodes, specText, termCode, termName, termsFrom, FAR, isSummer, coming, base, SAMPLE };
})();
