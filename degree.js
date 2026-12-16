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
  const overlaps = (a, b) => times(a).some((m) => times(b).some((n) =>
    [...m.days].some((d) => n.days.includes(d)) && minutes(m.start) < minutes(n.end) && minutes(n.start) < minutes(m.end) && m.from <= n.to && n.from <= m.to));
  const isOpen = (s) => Boolean(s.seats && s.seats[0] < s.seats[1]);

  // Some lectures and labs name each other in OSU's list. The lecture leads, so its labs sit under it.
  const lead = (s) => (s.type === "Lecture" ? 0 : s.type === "Seminar" ? 1 : 2);
  for (const term of Object.values(window.CLASSES?.terms ?? {})) {
    for (const course of Object.values(term.courses)) {
      const byId = new Map(course.sections.map((s) => [s.id, s]));
      for (const s of [...course.sections].sort((a, b) => lead(a) - lead(b))) s.auto = s.auto.filter((id) => !byId.get(id)?.auto.includes(s.id));
    }
  }

  // Picks one time for each class so nothing overlaps, choosing open seats and later mornings first.
  function pickTimes(codes, courses) {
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
      const cost = ({ set }) => set.reduce((n, s) => n + (isOpen(s) ? 0 : 100) + (times(s).some((m) => minutes(m.start) < 540) ? 10 : 0) + (times(s).some((m) => minutes(m.start) >= 1020) ? 12 : 0), 0);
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
      if (i === choices.length || best.length === choices.length || tries++ > 40000) return;
      for (const way of choices[i]) {
        if (!chosen.some((c) => c.set.some((a) => way.set.some((b) => overlaps(a, b))))) walk(i + 1, [...chosen, way]);
        if (best.length === choices.length) return;
      }
      walk(i + 1, chosen);
    };
    walk(0, []);
    return best.flatMap(({ key, set }) => set.map((s) => `${key}|${s.id}`));
  }

  function build(REQ, DATA, AUDIT, marked = []) {
    const away = AUDIT.away ?? {};
    const courses = AUDIT.courses.map((c) => ({ ...c, hint: c.fills, fills: null }));
    const done = [];
    const left = [];
    const want = (r, codes) => codes.flatMap((o) => courses.filter((c) => !c.fills && (c.code === o || base(c.code) === o || plain(c.code) === o)));
    const use = (r, list) => list.forEach((c) => { c.fills = r.id; });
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
    for (const r of [...REQ.requirements].sort((a, b) => step(a) - step(b))) {
      if (AUDIT.oldGE && r.group === "General education") continue;
      if (marked.includes(r.id)) { results.set(r, { list: [], need: 0, marked: true }); continue; }
      const hinted = courses.filter((c) => !c.fills && c.hint === r.id);
      if (step(r) === 1) {
        const list = want(r, [...r.options, ...(r.also ?? [])]).slice(0, 1);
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
          ? courses.filter((c) => !c.fills && /^CSE [345]\d{3}/.test(c.code) && !REQ.cseElectiveExclude.includes(base(c.code)))
          : want(r, r.options);
        const list = [];
        for (const c of [...hinted, ...fits]) if (!list.includes(c) && total(list) < r.hours) list.push(c);
        settle(r, list, Math.max(0, r.hours - total(list)));
      }
    }

    for (const r of REQ.requirements) {
      const x = results.get(r);
      if (!x) continue;
      if (!x.need) { done.push({ id: r.id, group: r.group, name: r.name, courses: x.list, marked: x.marked, main: r.options[0] }); continue; }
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
      if (AUDIT.spec?.needs?.length) {
        const named = r.options.filter((o) => AUDIT.spec.needs.includes(o));
        if (named.length && r.options.length > 1) {
          entry.prefer = named[0];
          entry.note = `${entry.note ?? ""} Your audit's specialization, ${AUDIT.spec.name}, asks for ${named.join(" and ")}.`.trim();
        }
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

    // ---------- Suggested plan ----------
    const posted = Object.keys(DATA.terms).sort();
    const slots = left.flatMap((r) => r.slots.map((s) => ({ s, r })));
    const first = posted[0];
    const plan = {};
    let picks = {};
    let terms;
    if (AUDIT.suggested) {
      const regular = termsFrom(first, 40).filter((t) => !isSummer(t));
      const free = regular.filter((t) => !away[t]);
      for (const { s, r } of slots) {
        const [course, term] = AUDIT.suggested.slots[s.id] ?? [s.course ?? null, regular[0]];
        plan[s.id] = { course: r.options.length === 1 ? r.options[0] : course, term: free[regular.indexOf(term)] ?? term };
      }
      picks = JSON.parse(JSON.stringify(AUDIT.suggested.picks));
    } else {
      const queue = slots.map(({ s, r }) => ({ s, r, course: s.course ?? (r.kind ? null : r.prefer ?? r.options[0]) })).sort((a, b) => a.r.rank - b.r.rank);
      const isCse = (x) => x.r.kind === "cse-elective" || /^CSE/.test(x.course ?? "");
      const free = termsFrom(first, 60).filter((t) => !isSummer(t) && !away[t]);
      const end = free[free.length - 1];
      const arrange = (most, mostCse) => {
        const waiting = [...queue];
        const placed = new Map();
        const plan = {};
        let count = 0;
        let earned = total(courses.filter((c) => c.status === "done"));
        for (const t of free) {
          if (!waiting.length) break;
          count++;
          const taking = courses.filter((c) => c.status !== "done" && termCode(c.term) === t);
          let hours = total(taking);
          let cse = taking.filter((c) => c.code.startsWith("CSE")).length;
          const before = (c) => have.has(c) || (now.has(c) && now.get(c) < t) || (placed.has(c) && placed.get(c) < t);
          const same = (c) => before(c) || now.has(c) || placed.has(c);
          const past = earned + total(courses.filter((c) => c.status !== "done" && termCode(c.term) < t));
          const ready = (x) => {
            if (x.r.minHours && past < x.r.minHours) return false;
            if (x.r.after && !x.r.after.every(before)) return false;
            if (x.course && DATA.terms[t] && !Object.keys(DATA.terms[t].courses).some((k) => k === x.course || base(k) === x.course)) return false;
            const rule = REQ.prereqs[x.course];
            return !rule || ((rule.before ?? []).every((g) => g.some(before)) && (rule.with ?? []).every((g) => g.some(same)));
          };
          let here = 0;
          for (;;) {
            const i = waiting.findIndex((x) => hours + x.s.hours <= most && !(isCse(x) && cse >= mostCse) && ready(x));
            if (i < 0) break;
            const [x] = waiting.splice(i, 1);
            plan[x.s.id] = { course: x.course, term: t };
            if (x.course) placed.set(x.course, t);
            hours += x.s.hours;
            here += x.s.hours;
            if (isCse(x)) cse++;
          }
          earned += here;
        }
        for (const x of waiting) plan[x.s.id] = { course: x.course, term: end };
        return { plan, count };
      };
      // A heavier semester is only worth it when it saves a whole one.
      const tries = [[16, 3], [16, 4], [17, 3], [17, 4]].map(([most, mostCse]) => arrange(most, mostCse));
      Object.assign(plan, tries.reduce((a, b) => (b.count < a.count ? b : a)).plan);
      if (first && DATA.terms[first]) {
        const codes = slots.map(({ s }) => plan[s.id]).filter((v) => v.term === first && v.course).map((v) => v.course);
        picks = { [first]: pickTimes(codes, DATA.terms[first].courses) };
      }
    }
    const lastUsed = Object.values(plan).map((v) => v.term).sort().pop() ?? first;
    terms = termsFrom(first, 60);
    terms = terms.slice(0, Math.max(9, terms.indexOf(lastUsed) + (AUDIT.suggested ? 1 : 4)));
    return { left, done, courses, have, now, away, plan, picks, terms: terms.map((code) => ({ code, name: termName(code) })) };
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
  return { build, termCode, termName, base, SAMPLE };
})();
