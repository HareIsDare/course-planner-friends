(function start() {
  "use strict";
  const DATA = window.CLASSES;
  const D = window.DEGREE;
  const app = document.getElementById("app");

  // The folder copy opens from a file or a local server, and has its own "Update classes" file.
  const LOCAL = /^(localhost|127\.0\.0\.1|)$/.test(location.hostname);
  if (!window.REQUIREMENTS || !DATA || !D || !window.AUDIT_READER || !window.SCHEDULE_READER) {
    app.textContent = LOCAL ? "Some files are missing. Check the data folder, then double-click “Update classes” and reload this page."
      : "Part of the planner didn't load. Check your connection, then reload this page.";
    return;
  }

  // ---------- Saved choices ----------
  // Everything is saved in this browser only. Adding ?visitor to the address shows what a new person sees,
  // with its own separate storage, so it can't change your plan.
  const VISITOR = /[?&]visitor\b/.test(location.search);
  const keyName = (name) => `${VISITOR ? "visitor-" : ""}degree-planner-${name}`;
  const KEYS = { state: keyName("v1"), audit: keyName("audit"), marked: keyName("marked"), gpa: keyName("gpa"), grades: keyName("show-grades"), track: keyName("track"), pace: keyName("pace") };
  const read = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
  // How the student wants to go: the most classes a semester, summer classes, semesters off, a goal and class times.
  const TERM_CODE = /^1\d\d[248]$/;
  function cleanPace(p) {
    const out = {};
    if (!p || typeof p !== "object") return out;
    if ([1, 2, 3, 4].includes(p.classes)) out.classes = p.classes;
    if ([1, 2, 3].includes(p.summer)) out.summer = p.summer;
    if (Array.isArray(p.off) && p.off.length <= 40 && p.off.every((t) => TERM_CODE.test(t))) out.off = [...new Set(p.off)].sort();
    if (TERM_CODE.test(p.by ?? "")) out.by = p.by;
    if ([540, 600, 660, 720].includes(p.early)) out.early = p.early;
    if (typeof p.days === "string" && /^[MTWRF]{1,4}$/.test(p.days)) out.days = p.days;
    return out;
  }

  // An uploaded audit comes first. Without one, the planner uses the private files in the data folder, if they're there.
  // Old or damaged saved data is cleaned as it is read, so it can't keep the page from opening.
  const texts = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);
  const readPicks = (v) => (v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([t, list]) => [t, texts(list)])) : null);
  const kept = read(KEYS.audit);
  const SAVED = Array.isArray(kept?.audit?.courses) && kept.audit.courses.every((c) => typeof c?.code === "string") ? kept : null;
  const OWN = !VISITOR && Boolean(window.MY_AUDIT);
  const AUDIT = SAVED?.audit ?? (OWN ? window.MY_AUDIT : { courses: [] });
  // Other majors use extra class lists, which load before anything is worked out.
  // So do schedules with a class from one of those lists.
  const needsLists = () => Object.entries(readPicks(read(KEYS.state)?.picks) ?? {}).some(([t, list]) => DATA.terms[t] && list.some((p) => !DATA.terms[t].courses[p.split("|")[0]]))
    // A class can also be in the plan with no time picked.
    || Object.values(read(KEYS.state)?.slots ?? {}).some((v) => typeof v?.course === "string" && DATA.terms[v.term] && !Object.keys(DATA.terms[v.term].courses).some((k) => k === v.course || D.base(k) === v.course));
  const ELSEWHERE = needsLists();
  if ((AUDIT.needs || ELSEWHERE) && !D.hasSubjects()) { D.loadSubjects().then(start); return; }
  const NEW = !SAVED && !OWN;
  const GRADES = SAVED ? SAVED.grades ?? null : OWN ? window.MY_GRADES ?? null : null;
  const marked = texts(read(KEYS.marked));
  // The specialization chosen here. Empty means the one on the audit, if it has one.
  const TRACK = texts([read(KEYS.track)])[0] ?? "";
  const PACE = cleanPace(read(KEYS.pace));
  const PLAN = D.build(window.REQUIREMENTS, DATA, AUDIT, marked, { track: TRACK, pace: PACE });
  const REQ = { ...window.REQUIREMENTS, cseElectiveExclude: window.REQUIREMENTS.cseElectiveExclude.filter((c) => !(PLAN.spec?.requires ?? []).includes(c) || PLAN.left.some((r) => !r.kind && r.options.includes(c))), requirements: PLAN.requirements, prereqs: PLAN.prereqs, degreeHours: PLAN.degreeHours, left: PLAN.left, done: PLAN.done, draftPicks: PLAN.picks, planTerms: PLAN.terms };
  const COURSES = PLAN.courses.map((c) => ({ ...c, grade: c.grade ?? GRADES?.grades?.[c.code] }));
  const SLOTS = REQ.left.flatMap((r) => r.slots.map((s) => ({ ...s, req: r })));

  // Semesters away keep their place on the page, and their classes move to the next ones available.
  const AWAY = PLAN.away;
  const awayKey = Object.keys(AWAY).sort().join();
  const regular = REQ.planTerms.filter((t) => !/Summer/.test(t.name)).map((t) => t.code);
  const free = regular.filter((c) => !AWAY[c]);
  const moved = (term) => free[regular.indexOf(term)] ?? term;

  function freshState() {
    return { slots: JSON.parse(JSON.stringify(PLAN.plan)), picks: JSON.parse(JSON.stringify(REQ.draftPicks)), away: awayKey };
  }
  function loadState() {
    const base = freshState();
    const saved = read(KEYS.state);
    if (!saved) return base;
    const slots = D.moveUp(PLAN, saved.slots);
    const first = REQ.planTerms[0].code;
    const over = Object.keys(base.slots).filter((id) => TERM_CODE.test(slots[id]?.term ?? "") && slots[id].term < first);
    if (over.length) {
      // A semester in the saved plan is over. Its classes go back in the plan without piling up on the next one.
      const clean = Object.fromEntries(Object.keys(base.slots).filter((id) => slots[id]).map((id) => [id, { course: texts([slots[id].course])[0] ?? null, term: TERM_CODE.test(slots[id].term ?? "") ? slots[id].term : first }]));
      const next = D.build(window.REQUIREMENTS, DATA, AUDIT, marked, { track: TRACK, pace: PACE, keep: { slots: clean, picks: readPicks(saved.picks) ?? {} } });
      // An audit that already lists that semester knows which classes were taken, so there's nothing to ask for.
      const was = over.filter((id) => clean[id].course).map((id) => clean[id].term).sort().pop();
      const listed = AUDIT.courses.some((c) => D.termCode(c.term) >= was);
      // The plan from before the move is kept too, for when a newer audit shows those classes were taken.
      return { slots: next.plan, picks: next.picks, away: awayKey, ...(was && !listed ? { past: was, before: clean, moved: JSON.stringify(next.plan) } : {}) };
    }
    if (TERM_CODE.test(saved.past ?? "")) Object.assign(base, { past: saved.past, before: saved.before, moved: saved.moved });
    for (const id in base.slots) {
      const v = slots[id];
      if (!v) continue;
      let term = v.term;
      if ((saved.away ?? "") !== awayKey) term = saved.away ? (AWAY[term] ? free.find((c) => c > term) ?? term : term) : moved(term);
      const course = texts([v.course])[0] ?? null;
      // A class the audit still wants stays, even if it was taken once.
      const taken = course && (PLAN.have.has(course) || PLAN.now.has(course)) && !sameClass(PLAN.plan[id].course, course);
      // A class put late stays late when the rest of the plan gets shorter, so the list of semesters reaches it.
      // Only real semesters the planner can reach count, which keeps a damaged save from making a long list.
      const all = D.termsFrom(first, D.FAR);
      if (all.indexOf(term) >= REQ.planTerms.length) REQ.planTerms.push(...all.slice(REQ.planTerms.length, all.indexOf(term) + 1).map((code) => ({ code, name: D.termName(code) })));
      base.slots[id] = { course: taken ? null : course, term: REQ.planTerms.some((t) => t.code === term) ? term : base.slots[id].term };
    }
    base.picks = readPicks(saved.picks) ?? base.picks;
    return base;
  }
  const sameClass = (a, b) => Boolean(a && b) && D.base(a) === D.base(b);
  // The note about moved classes, and how the plan stood before a newer audit, both come back with a saved plan.
  function withNotes(next) {
    const saved = read(KEYS.state);
    const was = saved?.check;
    if (Array.isArray(was?.ids) && Array.isArray(was.early) && was.load && was.at) next.check = was;
    const note = saved?.shifted;
    if (note) next.shifted = { back: texts(note.back), dropped: texts(note.dropped), moved: texts(note.moved), from: texts([note.from])[0] ?? "", to: texts([note.to])[0] ?? "" };
    return next;
  }
  let state = withNotes(loadState());
  let unsaved = false; // The page says so while the browser won't save.
  let fetching = false; // Extra class lists are on their way, for a change made in another tab.
  function save() {
    up.undo = null; // Undo would also take back anything changed after the upload.
    try { localStorage.setItem(KEYS.state, JSON.stringify(state)); unsaved = false; } catch { unsaved = true; }
  }

  const posted = Object.keys(DATA.terms).sort();
  const termCodes = posted.some((c) => !AWAY[c]) ? posted.filter((c) => !AWAY[c]) : posted;
  // Opens on the next semester the student takes. Summer counts if their pace has summers or something is already planned there.
  const takes = (t) => !AWAY[t] && (!D.isSummer(t) || Boolean(PACE.summer || state.picks[t]?.length) || SLOTS.some((s) => state.slots[s.id].term === t) || COURSES.some((c) => c.status !== "done" && D.termCode(c.term) === t));
  const NEXT = termCodes.find(takes);
  const ui = { filter: "left", req: REQ.left[0]?.id, term: NEXT ?? termCodes[0], open: new Set(), search: "", seatsOnly: false, readyOnly: true, online: false, need: "", needNow: false };

  // With only one class to choose from, show its times right away.
  for (const r of REQ.left) if (r.options.length === 1) ui.open.add(`${r.id}|${r.options[0]}`);

  // ---------- Helpers ----------
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs ?? {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k === "style") el.style.cssText = v;
      else if (k in el && typeof v === "boolean") el[k] = v;
      else el.setAttribute(k, v);
    }
    el.append(...kids.flat(3).filter((x) => x !== null && x !== undefined && x !== false));
    return el;
  }
  const say = (text) => { document.getElementById("live").textContent = text; };
  const base = (code) => code.replace(/\.\d+[A-Z]*$/, "");
  const plural = (n, word, end = "s") => `${n} ${word}${n === 1 ? "" : end}`;
  const termName = (code) => DATA.terms[code]?.name ?? REQ.planTerms.find((t) => t.code === code)?.name ?? code;
  const courseAt = (key, term) => DATA.terms[term]?.courses[key];
  const hoursOf = (c) => (c.max === null ? "Hours Not Listed" : c.min === c.max ? plural(c.max, "Hour") : `${c.min} to ${c.max} Hours`);
  const isOpen = (s) => Boolean(s.seats && s.seats[0] < s.seats[1]);
  const isOnline = (s) => s.mode === "Distance Learning";
  const onlyOnline = () => ui.filter === "online" || ui.online;
  const kidsOf = (c, s) => c.sections.filter((x) => x.auto.includes(s.id));
  const topsOf = (c) => c.sections.filter((s) => !s.auto.some((a) => c.sections.some((x) => x.id === a)));
  // Ways to take a class fully online. A lab or recitation that goes with a lecture has to be online too.
  function onlineWays(c) {
    const tops = topsOf(c);
    const hasLecture = tops.some((s) => s.type === "Lecture");
    return tops.filter((s) => isOnline(s) && s.type !== "Independent Study" && !(hasLecture && s.type === "Laboratory") && (!kidsOf(c, s).length || kidsOf(c, s).some(isOnline)));
  }
  const onlineOpen = (c) => onlineWays(c).filter((s) => isOpen(s) && (!kidsOf(c, s).length || kidsOf(c, s).some((k) => isOnline(k) && isOpen(k))));
  const minutes = (t) => {
    const m = /^(\d+):(\d+)\s*([ap])m$/i.exec(t ?? "");
    return m ? (Number(m[1]) % 12 + (m[3].toLowerCase() === "p" ? 12 : 0)) * 60 + Number(m[2]) : null;
  };
  const DAYS = { M: "Mon", T: "Tue", W: "Wed", R: "Thu", F: "Fri", S: "Sat", U: "Sun" };
  const dayText = (d) => [...d].map((x) => DAYS[x]).join(", ");
  const shortTime = (m) => `${m.start.replace(/ [ap]m$/, "")} to ${m.end}`;
  const noTime = (s) => (isOnline(s) ? "Online, Any Time" : "Time Not Set");
  const realMeetings = (s) => s.meetings.filter((m) => m.days && minutes(m.start) !== null);

  function keysFor(option, term) {
    return Object.keys(DATA.terms[term]?.courses ?? {}).filter((k) => k === option || base(k) === option);
  }

  // The planner gets every class in some subjects, and only the classes its lists name in the rest.
  // OSU may well offer a class it never asked about, so the page can't say that one isn't offered.
  const ASKED = new Set([...window.REQUIREMENTS.fetchSubjects, ...window.REQUIREMENTS.majorSubjects]);
  const NAMED = new Set([...window.REQUIREMENTS.requirements, ...(window.REQUIREMENTS.otherMajors ?? [])].flatMap((r) => r.options ?? []));
  function notHere(code, term) {
    const subject = code.split(" ")[0];
    if (ASKED.has(subject) || NAMED.has(code) || NAMED.has(base(code)) || posted.some((t) => keysFor(code, t).length)) return `Not Offered in ${termName(term)}`;
    const some = posted.some((t) => Object.keys(DATA.terms[t].courses).some((k) => k.startsWith(`${subject} `)));
    return `No Class Times for ${some ? code : subject} in This Planner`;
  }

  // ---------- Requirements ----------
  const doneCodes = PLAN.have;
  const nowCodes = PLAN.now;
  // A 4-hour class finishes a theme by itself, so the second spot goes away.
  // A civic literacy class can also count for General Education, so one already in the plan covers both.
  const coveredBy = (r) => (r.overlay ? SLOTS.filter((s) => s.req !== r).map((s) => state.slots[s.id].course).find((c) => c && r.options.includes(base(c))) : null);
  const live = () => SLOTS.filter((s) => state.slots[s.id].course || !(coveredBy(s.req) || (s.req.pair && SLOTS.some((o) => o !== s && o.req === s.req && slotHours(o) >= 4))));
  const reqHours = (r) => (r.pair || r.overlay ? live().filter((s) => s.req === r).reduce((n, s) => n + slotHours(s), 0) : r.hours);

  function plannedBy(term, inclusive) {
    const set = new Set();
    for (const s of SLOTS) {
      const v = state.slots[s.id];
      if (v.course && (inclusive ? v.term <= term : v.term < term)) { set.add(v.course); set.add(base(v.course)); }
    }
    return set;
  }

  // Prereq text that this student's math, General Education classes or class standing already covers.
  const earned = COURSES.reduce((n, c) => n + c.hours, AUDIT.unlisted?.hours ?? 0);
  const has = (...codes) => codes.some((c) => doneCodes.has(c) || nowCodes.has(c));
  const covers = [
    [/^(English 1110|GE foundation writing|Completion of (the )?GE Foundation Writing)/i, has("ENGLISH 1110") || REQ.done.some((r) => r.id === "ge-writing")],
    [/^(GE foundation natural sci|Completion of (the )?Natural Science)/i, has("PHYSICS 1250")],
    [/^Soph/i, earned >= 30], [/^Jr/i, earned >= 60], [/^Math 10/i, has("MATH 1148", "MATH 1150", "MATH 1151")],
  ];
  function textLeft(text) {
    const rest = text.replace(/^Prereq(?: or concur)?:\s*/i, "")
      .split(/(?<=\.)\s+(?=[A-Z])/)
      .filter((s) => !/^(Not open|Cross-?listed|GE |This course|Repeatable)/i.test(s) || /^GE foundation/i.test(s))
      .join(" ").trim();
    return rest && !covers.some(([re, ok]) => ok && re.test(rest)) ? rest : "";
  }

  // For majors other than CSE, the prereqs come from OSU's own wording, so the answer is softer.
  function auditReadiness(code, term, info) {
    const c = info ?? termCodes.map((t) => courseAt(code, t) ?? courseAt(keysFor(code, t)[0], t)).find(Boolean);
    if (!c) return { state: "check", text: "Prereqs Not Posted Yet" };
    if (!c.prereq) return { state: "ok", text: "No Prereqs Listed" };
    const rule = REQ.prereqs[code] ?? REQ.prereqs[base(code)] ?? { before: [], with: [] };
    const earlier = plannedBy(term, false);
    const same = plannedBy(term, true);
    const ready = (x, sameTerm) => doneCodes.has(x) || (nowCodes.has(x) && (sameTerm ? nowCodes.get(x) <= term : nowCodes.get(x) < term)) || (sameTerm ? same : earlier).has(x);
    const missing = [...rule.before.filter((g) => !g.some((x) => ready(x, false))), ...rule.with.filter((g) => !g.some((x) => ready(x, true)))];
    if (missing.length) return { state: "check", text: `OSU Lists ${missing.slice(0, 2).map((g) => (g.length > 2 ? `${g[0]} or Similar` : g.join(" or "))).join(" and ")} First` };
    if (rule.mixed || (!rule.before.length && !rule.with.length)) return textLeft(c.prereq) ? { state: "check", text: "Check the Prereqs" } : { state: "ok", text: "Prereqs Look Met" };
    return { state: "ok", text: "Prereqs Look Met" };
  }

  function readiness(code, term, info) {
    if (PLAN.byAudit) return auditReadiness(code, term, info);
    const rule = REQ.prereqs[code] ?? REQ.prereqs[base(code)];
    if (!rule) {
      // OSU leaves prereqs blank for these special-topic classes, which doesn't mean there are none.
      if (/^CSE 5/.test(code) && !info?.prereq) return { state: "check", text: "Prereqs Not Listed, Ask CSE Advising" };
      const left = info?.prereq ? textLeft(info.prereq) : "";
      return left ? { state: "check", text: "Check the Prereqs", detail: info.prereq } : { state: "ok", text: "No Extra Prereqs Listed" };
    }
    const earlier = plannedBy(term, false);
    const same = plannedBy(term, true);
    const missing = [];
    let usesNow = false;
    const test = (groups, planned, sameTerm) => {
      for (const g of groups ?? []) {
        if (g.some((c) => doneCodes.has(c))) continue;
        if (g.some((c) => nowCodes.has(c) && (sameTerm ? nowCodes.get(c) <= term : nowCodes.get(c) < term))) { usesNow = true; continue; }
        if (!g.some((c) => planned.has(c))) missing.push(g.length > 2 ? `${g[0]} or Similar` : g.join(" or "));
      }
    };
    test(rule.before, earlier, false);
    test(rule.with, same, true);
    if (missing.length) return { state: "no", text: `Needs ${missing.join(", ")} First` };
    if (rule.ask && !has(rule.ask.unless)) return { state: "check", text: rule.ask.text };
    return { state: "ok", text: rule.ok ?? (usesNow ? "Ready After This Semester" : "Prereqs Met") };
  }

  const honors = (key, c) => /[HE]$/.test(key) || /Honors standing/i.test(c.prereq);
  function themeFits(key, c, req) {
    if (!c.themes.length || honors(key, c)) return false;
    if (c.max >= 4) return true;
    // A second 3-hour class has to match the first one's theme and come from another department.
    const chosen = SLOTS.filter((s) => s.req === req).map((s) => state.slots[s.id].course).filter(Boolean);
    if (chosen.includes(key)) return true;
    const near = req.near ?? chosen.flatMap((k) => (termCodes.map((t) => courseAt(k, t)).find(Boolean)?.themes ?? []).map((theme) => ({ theme, not: k.split(" ")[0] })));
    return c.max === 3 && (!near.length || near.some((n) => c.themes.some((t) => t.endsWith(n.theme)) && !key.startsWith(`${n.not} `)));
  }

  const inRange = (r, code) => Boolean(r.ranges?.some((x) => code.startsWith(`${x.subject} `) && Number(/\d{4}/.exec(code)) >= x.from && Number(/\d{4}/.exec(code)) <= x.to));
  // The subject this student's major uses most comes first when a requirement is wide open.
  const MAIN = (() => {
    const count = {};
    for (const r of REQ.left) for (const o of r.need ? r.options : []) { const s = o.split(" ")[0]; count[s] = (count[s] ?? 0) + 1; }
    return Object.keys(count).sort((a, b) => count[b] - count[a])[0];
  })();

  function optionsFor(req, term) {
    if (req.closed) return [];
    const all = DATA.terms[term]?.courses ?? {};
    const notTaken = (k) => !doneCodes.has(k) && !doneCodes.has(base(k)) && !nowCodes.has(k);
    if (req.kind === "theme") return Object.keys(all).filter((k) => themeFits(k, all[k], req) && notTaken(k)).map((key) => ({ key, c: all[key] }));
    if (req.kind === "ge" || req.kind === "citizen") return Object.keys(all).filter((k) => all[k].ge?.includes(req.id) && all[k].max >= 3 && !honors(k, all[k]) && notTaken(k)).map((key) => ({ key, c: all[key] }));
    if (req.kind === "cse-elective") {
      return Object.keys(all)
        .filter((k) => /^CSE [345]/.test(k) && !/H$/.test(k) && !REQ.cseElectiveExclude.includes(base(k)) && notTaken(k))
        .map((key) => ({ key, c: all[key] }));
    }
    const named = req.options.filter(notTaken).flatMap((o) => {
      const keys = keysFor(o, term);
      return keys.length ? keys.map((key) => ({ key, c: all[key] })) : [{ key: o, c: null }];
    });
    if (!req.ranges) return named;
    const more = Object.keys(all).filter((k) => (req.kind === "open" || inRange(req, k)) && !/H$/.test(k) && notTaken(k) && !named.some((x) => x.key === k));
    return [...named, ...more.map((key) => ({ key, c: all[key] }))];
  }

  // A class fills one requirement only, so giving it to one slot clears it from any other.
  function assign(key, reqId, term, spot) {
    const reqSlots = SLOTS.filter((s) => s.req.id === reqId);
    const code = base(key);
    const already = reqSlots.find((s) => state.slots[s.id].course && base(state.slots[s.id].course) === code);
    for (const s of SLOTS) {
      const v = state.slots[s.id];
      if (s !== already && v.course && base(v.course) === code) v.course = null;
    }
    const slot = already ?? reqSlots.find((s) => s.id === spot) ?? reqSlots.find((s) => !state.slots[s.id].course) ?? reqSlots.find((s) => state.slots[s.id].term === term) ?? reqSlots[0];
    state.slots[slot.id] = { course: key, term };
    return slot;
  }
  // The student's own choice. The class it replaced gives up its time too.
  function choose(key, reqId, term) {
    const had = SLOTS.filter((x) => x.req.id === reqId).map((x) => state.slots[x.id].course).filter(Boolean);
    const to = assign(key, reqId, term, ui.slot);
    // The spot picked with Change stays picked only while the requirement is full, so a second pick replaces the first one and not another class.
    if (to.id === ui.slot && live().some((s) => s.req.id === reqId && !state.slots[s.id].course)) ui.slot = null;
    const out = had.filter((c) => !SLOTS.some((x) => sameClass(state.slots[x.id].course, c)));
    for (const t in state.picks) state.picks[t] = state.picks[t].filter((p) => !out.some((c) => sameClass(p.split("|")[0], c)));
  }
  function reqForCourse(key) {
    const held = SLOTS.find((s) => state.slots[s.id].course && base(state.slots[s.id].course) === base(key));
    return held?.req ?? null;
  }
  // A class fills one requirement only, and a full requirement has to give one up. Asks before a pick would do either.
  function okToMove(key, reqId, term) {
    const held = reqForCourse(key);
    const spots = SLOTS.filter((s) => s.req.id === reqId);
    // With more than one spot, all full and none picked with Change, assign replaces the one in that semester, or the first.
    const full = spots.length > 1 && spots.every((s) => state.slots[s.id].course && base(state.slots[s.id].course) !== base(key) && s.id !== ui.slot);
    const out = full ? spots.find((s) => state.slots[s.id].term === term) ?? spots[0] : null;
    const swap = out && !isIdea(out) ? `${cap(out.req.name)} is full. Replace ${state.slots[out.id].course} with ${key}?` : "";
    // A civic literacy spot stays covered by the same class wherever it goes, so nothing is lost there.
    const move = held && held.id !== reqId && !(held.overlay && held.options.includes(base(key))) ? cap(held.name) : "";
    if (!swap && !move) return true;
    if (!swap) return confirm(`${key} already counts for ${move}. Move it here? ${move} will need another class.`);
    return confirm(move ? `${swap} ${key} already counts for ${move}, so ${move} will need another class.` : swap);
  }
  function slotHours(s) {
    const v = state.slots[s.id];
    if (!v.course) return s.hours;
    const c = courseAt(v.course, v.term) ?? termCodes.map((t) => courseAt(v.course, t) ?? courseAt(keysFor(v.course, t)[0], t)).find(Boolean);
    return c?.max ?? s.hours;
  }

  // Classes the planner chose by itself to fill the coming semester. Any of them can be swapped.
  const isIdea = (s) => PLAN.filled.includes(s.id) && state.slots[s.id].course === PLAN.plan[s.id].course;

  // ---------- A plan that no longer works ----------
  // Hours a slot adds to its semester. A spare spot that a bigger class already covers adds none.
  const size = (id, v) => { const s = SLOTS.find((x) => x.id === id); return s && live().includes(s) ? slotHours({ ...s, id }) : 0; };
  const nameOf = (id) => state.slots[id].course ?? cap(SLOTS.find((s) => s.id === id).req.name);
  // Moves only what newly stopped working, and keeps a note of it for the student.
  function mendPlan(was, more) {
    const from = was.end ?? endTerm();
    const next = D.mend(DATA, PLAN, state.slots, was, size, more);
    state.slots = next.slots;
    // Classes the student dropped are named apart from the ones that had to follow them.
    const dropped = next.moved.filter((id) => more?.later?.[id]);
    if (next.moved.length || next.back.length) state.shifted = { back: next.back.map(nameOf), dropped: dropped.map(nameOf), moved: next.moved.filter((id) => !dropped.includes(id)).map(nameOf), from, to: endTerm() };
  }
  function shiftedNote() {
    const n = state.shifted;
    if (!n) return null;
    const many = (list) => listText(list.length > 6 ? [...list.slice(0, 5), `${list.length - 5} more`] : list);
    return h("p", { class: "alert", id: "shifted" }, h("b", null, "Your Plan Changed. "),
      n.back.length ? `${many(n.back)} ${n.back.length > 1 ? "are" : "is"} needed again. ` : "",
      n.dropped?.length ? `${many(n.dropped)} ${n.dropped.length > 1 ? "aren't" : "isn't"} in your schedule, so ${n.dropped.length > 1 ? "they" : "it"} moved to a later semester. ` : "",
      n.moved.length ? `${many(n.moved)} moved to a different semester, so prereqs and semester limits still work. Everything else is where you left it. ` : "",
      n.to && n.from && n.to !== n.from ? `Your plan now ends in ${termName(n.to)} instead of ${termName(n.from)}. ` : "",
      h("button", { class: "linkbtn", onclick: () => { delete state.shifted; save(); render(); } }, "OK"));
  }

  // ---------- Schedule ----------
  // A class planned in another semester keeps its old time saved, but it doesn't show here.
  function picked(term) {
    const elsewhere = (key) => { const at = SLOTS.map((s) => state.slots[s.id]).filter((v) => sameClass(v.course, key)); return at.length > 0 && at.every((v) => v.term !== term); };
    return (state.picks[term] ?? []).filter((p) => !elsewhere(p.split("|")[0])).map((p) => {
      const [key, id] = p.split("|");
      const c = courseAt(key, term);
      const s = c?.sections.find((x) => x.id === id);
      return s ? { key, c, s } : { key, id, gone: true };
    });
  }
  function addSection(key, s, term, reqId) {
    if (!okToMove(key, reqId, term)) return;
    const c = courseAt(key, term);
    const kept = (state.picks[term] ?? []).filter((p) => {
      const [k, id] = p.split("|");
      if (k !== key) return !sameClass(k, key); // STAT 3470.02 takes the place of STAT 3470.01.
      const other = c.sections.find((x) => x.id === id);
      if (!other || other.type === s.type) return false;
      return s.auto.length ? other.auto.some((a) => s.auto.includes(a)) : !other.auto.length;
    });
    state.picks[term] = [...kept, ...s.auto.filter((a) => c.sections.some((x) => x.id === a)).map((a) => `${key}|${a}`), `${key}|${s.id}`];
    choose(key, reqId, term);
    save();
    say(`${key} added to ${termName(term)}`);
    const focused = app.contains(document.activeElement);
    render();
    if (focused) document.querySelector(`#detail button[aria-label="Remove ${key} class ${s.id}"]`)?.focus({ preventScroll: true });
  }
  // Some lectures come with both a lab and a recitation, and you need one of each.
  function missingParts(list) {
    return list.filter((p) => p.s).flatMap(({ key, c, s }) => [...new Set(kidsOf(c, s).map((k) => k.type))]
      .filter((type) => !list.some((p) => p.key === key && p.s?.type === type))
      .map((type) => ({ key, type: type.toLowerCase() })));
  }
  // Puts the suggested times back, and the classes they belong to.
  function useDraft(term) {
    state.picks[term] = [...(REQ.draftPicks[term] ?? [])];
    for (const s of SLOTS) {
      const v = PLAN.plan[s.id];
      if (v?.term !== term || !v.course || !state.picks[term].some((p) => base(p.split("|")[0]) === base(v.course))) continue;
      for (const o of SLOTS) { const x = state.slots[o.id]; if (o !== s && x.course && base(x.course) === base(v.course)) x.course = null; }
      state.slots[s.id] = { ...v };
    }
  }
  function dropCourse(key, term) {
    state.picks[term] = (state.picks[term] ?? []).filter((p) => p.split("|")[0] !== key);
    save();
    say(`${key} removed`);
    render();
  }
  function overlaps(a, b) {
    return realMeetings(a).some((m) => realMeetings(b).some((n) =>
      [...m.days].some((d) => n.days.includes(d)) && minutes(m.start) < minutes(n.end) && minutes(n.start) < minutes(m.end) && !(m.from > n.to || n.from > m.to)));
  }
  function clashes(list) {
    const out = [];
    list.forEach((a, i) => list.slice(i + 1).forEach((b) => { if (a.s && b.s && overlaps(a.s, b.s)) out.push([a, b]); }));
    return out;
  }

  // ---------- Shared pieces ----------
  const SMALL = new Set(["and", "or", "of", "the", "a", "an", "to", "in", "for", "from", "with"]);
  const cap = (text) => text.split(" ").map((w, i) => (i && SMALL.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(" ");
  const hrs = (n) => plural(n, "Hour");
  const TONES = { "CSE core": "red", "CSE choices": "plum", "Math, science and engineering": "teal", "General education": "gold", "Technical electives": "blue", "College of Engineering": "blue" };
  [...new Set([...REQ.left, ...REQ.done].map((r) => r.group))].filter((g) => !TONES[g] && g !== "Extra credit hours").forEach((g, i) => { TONES[g] = ["red", "teal", "plum", "blue"][i % 4]; });
  const tone = (group) => `tone-${TONES[group] ?? "gray"}`;
  const chip = (text, kind) => h("span", { class: `chip ${kind ?? ""}` }, text);

  function readyChip(r) {
    return chip(r.text, r.state === "ok" ? "good" : "warn");
  }

  function dayDots(days) {
    return h("span", { class: "dots", role: "img", "aria-label": dayText(days) },
      ["M", "T", "W", "R", "F"].map((d) => h("i", { class: days.includes(d) ? "on" : "", "aria-hidden": "true" }, d === "R" ? "Th" : d)));
  }

  function seatMeter(s) {
    if (!s.seats) return h("div", { class: "seat" }, h("span", null, "Seats Not Listed"));
    const [taken, limit, wait] = s.seats;
    const open = Math.max(0, limit - taken);
    const pct = limit ? Math.min(100, (taken / limit) * 100) : 100;
    return h("div", { class: `seat${open ? open <= 5 ? " low" : "" : " none"}` },
      h("span", null, open ? h("b", null, `${open} Open`) : h("b", null, "Full"), limit ? ` of ${limit}` : "", wait ? `, ${wait} waiting` : ""),
      h("div", { class: "meter", "aria-hidden": "true" }, h("i", { style: `width:${pct}%` })));
  }

  // Links to each teacher's own Rate My Professors page when it's known, or a search at Ohio State when it isn't.
  // No ratings are copied into the planner.
  function teachers(s, key) {
    if (!s.teachers.length) return "Instructor Not Listed";
    return s.teachers.map((name) => {
      const page = window.RATINGS?.[name];
      const sure = page?.sure.includes(key);
      const known = sure || page?.likely.includes(key.split(" ")[0]);
      const words = name.split(" ").filter((w) => !/^(Jr|Sr|II|III|IV)\.?$/i.test(w));
      const find = encodeURIComponent([...new Set([words[0], words[words.length - 1]])].join(" "));
      const href = `https://www.ratemyprofessors.com/${known ? `professor/${page.id}` : `search/professors/724?q=${find}`}`;
      const [text, tip] = !known ? ["Search Ratings", `No page was found for ${name}, so this searches Ohio State by name`]
        : sure ? ["Ratings", `${name}'s page, matched by name and course`]
        : ["Likely Match", `Same name and department as ${name}, but no reviews for this course were found`];
      const finder = new URL("https://enesyilmazcode.github.io/Finder/");
      for (const [k, v] of Object.entries({ q: name, person: name, term: ui.term })) finder.searchParams.set(k, v);
      return h("span", { class: "prof" }, h("b", null, name), " ",
        h("a", { href, target: "_blank", rel: "noopener noreferrer", title: tip, "aria-label": `${text}: ${tip}. Opens Rate My Professors in a new tab` }, `${text}\u00a0↗`), " ",
        h("a", { href: finder.href, target: "_blank", rel: "noopener noreferrer", title: `Grades, ratings and classes for ${name} in Finder`, "aria-label": `${name} in Finder, opens a new tab` }, "Finder\u00a0↗"));
    });
  }

  // Past grades are OSU public records, prepared by Finder. They're whole-class totals from earlier semesters.
  const MARKS = [4, 3.7, 3.3, 3, 2.7, 2.3, 2, 1.7, 1.3, 1, 0];
  const LETTERS = [["A", 0, 2], ["B", 2, 5], ["C", 5, 8], ["D", 8, 10], ["E", 10, 11]];
  function pastGrades(key, s, teacherOnly) {
    const past = window.PAST_GRADES?.courses[key];
    if (!past) return null;
    const rows = (s?.teachers ?? []).filter((n) => past.who[n]).map((n) => ({ name: n, ...past.who[n] }));
    if (!rows.length && teacherOnly) return null;
    const missing = s?.teachers.length ? `There are no past grades for ${s.teachers.join(" or ")} in this class, so this is everyone who taught it. ` : "";
    return (rows.length ? rows : [{ counts: past.all }]).map((r) => {
      const total = r.counts.reduce((a, b) => a + b, 0);
      const average = (r.counts.reduce((sum, n, i) => sum + n * MARKS[i], 0) / total).toFixed(2);
      const from = r.name ? `${total.toLocaleString()} grades from ${plural(r.classes, "class", "es")}` : `About ${total.toLocaleString()} grades`;
      const link = new URL("https://enesyilmazcode.github.io/Finder/");
      link.searchParams.set("q", key);
      link.searchParams.set("term", ui.term);
      if (s) link.searchParams.set("class", s.id);
      return h("details", { class: "past" },
        h("summary", null, !r.name ? "Past Grades, All Teachers: " : rows.length > 1 ? `Past Grades, ${r.name}: ` : "Past Grades: ", h("b", null, `${average} Average`)),
        h("div", { class: "spread" }, LETTERS.map(([letter, a, b]) => {
          const pct = (r.counts.slice(a, b).reduce((x, y) => x + y, 0) / total) * 100;
          return h("div", null, h("b", null, letter), h("div", { class: "meter", "aria-hidden": "true" }, h("i", { style: `width:${pct}%` })), h("span", null, pct > 0 && pct < 1 ? "<1%" : `${Math.round(pct)}%`));
        })),
        h("small", null, r.name ? "" : missing, `${from}, ${PAST_GRADES.from} to ${PAST_GRADES.to}. Plus and minus grades are grouped together. `,
          r.shared ? `${r.shared} of the classes had more than one teacher. ` : "", "These are past students, so your grade can be different."),
        h("a", { href: link.href, target: "_blank", rel: "noopener noreferrer", "aria-label": `See more about ${key} in Finder, opens a new tab` }, "See More in Finder\u00a0↗"));
    });
  }

  // Photos taken by the person who made this planner. Each page gets its own.
  const PHOTOS = {
    audit: ["mountains", "Snowy mountain peaks rising above a sea of clouds"],
    left: ["cloud", "A tall white cloud lit by the evening sun"],
    schedule: ["trees", "White clouds over green treetops on a sunny day"],
    plan: ["sunset", "An orange sun setting behind dark trees"],
    classes: ["dusk", "Dark clouds in a blue sky just after sunset"],
    privacy: ["mountains", "Snowy mountain peaks rising above a sea of clouds"],
  };
  function photo() {
    const [name, alt] = PHOTOS[tab()] ?? PHOTOS.left;
    return h("img", { class: "photo", src: `img/${name}-1600.jpg`, srcset: `img/${name}-800.jpg 800w, img/${name}-1600.jpg 1600w`, sizes: "(max-width: 900px) 100vw, 64vw", width: 1600, height: 620, alt, decoding: "async" });
  }

  function hero(title, text, extra, cls) {
    return h("section", { class: `hero ${cls ?? ""}` }, photo(),
      h("div", { class: "wrap" }, h("h2", null, title), text ? h("p", null, text) : null, extra ? h("div", { class: "btns" }, extra) : null));
  }

  // Opens one class on OSU's own Class Search, which says what it's about. Classes OSU hasn't listed yet stay plain text.
  function classLink(code, term) {
    for (const t of [term, ...termCodes]) {
      const key = courseAt(code, t) ? code : keysFor(code, t)[0];
      if (!key) continue;
      const [subject, number] = key.split(" ");
      const href = `https://classes.osu.edu/#/?q=${encodeURIComponent(number)}&subject=${subject.toLowerCase()}&campus=col&term=${t}&p=1`;
      return h("a", { class: "info", href, target: "_blank", rel: "noopener noreferrer", title: `What ${code} is about, on OSU's Class Search`, "aria-label": `${code}, see what it's about on OSU's Class Search in a new tab` }, code, h("span", { "aria-hidden": "true" }, "\u00a0↗"));
    }
    return code;
  }

  // ---------- Do I need this class? ----------
  const listText = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);
  const endTerm = () => live().filter((s) => !s.req.overlay).map((s) => state.slots[s.id].term).sort().pop() ?? "";
  const planFor = (r) => live().filter((s) => s.req.id === r.id).map((s) => state.slots[s.id].course).filter(Boolean);
  const hasRoom = (r) => live().some((s) => s.req.id === r.id && !state.slots[s.id].course);
  function fits(r, code, c) {
    if ([...r.options, ...(r.also ?? [])].some((o) => o === code || o === base(code))) return true;
    if (r.need) return inRange(r, code);
    if (r.kind === "cse-elective") return /^CSE [345]\d{3}/.test(code) && !/H$/.test(code) && !REQ.cseElectiveExclude.includes(base(code));
    if (!c || honors(code, c)) return false;
    if (r.kind === "theme") return c.themes.length > 0;
    return (r.kind === "ge" || r.kind === "citizen") && Boolean(c.ge?.includes(r.id)) && c.max >= 3;
  }
  function needFor(code) {
    const a = findNeed(code);
    // Ohio's civic literacy law starts with Spring 2030 graduates.
    if (!a.ok && /^CIVICLL /.test(code)) a.text += " Ohio requires a civic literacy class if you graduate in Spring 2030 or later, so ask your advisor if that's you.";
    return a;
  }
  function findNeed(code) {
    const c = termCodes.map((t) => courseAt(code, t) ?? courseAt(keysFor(code, t)[0], t)).find(Boolean);
    const mine = COURSES.find((x) => sameClass(x.code, code));
    const slot = live().find((s) => sameClass(state.slots[s.id].course, code));
    if (mine && !(mine.status === "done" && slot)) {
      const used = REQ.done.find((r) => r.id === mine.fills && r.id !== "extra") ?? REQ.left.find((r) => r.id === mine.fills);
      const counts = used ? ` It counts for ${cap(used.name)}.` : "";
      return mine.status === "done"
        ? { ok: false, title: "You Already Took This", text: `It's on your audit, so you don't need it again.${counts}` }
        : { ok: false, title: "You're Taking This Now", text: `You don't need to sign up for it again.${counts}` };
    }
    if (slot) return { ok: true, c, req: slot.req, title: "Yes, It's in Your Plan", text: `It counts for ${cap(slot.req.name)} in ${termName(state.slots[slot.id].term)}.` };
    const open = REQ.left.filter((r) => fits(r, code, c) && (r.kind !== "theme" || !c || themeFits(code, c, r)));
    const room = open.filter(hasRoom);
    if (room.length) {
      return { ok: true, c, req: room[0], title: "Yes, You Can Use This", text: `It can count for ${room.map((r) => cap(r.name)).join(" or ")}, which you still need.${room.length > 1 ? " Most classes only count once." : ""}` };
    }
    if (open.length) {
      const taken = planFor(open[0]);
      const hours = live().filter((s) => s.req.id === open[0].id).reduce((n, s) => n + slotHours(s), 0);
      if (open[0].kind && hours < open[0].hours && !open[0].pair) {
        return { ok: false, unsure: true, c, req: open[0], title: "You Might Need This", text: `${listText(taken)} ${taken.length > 1 ? "give" : "gives"} you ${hours} of the ${open[0].hours} hours for ${cap(open[0].name)}. Ask your advisor how to cover the rest.` };
      }
      return { ok: false, c, req: open[0], title: "Not With Your Current Plan", text: `${listText(taken)} already ${taken.length > 1 ? "cover" : "covers"} ${cap(open[0].name)} in your plan. You'd only take this one as a replacement.` };
    }
    const covered = REQ.done.find((d) => { const r = REQ.requirements.find((x) => x.id === d.id); return r && fits(r, code, c); });
    if (covered) {
      const from = covered.courses.map((x) => x.code);
      const now = covered.courses.some((x) => x.status !== "done");
      return { ok: false, title: "You Don't Need This", text: from.length ? `${now ? "You're already covering" : "You already have credit for"} ${cap(covered.name)} with ${listText(from)}.` : `You marked ${cap(covered.name)} as done.` };
    }
    const theme = c && !honors(code, c) && REQ.left.find((r) => r.kind === "theme" && fits(r, code, c));
    if (theme) return { ok: false, title: "It Doesn't Fit Your Theme", text: "It's a theme class, but it doesn't go with the theme classes you already have. Open Choice Theme below to see ones that do." };
    if (!c && !REQ.requirements.some((r) => r.options.includes(base(code)))) return { ok: false, unsure: true, title: "Not Sure", text: "It isn't in this planner's class list. Check the number, or ask your advisor." };
    const loose = REQ.left.filter((r) => r.kind === "open" && !r.closed && !r.minHours && hasRoom(r));
    if (loose.length) return { ok: false, unsure: true, c: /H$/.test(code) ? null : c, req: loose[0], title: "Not Sure", text: `Your audit doesn't name it, but it might count for ${loose.slice(0, 3).map((r) => cap(r.name)).join(" or ")}. Ask your advisor.` };
    return { ok: false, unsure: true, title: "Probably Not", text: `No requirement in this planner uses it. It may only add extra hours, so ask your advisor first.${AUDIT.oldGE && !PLAN.byAudit ? " Your General Education rules aren't checked here." : ""}` };
  }

  const KNOWN = new Map();
  for (const t of termCodes) for (const [k, c] of Object.entries(DATA.terms[t].courses)) KNOWN.set(k, c.title);
  for (const r of REQ.requirements) for (const o of r.options) if (![...KNOWN.keys()].some((k) => base(k) === o)) KNOWN.set(o, cap(r.name));
  for (const c of COURSES) if (!KNOWN.has(c.code)) KNOWN.set(c.code, c.title);
  const SUBJECTS = [...new Set([...KNOWN.keys()].map((k) => k.split(" ")[0]))];
  // Accepts "anthrop 2200", "ANTHROP2200" and "Anthropology 2200".
  function readCode(text) {
    const m = /^\s*([a-z]+)[\s-]*(\d{4}(?:\.\d+)?[a-z]?)\s*$/i.exec(text);
    if (!m) return null;
    const typed = m[1].toUpperCase();
    const close = SUBJECTS.filter((s) => typed.length > 2 && (typed.startsWith(s) || s.startsWith(typed)));
    const subject = SUBJECTS.includes(typed) ? typed : close.length === 1 ? close[0] : typed;
    return `${subject} ${m[2].toUpperCase()}`;
  }
  function needAnswer() {
    const text = ui.need.trim();
    if (!text) return [];
    const code = readCode(text);
    if (!code) return [];
    const a = needFor(code);
    const title = KNOWN.get(code) ?? KNOWN.get([...KNOWN.keys()].find((k) => base(k) === code));
    const key = a.c && (courseAt(code, ui.term) ? code : keysFor(code, ui.term)[0]);
    return [h("div", { class: `verdict ${a.ok ? "yes" : a.unsure ? "unsure" : "no"}` },
      h("b", null, a.title), h("p", null, classLink(code, ui.term), title ? `, ${title.replace(/[.?!]$/, "")}. ` : ". ", a.text),
      a.req && key ? h("button", { type: "button", class: "btn", "aria-label": `See times for ${code}`, onclick: () => openReq(a.req, key) }, "See Times") : null)];
  }
  // Opens a requirement in the panel. With a class, its times are open too.
  function openReq(req, key) {
    Object.assign(ui, { req: req.id, slot: null, filter: "left", online: false, seatsOnly: false, readyOnly: !key && ui.readyOnly, search: key ?? "" });
    if (key) ui.open.add(`${req.id}|${key}`);
    render();
    const d = document.getElementById("detail");
    d.scrollIntoView({ block: "start" });
    d.querySelector("h2").focus({ preventScroll: true });
  }

  // Finds classes and requirements by name or by part of a number, like "linear algebra", "math 25" or "theme".
  // Every typed word has to start a word in the name. Names that begin with it come first, then classes the plan can use.
  const ROMAN = { 1: "i", 2: "ii", 3: "iii", 4: "iv" }; // "calc 3" finds Calculus III.
  const wordsIn = (text) => text.toLowerCase().replace(/([a-z])(?=\d)/g, "$1 ").match(/[a-z0-9]+/g) ?? [];
  const startsAll = (typed, name) => { const words = wordsIn(name); return typed.every((t) => words.some((w) => w.startsWith(t) || w === ROMAN[t])); };
  const SHOWN = 8;
  function search(text) {
    const typed = wordsIn(text);
    if (readCode(text) || typed.join("").length < 3) return { reqs: [], classes: [], total: 0 };
    const reqs = REQ.left.filter((r) => startsAll(typed, cap(r.name)));
    const found = new Map(); // One row for STAT 3470.01 and 3470.02.
    for (const [key, title] of KNOWN) if (readCode(key) && !found.has(base(key)) && startsAll(typed, `${key} ${title}`)) found.set(base(key), { code: KNOWN.has(base(key)) ? base(key) : key, title });
    const order = ({ code, title, a }) => (code.split(" ")[0].toLowerCase() === typed[0] || title.toLowerCase().startsWith(typed[0]) ? 0 : 3) + (a.ok ? 0 : a.unsure ? 1 : 2);
    const classes = [...found.values()].map((x) => ({ ...x, a: needFor(x.code) })).sort((x, y) => order(x) - order(y) || (x.code < y.code ? -1 : 1));
    return { reqs, classes: classes.slice(0, Math.max(0, SHOWN - reqs.length)), total: reqs.length + classes.length };
  }
  function needBox() {
    const out = h("div", { id: "need-answer", role: "status" });
    const list = h("ul", { id: "need-found", class: "need-found" });
    const box = h("input", { type: "search", id: "need", autocomplete: "off", placeholder: "Class name or number", "aria-describedby": "need-hint", value: ui.need, oninput: (e) => { ui.need = e.target.value; ui.needNow = false; show(); }, onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); ui.needNow = true; show(); } } });
    const row = (name, line, cls, onclick) => h("li", null, h("button", { type: "button", class: cls, onclick }, h("span", null, name), h("small", null, line)));
    const show = () => {
      const { reqs, classes, total } = search(ui.need);
      const shown = reqs.length + classes.length;
      const tried = ui.need.trim() && !readCode(ui.need) && (ui.needNow || wordsIn(ui.need).join("").length > 2);
      out.replaceChildren(...(shown ? [h("p", null, total > shown ? `${shown} of ${total} matches. Type more to narrow them down.` : plural(total, "match", "es"))]
        : tried ? [h("p", null, "Nothing matches. Try a class like ANTHROP 2200, or a word from its name.")] : needAnswer()));
      list.replaceChildren(
        ...reqs.map((r) => row(cap(r.name), "You Still Need This", "yes", () => openReq(r))),
        ...classes.map(({ code, title, a }) => row([h("b", null, code), ` ${title}`], a.title, a.ok ? "yes" : a.unsure ? "unsure" : "no", () => { ui.need = code; box.value = code; show(); box.focus(); })));
    };
    show();
    return h("form", { class: "card need", onsubmit: (e) => { e.preventDefault(); ui.needNow = true; show(); } },
      h("label", { for: "need" }, "Do I Need This Class?"),
      h("div", { class: "need-row" }, box,
        h("button", { class: "btn main", "aria-label": "Check if I need this class" }, "Check")),
      h("small", { id: "need-hint" }, "Like ANTHROP 2200, linear algebra or theme."),
      out, list);
  }

  // ---------- Transfer credit and tracks ----------
  // Saved audits keep what was read at the time, so older ones for other majors have to be added again.
  const STALE = PLAN.byAudit && (AUDIT.reader ?? 1) < window.AUDIT_READER.READER;
  const unmatched = (list) => list.filter((c) => / (SPL|[GST]\d{3}\S*)$/.test(c.code));
  const isTransfer = (c) => c.term === "Transfer Credit" || /^#?K/.test(c.grade ?? "");
  function transferNotes(audit, list) {
    const moved = list.filter(isTransfer);
    const gap = audit.unlisted;
    const loose = unmatched(moved);
    return moved.length ? [
      gap ? `Your audit counts ${plural(gap.courses, "finished class", "es")} (${hrs(gap.hours)}) that it never names, so ${gap.courses > 1 ? "those aren't" : "that one isn't"} in the list here.` : "",
      loose.length ? `${hrs(loose.reduce((n, c) => n + c.hours, 0))} came in without an Ohio State match (${[...new Set(loose.map((c) => c.code.split(" ")[0]))].join(", ")}), so for now ${loose.length > 1 ? "they" : "it"} only ${loose.length > 1 ? "add" : "adds"} to your total hours.` : "",
    ].filter(Boolean) : [];
  }
  function transferTip() {
    const moved = COURSES.filter(isTransfer);
    if (!moved.length) return null;
    return h("p", { class: "tip" }, h("b", null, "You Have Transfer Credit, so Some Classes Might Not Show Up Here. "),
      `This page found ${plural(moved.length, "class", "es")} from another college. `, transferNotes(AUDIT, COURSES).map((t) => `${t} `),
      "If you already took something in the list below, open it and press I Already Have This, then ask your advisor to get it counted.");
  }
  function majorTip(audit, now) {
    if (!audit.needs) return null;
    const t = audit.tracks?.[audit.tracks.length - 1];
    return h("p", { class: "tip" }, h("b", null, `${audit.program}${t ? `, ${t.name}` : ""}: `), "This list follows what your audit says is left. ",
      t ? `Your audit also lists the ${listText(t.others)}, but the ${t.name} is the one its totals match. If that's not yours, tell your advisor. ` : "",
      now ? "Your major's rules aren't checked here, so go over your plan with your advisor." : "");
  }

  // ---------- What I need ----------
  function sectionRow(key, c, s, reqId, child, hasKids) {
    const on = picked(ui.term).some((p) => p.key === key && p.s?.id === s.id);
    const times = realMeetings(s);
    const clash = !on && picked(ui.term).find((p) => p.s && p.key !== key && overlaps(p.s, s));
    const session = s.session && s.session !== "Regular Academic Term" ? `, ${s.session}` : "";
    return h("div", { class: `sec${child ? " child" : ""}${on ? " on" : ""}` },
      h("div", { class: "time" }, times.length
        ? times.map((m) => h("div", null, dayDots(m.days), h("b", null, shortTime(m))))
        : h("b", null, noTime(s)),
        times.length && isOnline(s) ? h("small", { class: "where" }, "Online") : null,
        /Hybrid|Enhanced/.test(s.mode) ? h("small", { class: "where" }, "Partly Online") : null),
      h("div", { class: "who" }, teachers(s, key), child ? null : pastGrades(key, s, true),
        h("small", null, `${s.type}${session}, Class ${s.id}`, s.meetings[0]?.place && times.length ? `, ${s.meetings[0].place}` : ""),
        clash ? h("small", { class: "bad" }, `Overlaps ${clash.key} in your schedule`) : null),
      seatMeter(s),
      h("div", { class: "act" }, AWAY[ui.term] && !on
        ? h("small", null, "You Have This Semester Off")
        : hasKids
        ? h("small", null, hasKids > 1 ? "Pick One of Each Below" : "Pick a Time Below")
        : on
          ? h("button", { class: "btn", onclick: () => dropCourse(key, ui.term), "aria-label": `Remove ${key} class ${s.id}` }, "Remove")
          : h("button", { class: "btn main", onclick: () => addSection(key, s, ui.term, reqId), "aria-label": `Add ${key} class ${s.id}` }, "Add")));
  }

  function sectionList(key, c, reqId) {
    const only = onlyOnline();
    const tops = only ? onlineWays(c) : topsOf(c);
    const order = (a, b) => isOpen(b) - isOpen(a) || (minutes(realMeetings(a)[0]?.start) ?? 0) - (minutes(realMeetings(b)[0]?.start) ?? 0);
    // A lecture has a seat only if each part that goes with it does too.
    const parts = (s) => kidsOf(c, s).filter((k) => !only || isOnline(k));
    const hasSeat = (s) => isOpen(s) && parts(s).every((k) => parts(s).some((x) => x.type === k.type && isOpen(x)));
    const shown = tops.sort(order).filter((s) => !ui.seatsOnly || hasSeat(s));
    const loose = tops.some((s) => s.type === "Laboratory") && tops.some((s) => s.type === "Lecture");
    return h("div", null,
      loose ? h("p", { class: "note" }, "In-person lectures for this class may also need a lab from this list. OSU doesn't say which go together here, so check when you enroll.") : null,
      shown.length > 1 ? h("p", { class: "pick-one" }, loose || shown.some((s) => kidsOf(c, s).length) ? null : h("b", null, "Pick One. "), "Each box is a separate section with its own teacher and room, so two can meet at the same time.") : null,
      shown.length || !ui.seatsOnly ? null : h("p", { class: "empty" }, "No sections with open seats right now."),
      h("div", { class: "secs" }, shown.map((s) => {
        const kids = parts(s).filter((k) => !ui.seatsOnly || isOpen(k)).sort((a, b) => a.type.localeCompare(b.type) || order(a, b));
        return [sectionRow(key, c, s, reqId, false, new Set(kids.map((k) => k.type)).size), kids.map((k) => sectionRow(key, c, k, reqId, true, false))];
      })));
  }

  const forSpec = (key) => PLAN.inSpec.has(base(key));
  function courseRow({ key, c }, req) {
    const ready = readiness(key, ui.term, c);
    const id = `${req.id}|${key}`;
    const open = ui.open.has(id);
    const slot = SLOTS.find((s) => s.req.id === req.id && state.slots[s.id].course && base(state.slots[s.id].course) === base(key));
    const note = REQ.courseNotes[key] ?? REQ.courseNotes[base(key)];
    const usable = c ? c.sections.filter((s) => s.type !== "Independent Study") : [];
    const openCount = usable.filter(isOpen).length;
    const ways = c ? onlineWays(c) : [];
    const waysOpen = c ? onlineOpen(c).length : 0;
    return h("article", { class: `course${slot ? " mine" : ""}` },
      h("div", { class: "course-head" },
        h("div", { class: "course-name" },
          h("h3", null, classLink(key, ui.term)),
          c?.title ? h("p", null, c.title) : null,
          h("div", { class: "chips" },
            slot ? chip(`In Your Plan: ${termName(state.slots[slot.id].term)}`, "solid") : null,
            slot && isIdea(slot) ? chip("Suggested", "tint") : null,
            forSpec(key) ? chip("For Your Specialization", "good") : null,
            c ? chip(hoursOf(c)) : chip(notHere(key, ui.term), "warn"),
            readyChip(ready),
            ways.length ? chip(waysOpen ? `Online: ${waysOpen} of ${plural(ways.length, "Section")} Open` : "Online: Full", waysOpen ? "web" : "warn") : null,
            c && !onlyOnline() ? openCount ? chip(`${openCount} of ${plural(usable.length, "Section")} Open`) : chip("No Open Seats", "warn") : null,
            req.kind === "theme" && c ? c.themes.map((t) => chip(t.replace("GEN Theme: ", ""), "tint")) : null)),
        h("div", { class: "btns" },
          !slot ? h("button", { class: "btn", "aria-label": `Put ${key} in my plan`, onclick: () => {
            const spots = SLOTS.filter((s) => s.req.id === req.id);
            const target = spots.find((s) => s.id === ui.slot) ?? spots.find((s) => !state.slots[s.id].course) ?? spots[0];
            if (!okToMove(key, req.id, state.slots[target.id].term)) return;
            choose(key, req.id, state.slots[target.id].term); save(); say(`${key} is in your plan`); render();
          } }, "Put in Plan") : null,
          c ? h("button", { class: `btn${open ? "" : " dark"}`, "aria-expanded": String(open), "aria-label": `${open ? "Hide" : "See"} times for ${key}`, onclick: () => { open ? ui.open.delete(id) : ui.open.add(id); render(); } }, open ? "Hide Times" : "See Times") : null)),
      PLAN.byAudit && c?.prereq && ready.state !== "ok" ? h("p", { class: "note" }, c.prereq) : null,
      open && !slot && !hasRoom(req) ? h("p", { class: "note" }, h("b", null, `${needFor(key).title}. `), needFor(key).text) : null,
      note ? h("p", { class: "note" }, note) : null,
      open && c ? [pastGrades(key), sectionList(key, c, req.id), h("details", null, h("summary", null, "About This Class"), h("p", null, c.about, c.prereq ? ` ${c.prereq}` : ""))] : null);
  }

  function detailPanel() {
    const req = REQ.left.find((r) => r.id === ui.req) ?? REQ.left[0];
    if (!req) return h("section", { class: "card detail", id: "detail" }, h("div", { class: "detail-body" }, h("h2", { tabindex: "-1" }, "Nothing Left to Pick"), h("p", null, "Every requirement here is done or in progress. Ask your advisor to confirm before you apply to graduate.")));
    let options = optionsFor(req, ui.term);
    const only = onlyOnline();
    if (only) options = options.filter(({ c }) => c && onlineWays(c).length);
    const many = options.length > 6;
    const total = options.length;
    if (many) {
      const q = ui.search.trim().toLowerCase();
      options = options.filter(({ key, c }) =>
        (!q || `${key} ${c?.title ?? ""}`.toLowerCase().includes(q)) &&
        (!ui.readyOnly || forSpec(key) || planFor(req).some((x) => sameClass(x, key)) || (c && readiness(key, ui.term, c).state === "ok")));
    }
    const hasSeat = (c) => Boolean(c) && (only ? onlineOpen(c).length > 0 : c.sections.some(isOpen));
    const rank = ({ key, c }) => (forSpec(key) ? -8 : 0) + (req.kind === "open" ? (req.options.includes(base(key)) ? -16 : 0) + (key.startsWith(`${MAIN} `) ? -8 : 0) : 0) + (c ? 0 : 4) + (readiness(key, ui.term, c).state === "ok" ? 0 : 2) + (hasSeat(c) ? 0 : 1);
    options = options.map((o) => [rank(o), o]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    const matches = options.length;
    if (req.ranges) options = options.slice(0, 40);

    return h("section", { class: `card detail ${tone(req.group)}`, id: "detail", "aria-label": cap(req.name) },
      h("div", { class: "detail-top" },
        h("div", null, h("button", { class: "to-list", onclick: () => { const b = document.querySelector(".list .req[aria-current]") ?? document.querySelector(".list .req"); b?.scrollIntoView({ block: "center" }); b?.focus({ preventScroll: true }); } }, "Back to the List"),
          h("h2", { tabindex: "-1" }, cap(req.name)), req.note ? h("p", null, req.note) : null,
          coveredBy(req) ? h("p", null, `${coveredBy(req)} in your plan is on this list, so it can cover this too. Ask your advisor to confirm.`)
            : req.overlay && endTerm() < "1302" ? h("p", null, `Your plan ends in ${termName(endTerm())}, so you may not need this. Ask your advisor.`) : null,
          h("button", { class: "mark", onclick: () => mark(req.id, true), "aria-label": `I Already Have This: ${cap(req.name)}` }, "I Already Have This")),
        h("div", { class: "big" }, h("b", null, reqHours(req)), reqHours(req) === 1 ? "Hour" : "Hours")),
      h("div", { class: "detail-body" },
        req.closed ? h("p", { class: "empty" }, "This planner doesn't list these classes. Find them on ", h("a", { href: "https://classes.osu.edu/", target: "_blank", rel: "noopener noreferrer" }, "OSU's Class Search ↗"), ".") : [h("div", { class: "tools" },
          termCodes.length > 1 ? h("label", null, "Semester", termSelect()) : h("b", null, `${ui.filter === "online" ? "Online " : ""}${termName(ui.term)} Classes`),
          many ? h("input", { type: "search", id: "search", placeholder: "Search These Classes", "aria-label": "Search these classes", value: ui.search, oninput: (e) => { ui.search = e.target.value; render("search"); } }) : null,
          many ? h("label", null, h("input", { type: "checkbox", id: "ready", checked: ui.readyOnly, onchange: (e) => { ui.readyOnly = e.target.checked; render("ready"); } }), "Only Ones I Can Take") : null,
          h("label", null, h("input", { type: "checkbox", id: "seats", checked: ui.seatsOnly, onchange: (e) => { ui.seatsOnly = e.target.checked; render("seats"); } }), "Only Open Seats"),
          ui.filter === "online" ? null : h("label", null, h("input", { type: "checkbox", id: "online", checked: ui.online, onchange: (e) => { ui.online = e.target.checked; render("online"); } }), "Only Online"),
          many ? h("span", null, `${options.length} of ${total} shown`) : null),
        options.length ? [options.map((o) => courseRow(o, req)), matches > options.length ? h("p", { class: "empty" }, `${matches - options.length} more match. Search to narrow them down.`) : null] : h("p", { class: "empty" }, only && !total ? `No online sections for this in ${termName(ui.term)}.` : "No classes match. Try turning off a filter.")]));
  }

  // For transfer credit, test credit or anything an advisor approved that the audit doesn't show.
  function mark(id, on) {
    const list = marked.filter((x) => x !== id);
    if (on) list.push(id);
    try { localStorage.setItem(KEYS.marked, JSON.stringify(list)); } catch { unsaved = true; render(); return; }
    location.reload();
  }

  function termSelect() {
    return h("select", { id: "term", "aria-label": "Semester", onchange: (e) => { ui.term = e.target.value; render("term"); } },
      termCodes.map((t) => h("option", { value: t, selected: t === ui.term }, termName(t))));
  }

  function grouped(items, draw) {
    const groups = [...new Set(items.map((i) => i.group))];
    return groups.map((g) => h("div", { class: `group ${tone(g)}` }, h("h3", null, cap(g)), items.filter((i) => i.group === g).map(draw)));
  }

  function leftList() {
    return grouped(REQ.left, (r) => {
      const chosen = live().filter((s) => s.req === r).map((s) => state.slots[s.id]).filter((v) => v.course);
      const other = chosen.length ? null : coveredBy(r);
      const line = chosen.length ? chosen.map((v) => `${v.course}, ${termName(v.term)}`).join("; ") : other ? `${other} Can Cover This Too` : "Not Picked Yet";
      return reqButton(r, line, !chosen.length && !other);
    });
  }

  // Says why a semester is empty when the student isn't planning to take it, and where their next one is.
  function emptyNote() {
    const next = SLOTS.length ? REQ.planTerms.find((t) => t.code > ui.term && !D.isSummer(t.code) && !AWAY[t.code]) : null;
    return h("p", { class: "tip", id: "empty-term" }, h("b", null, `Nothing Is Planned for ${termName(ui.term)}. `),
      AWAY[ui.term] ? "You have this semester off. " : PACE.summer ? "Add a class from What I Need. " : "Your pace has no summer classes. ",
      !next ? "" : termCodes.includes(next.code) ? `To plan ${next.name}, choose it in the semester menu above. ` : `OSU hasn't posted ${next.name} classes yet. Once they're out, the planner opens there and suggests classes and times. `,
      AWAY[ui.term] || PACE.summer ? "" : ["To take summer classes, change Your Pace on the ", h("a", { href: "#plan" }, "Semester Plan"), " page."]);
  }

  function reqButton(r, line, todo) {
      return h("button", { class: `req${todo ? " todo" : ""}`, "aria-current": r.id === ui.req ? "true" : null, onclick: () => {
        ui.req = r.id; ui.slot = null; ui.search = ""; render();
        const d = document.getElementById("detail");
        if (matchMedia("(max-width: 900px)").matches) d.scrollIntoView({ block: "start" });
        d.querySelector("h2").focus({ preventScroll: true });
      } }, h("span", { class: "badge" }, h("b", null, reqHours(r)), h("small", null, reqHours(r) === 1 ? "hr" : "hrs")),
        h("span", { class: "req-text" }, h("b", null, cap(r.name)), h("small", null, line)));
  }

  function onlineList() {
    const rows = REQ.left.map((r) => ({ r, found: optionsFor(r, ui.term).filter(({ c }) => c && onlineWays(c).length) }));
    const none = rows.filter((x) => !x.found.length).map((x) => cap(x.r.name));
    return [
      grouped(rows.filter((x) => x.found.length).map((x) => ({ ...x, group: x.r.group })), ({ r, found }) => {
        const seats = found.filter(({ c }) => onlineOpen(c).length).length;
        return reqButton(r, `${plural(found.length, "Online Class", "es")}, ${seats ? `${seats} With Open Seats` : "All Full"}`, !seats);
      }),
      none.length ? h("p", { class: "no-online" }, h("b", null, `No Online Classes in ${termName(ui.term)}: `), `${none.join(", ")}.`) : null,
    ];
  }

  function doneList() {
    return grouped(REQ.done, (r) => {
      const list = r.courses;
      const now = list.some((c) => c.status !== "done");
      return h("div", { class: "req still" }, h("span", { class: `badge ${now ? "now" : "ok"}`, role: "img", "aria-label": now ? "Taking now" : "Done" }, now ? "…" : "✓"),
        h("span", { class: "req-text" }, h("b", null, cap(r.name)),
          list.map((c) => h("small", null, `${c.code}, ${hrs(c.hours)}${c.status === "done" ? "" : ", Taking Now"}`)),
          r.counted ? h("small", null, "Your Audit Counts This as Done") : null,
          r.marked ? h("small", null, "You Marked This Done. ", marked.includes(r.id) ? h("button", { class: "linkbtn", onclick: () => mark(r.id, false), "aria-label": `Undo ${r.name}` }, "Undo") : null) : null));
    });
  }

  function road() {
    const all = REQ.planTerms.map((t) => ({ t, n: live().filter((s) => state.slots[s.id].term === t.code).reduce((n, s) => n + slotHours(s), 0) }));
    const stops = all.filter((x) => x.n);
    // Back-to-back semesters away share one stop.
    const path = all.filter((x) => x.n || AWAY[x.t.code]).reduce((list, x) => {
      const last = list[list.length - 1];
      if (!x.n && last?.away === AWAY[x.t.code]) last.to = x.t.name;
      else list.push(x.n ? x : { ...x, away: AWAY[x.t.code], to: x.t.name });
      return list;
    }, []);
    return h("div", { class: "road" }, h("ol", { class: "wrap" },
      path.map(({ t, n, away, to }, i) => away
        ? h("li", { class: "away" }, h("a", { href: "#plan" }, h("i", null, star()), h("b", null, away), h("small", null, to === t.name ? t.name : `${t.name} to ${to}`)))
        : h("li", { class: i ? "" : "next" }, h("a", { href: i ? "#plan" : "#schedule", onclick: () => { if (!i && termCodes.includes(t.code)) ui.term = t.code; } }, h("i", null, n), h("b", null, t.name), h("small", null, i ? hrs(n) : "Up Next")))),
      h("li", { class: "grad" }, h("span", null, h("i", null, gradCap()), h("b", null, "Graduate"), h("small", null, stops.length ? `After ${stops[stops.length - 1].t.name}` : "")))));
  }
  function star() {
    const el = h("span", { class: "cap", "aria-hidden": "true" });
    el.innerHTML = '<svg viewBox="0 0 32 32"><path d="M16 2l4.1 9.6 10.4.9-7.9 6.8 2.4 10.2L16 24.1l-9 5.4 2.4-10.2-7.9-6.8 10.4-.9z"/></svg>';
    return el;
  }
  function gradCap() {
    const el = h("span", { class: "cap", "aria-hidden": "true" });
    el.innerHTML = '<svg viewBox="0 0 32 32"><path d="M16 6L1 13l15 7 15-7z"/><path d="M7 18v6q9 6 18 0v-6l-9 4z"/><path d="M28 14v9" fill="none" stroke="currentColor" stroke-width="2"/></svg>';
    return el;
  }

  // Once a semester is over, only a newer audit can say which of its classes count.
  function newAuditTip() {
    if (AUDIT.sample) return null;
    const add = (text) => h("a", { href: "#audit" }, text);
    if (state.past) return h("p", { class: "alert" }, h("b", null, `${D.termName(state.past)} Is Over, and Your Plan Still Had Classes in It. `), "They were moved to later semesters. If you took them, ", add("add your newest audit"), " so they count as done.");
    const last = COURSES.map((c) => D.termCode(c.term)).filter(Boolean).sort().pop();
    const before = { 2: (y) => `1${String(y - 1).padStart(2, "0")}8`, 4: (y) => `1${String(y).padStart(2, "0")}2`, 8: (y) => `1${String(y).padStart(2, "0")}2` };
    const passed = before[termCodes[0][3]](Number(termCodes[0].slice(1, 3)));
    // A class with no semester on it might be one of them, so then this stays quiet.
    const unsure = COURSES.some((c) => c.status !== "done" && !D.termCode(c.term));
    return !SAVED || unsure || !last || last >= passed ? null
      : h("p", { class: "tip" }, h("b", null, `Your Audit Doesn't List Any ${D.termName(passed)} Classes. `), "If you took some, ", add("add your newest audit"), " so they count. If you didn't, you're all set.");
  }
  const goPace = (e) => { e.preventDefault(); ui.toPace = true; location.hash = "plan"; };

  function viewLeft() {
    const sum = (f) => COURSES.filter(f).reduce((n, c) => n + c.hours, 0);
    const done = sum((c) => c.status === "done") + (AUDIT.unlisted?.hours ?? 0);
    const now = sum((c) => c.status !== "done");
    const left = REQ.left.reduce((n, r) => n + reqHours(r), 0);
    const short = REQ.degreeHours - done - now - left;
    const tip = AUDIT.tip && !marked.length ? AUDIT.tip
      : AUDIT.leftHours !== undefined && !marked.length && Math.abs(AUDIT.leftHours - left) > 1 ? `Your audit says ${AUDIT.leftHours} hours left, and this planner counts ${left}. Ask which electives you still need.` : "";
    return [
      h("section", { class: "hero tall" }, photo(), h("div", { class: "wrap" },
        h("h2", null, `${left} Hours to Go`),
        h("p", null, done || now ? `You've finished ${done} hours and you're taking ${now} now.` : "Here's everything left, from your first class to your last."),
        h("div", { class: "bar", role: "img", "aria-label": `${done} hours done, ${now} in progress, ${left} left` },
          [["done", done, "Done"], ["now", now, "Now"], ["left", left, "Left"]].filter((x) => x[1]).map(([k, n, text]) => h("i", { class: `k-${k}`, style: `flex:${n}` }, `${n} ${text}`))))),
      road(),
      h("div", { class: "wrap page" },
        !NEXT && !takes(ui.term) ? emptyNote() : null,
        SLOTS.length ? h("p", { class: "soft pace-line" }, "Can't take classes some semesters? ", h("a", { href: "#plan", onclick: goPace }, "Mark them off"), ".") : null,
        newAuditTip(),
        shiftedNote(),
        AUDIT.sample ? h("p", { class: "tip" }, h("b", null, "This Is a Made-Up Student. "), "Look around, then ", h("a", { href: "#audit" }, "add your own audit"), ".") : null,
        STALE ? h("p", { class: "alert" }, h("b", null, "Please Add Your Audit Again. "), "This page now reads your major and transfer credit much better, but the plan saved here came from the older version. ", h("a", { href: "#audit" }, "Add your audit PDF"), " to fix it.") : null,
        needBox(),
        h("div", { class: "tips" },
          transferTip(),
          tip ? h("p", { class: "tip" }, h("b", null, "Check This With Your Advisor: "), tip) : null,
          PACE.by && endTerm() > PACE.by ? h("p", { class: "tip" }, h("b", null, "This Plan Runs Past Your Goal. "), `It ends in ${termName(endTerm())}, and you wanted to finish by ${termName(PACE.by)}. `, h("a", { href: "#plan" }, "Change your pace"), " to see what would get you there.") : null,
          majorTip(AUDIT, true),
          AUDIT.checks?.length ? h("p", { class: "tip" }, h("b", null, "Also Still Open on Your Audit: "), `${AUDIT.checks.slice(0, 5).join("; ")}.`) : null,
          AUDIT.oldGE && !PLAN.byAudit ? h("p", { class: "tip" }, h("b", null, "Your General Education Isn't Listed Here. "), "Your audit uses the rules from before Autumn 2022. Check the audit itself for those classes.") : null,
          short > 0 ? h("p", { class: "tip" }, h("b", null, `You'll Also Need ${hrs(short)} of Anything. `), `The degree takes ${REQ.degreeHours} hours in total.`) : null),
        h("div", { class: "split" },
          h("section", { class: "list", "aria-label": "Requirements" },
            h("div", { class: "seg" },
              [["left", "Still Need"], ["online", "Online"], ["done", "Done or Taking Now"]].map(([v, t]) =>
                h("button", { "aria-pressed": String(ui.filter === v), onclick: () => {
                  ui.filter = v;
                  const offers = (r) => optionsFor(r, ui.term).some(({ c }) => c && onlineWays(c).length);
                  if (v === "online" && REQ.left.length && !offers(REQ.left.find((r) => r.id === ui.req) ?? REQ.left[0])) ui.req = (REQ.left.find(offers) ?? REQ.left[0]).id;
                  render();
                } }, t))),
            ui.filter === "left" ? leftList() : ui.filter === "online" ? onlineList() : doneList()),
          detailPanel())),
    ];
  }

  // ---------- Schedule ----------
  function calendar(list, bad) {
    const blocks = list.filter((p) => p.s).flatMap((p) => realMeetings(p.s).flatMap((m) => [...m.days].map((d) => ({ p, m, d }))))
      .filter((b, i, all) => all.findIndex((x) => x.p === b.p && x.d === b.d && x.m.start === b.m.start && x.m.end === b.m.end) === i);
    // Blocks at the same time sit side by side, so none is hidden behind another.
    for (const d of new Set(blocks.map((b) => b.d))) {
      let lanes = [];
      for (const b of blocks.filter((x) => x.d === d).sort((x, y) => minutes(x.m.start) - minutes(y.m.start))) {
        if (lanes.every((end) => end <= minutes(b.m.start))) lanes = [];
        const free = lanes.findIndex((end) => end <= minutes(b.m.start));
        b.lane = free < 0 ? lanes.length : free;
        b.lanes = lanes;
        lanes[b.lane] = minutes(b.m.end);
      }
    }
    const from = Math.min(9 * 60, ...blocks.map((b) => minutes(b.m.start)));
    const to = Math.max(16 * 60, ...blocks.map((b) => minutes(b.m.end)));
    const first = Math.floor(from / 60);
    const last = Math.ceil(to / 60);
    const px = 66;
    const height = `height:${(last - first) * px}px`;
    const tint = tints(list);
    const clock = (x) => `${x % 12 || 12} ${x < 12 ? "AM" : "PM"}`;
    const loose = (text) => [...new Set(list.filter((p) => p.s && !realMeetings(p.s).length && noTime(p.s) === text).map((p) => p.key))];
    return h("div", { class: "card cal" },
      h("div", { class: "cal-in" },
        h("div", { class: "day" }), ["M", "T", "W", "R", "F"].map((d) => h("div", { class: "day" }, DAYS[d])),
        h("div", { class: "hours", style: height }, Array.from({ length: last - first }, (_, i) => h("span", { style: `top:${i * px}px` }, clock(first + i)))),
        ["M", "T", "W", "R", "F"].map((d) => h("div", { class: "col", style: height },
          blocks.filter((b) => b.d === d).map(({ p, m, lane, lanes }) => {
            const top = (minutes(m.start) / 60 - first) * px;
            const tall = ((minutes(m.end) - minutes(m.start)) / 60) * px;
            const wide = 100 / lanes.length;
            const side = lanes.length > 1 ? `;left:calc(${lane * wide}% + 3px);right:calc(${100 - (lane + 1) * wide}% + 3px)` : "";
            return h("div", { class: `block ${tint[p.key]}${bad.has(p.key) ? " clash" : ""}${side ? " slim" : ""}`, style: `top:${top}px;height:${tall}px${side}` },
              h("b", null, p.key), tall > 40 ? h("span", null, shortTime(m)) : null, tall > 74 ? h("span", null, m.place) : null);
          })))),
      ["Online, Any Time", "Time Not Set"].map((text) => (loose(text).length ? h("div", { class: "online" }, h("b", null, text), loose(text).map((k) => h("span", { class: `pill ${tint[k]}` }, k))) : null)));
  }
  function tints(list) {
    const keys = [...new Set(list.map((p) => p.key))];
    return Object.fromEntries(keys.map((k, i) => [k, `fill-${i % 6}`]));
  }

  function copyNumber(id) {
    return h("button", { class: "num", "aria-label": `Copy class number ${id}`, onclick: async (e) => {
      const btn = e.currentTarget;
      try { await navigator.clipboard.writeText(id); btn.lastChild.textContent = "Copied"; say(`Copied ${id}`); }
      catch { btn.lastChild.textContent = "Select and Copy"; }
      setTimeout(() => { btn.lastChild.textContent = "Copy"; }, 1600);
    } }, h("b", null, id), h("small", null, "Copy"));
  }

  // ---------- Schedule upload ----------
  // A picture or class numbers are matched to real sections, and nothing changes until the student says it's right.
  const up = { open: false, busy: false, problem: "", text: "", read: null, undo: null };
  const timed = (s) => realMeetings(s).length > 0;
  async function readSchedule(get) {
    if (up.busy || AWAY[ui.term]) return;
    up.open = true; up.busy = true; up.problem = ""; up.undo = null;
    render();
    try {
      await D.loadSubjects();
      const got = await get(DATA.terms[ui.term].courses);
      const old = up.read?.term === ui.term && got.add ? up.read : null;
      const fresh = got.found.filter((f) => !old?.found.some((x) => x.key === f.key && x.options.some((o) => f.options.includes(o))));
      up.read = { term: ui.term, found: [...(old?.found ?? []), ...fresh.map((f) => ({ ...f, id: null }))], unread: old?.unread ?? got.unread, missed: got.missed ?? [], keep: old?.keep ?? {},
        // Only class numbers typed in, with no picture or pasted schedule before them.
        numbersOnly: Boolean(got.typed) && (old?.numbersOnly ?? true) };
      up.text = "";
      say("Your schedule was read. Check it below.");
    } catch (e) { up.problem = e instanceof window.SCHEDULE_READER.ScheduleError ? e.message : "That couldn't be read. Try another picture."; }
    up.busy = false;
    render();
    const el = document.getElementById(up.read && !up.problem ? "schedule-review" : "upload");
    el?.scrollIntoView({ block: "start" });
    el?.focus({ preventScroll: true });
  }
  const readPicture = (file) => file && readSchedule((courses) => window.SCHEDULE_READER.readPicture(file, courses));
  const readNumbers = (add) => readSchedule((courses) => ({ ...window.SCHEDULE_READER.readText(up.text, courses), add }));
  addEventListener("paste", (e) => {
    const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
    if (tab() === "schedule" && file) { e.preventDefault(); readPicture(file); }
  });

  // Works out the new schedule from what was read, next to the one that's there now.
  function newSchedule() {
    const now = picked(ui.term);
    const rows = [];
    for (const key of new Set(up.read.found.map((f) => f.key))) {
      const c = courseAt(key, ui.term);
      const before = now.filter((p) => p.key === key).map((p) => p.s?.id ?? p.id);
      const mine = up.read.found.filter((f) => f.key === key);
      const all = new Set(mine.flatMap((f) => f.options));
      const parts = mine.map((f) => {
        const ways = f.options.map((id) => c.sections.find((s) => s.id === id));
        const linked = (s) => s.auto.some((a) => all.has(a)) || kidsOf(c, s).some((k) => all.has(k.id));
        return { f, ways, s: ways.find((s) => s.id === f.id) ?? ways.find((s) => before.includes(s.id)) ?? ways.find(linked) ?? ways[0] };
      });
      const ids = new Set(parts.map((p) => p.s.id));
      // An online lecture or lab isn't in the picture, so it's added from the part that is, if there's only one it could be.
      const extra = [];
      let lost = "";
      for (const { s } of parts) {
        const tops = s.auto.map((a) => c.sections.find((x) => x.id === a)).filter(Boolean);
        if (tops.length && !tops.some((t) => ids.has(t.id))) {
          const t = tops.find((x) => before.includes(x.id)) ?? (tops.length === 1 ? tops[0] : null);
          if (t) { ids.add(t.id); extra.push(t); } else lost = tops[0].type.toLowerCase();
        }
        for (const k of kidsOf(c, s)) if (before.includes(k.id) && !ids.has(k.id) && !timed(k)) { ids.add(k.id); extra.push(k); }
      }
      const same = before.length === ids.size && before.every((id) => ids.has(id));
      parts.sort((a, b) => a.s.type.localeCompare(b.s.type));
      rows.push({ key, c, parts, extra, lost, ids: [...ids], status: same ? "same" : before.length ? "moved" : "new", was: now.filter((p) => p.key === key && p.s && !ids.has(p.s.id)).map((p) => p.s) });
    }
    rows.sort((a, b) => (a.status === "same") - (b.status === "same") || a.key.localeCompare(b.key));
    // Typed class numbers are usually there to add a class, so the rest stay, apart from another version of a course
    // that was typed. A picture or a pasted schedule is the whole schedule, so what isn't in it starts unticked.
    const replaced = (key) => rows.some((r) => sameClass(r.key, key));
    const others = [...new Set(now.map((p) => p.key))].filter((k) => !rows.some((r) => r.key === k)).map((key) => {
      const parts = now.filter((p) => p.key === key);
      const online = parts.every((p) => p.s && !timed(p.s));
      return { key, parts, online, keep: up.read.keep[key] ?? (up.read.numbersOnly ? !replaced(key) : online || up.read.unread.length > 0 || up.read.missed.length > 0) };
    });
    const picks = [...rows.flatMap((r) => r.ids.map((id) => `${r.key}|${id}`)), ...others.filter((o) => o.keep).flatMap((o) => o.parts.map((p) => `${p.key}|${p.s?.id ?? p.id}`))];
    const keys = [...new Set(picks.map((p) => p.split("|")[0]))];
    return { rows, others, picks, keys, hours: keys.reduce((n, k) => n + (courseAt(k, ui.term)?.max ?? 0), 0) };
  }
  function applySchedule() {
    const next = newSchedule();
    const before = JSON.stringify(state);
    const stood = D.standing(PLAN, state.slots, size);
    state.picks[ui.term] = next.picks;
    // A class that's leaving this semester gives up its spot only if a new one needs it.
    const gone = next.others.filter((o) => !o.keep).flatMap((o) => SLOTS.filter((s) => state.slots[s.id].term === ui.term && state.slots[s.id].course && base(state.slots[s.id].course) === base(o.key)));
    const held = gone.map((s) => [s, { ...state.slots[s.id] }]);
    for (const s of gone) state.slots[s.id].course = null;
    for (const { key } of next.rows) {
      const req = reqForCourse(key) ?? (() => { const a = needFor(key); return a.ok ? a.req : null; })();
      if (req) assign(key, req.id, ui.term);
    }
    for (const [s, v] of held) if (!state.slots[s.id].course && !SLOTS.some((o) => state.slots[o.id].course && base(state.slots[o.id].course) === base(v.course))) state.slots[s.id] = v;
    // A class that's still needed but no longer in the schedule can't stay in this semester, since later ones count on it.
    const left = held.filter(([s, v]) => state.slots[s.id] === v).map(([s]) => s.id);
    if (left.length) {
      const after = D.termsFrom(ui.term, 2)[1];
      const enrolled = SLOTS.filter((s) => state.slots[s.id].term === ui.term && next.keys.some((k) => sameClass(k, state.slots[s.id].course))).map((s) => s.id);
      mendPlan(stood, { later: Object.fromEntries(left.map((id) => [id, after])), locked: new Set(enrolled) });
    }
    save();
    Object.assign(up, { open: false, read: null, problem: "", text: "", undo: before });
    say("Your schedule is updated");
    render();
    document.getElementById("schedule-done")?.focus({ preventScroll: true });
    scrollTo(0, 0);
  }

  function numbersForm(add) {
    return h("form", { class: "numbers", onsubmit: (e) => { e.preventDefault(); if (up.text.trim()) readNumbers(add); } },
      h("label", { for: "numbers" }, add ? "Something Missing? Add Its Class Number" : "Or Type Your Class Numbers"),
      h("div", { class: "need-row" },
        h("input", { type: "text", id: "numbers", autocomplete: "off", "aria-describedby": "numbers-note", placeholder: "Try 10468", value: up.text, oninput: (e) => { up.text = e.target.value; } }),
        h("button", { class: "btn main" }, add ? "Add" : "Find")),
      h("small", { class: "soft", id: "numbers-note" }, "They're the 4 or 5 digit numbers next to each class in BuckeyeLink. Put a space between them."));
  }
  function uploadCard() {
    return h("section", { class: "card upload", id: "upload", tabindex: "-1", "aria-label": "Upload My Schedule" },
      h("h2", null, "Upload My Schedule"),
      h("p", null, `Open your ${termName(ui.term)} weekly schedule in BuckeyeLink and take a screenshot with the class boxes showing. You'll see what changes before anything is saved.`),
      h("label", { class: `drop short${up.busy ? " busy" : ""}`,
        ondragover: (e) => { e.preventDefault(); e.currentTarget.classList.add("over"); },
        ondragleave: (e) => e.currentTarget.classList.remove("over"),
        ondrop: (e) => { e.preventDefault(); e.currentTarget.classList.remove("over"); readPicture(e.dataTransfer.files[0]); } },
        h("input", { type: "file", id: "picture", class: "sr", accept: "image/*", "aria-describedby": "picture-note", onchange: (e) => readPicture(e.target.files[0]) }),
        h("b", null, up.busy ? "Reading Your Schedule…" : "Drop or Paste Your Screenshot"),
        h("span", { class: "btn main" }, "Choose a Picture"),
        h("small", { id: "picture-note" }, "It's read inside this browser. The picture is never uploaded or saved.")),
      up.problem ? h("p", { class: "alert", role: "alert" }, up.problem) : null,
      numbersForm(false));
  }
  const sectionLine = (s) => h("div", { class: "pick-time" }, timed(s) ? realMeetings(s).map((m) => [dayDots(m.days), h("b", null, shortTime(m)), h("span", null, m.place)]) : h("b", null, noTime(s)), h("span", { class: "soft" }, `${s.type}, Class ${s.id}`));
  function scheduleReview() {
    const next = newSchedule();
    const { unread, missed } = up.read;
    const list = next.picks.map((p) => { const [key, id] = p.split("|"); return { key, s: courseAt(key, ui.term)?.sections.find((x) => x.id === id) }; });
    const taking = COURSES.filter((c) => c.status !== "done" && D.termCode(c.term) === ui.term && !next.keys.some((k) => sameClass(k, c.code))).reduce((n, c) => n + c.hours, 0);
    const load = next.hours + taking;
    const label = { same: ["No Change", ""], moved: ["Changed", "warn"], new: ["New Class", "good"] };
    // Classes being kept that weren't in what was added, and what the total would be without them.
    const maybe = next.others.filter((o) => o.keep);
    const sure = load - maybe.reduce((n, o) => n + (courseAt(o.key, ui.term)?.max ?? 0), 0);
    return h("section", { class: "card upload", id: "schedule-review", tabindex: "-1", "aria-label": "Check your schedule" },
      h("h2", null, "Does This Look Right?"),
      h("p", null, `${plural(next.rows.length, "class", "es")} matched Ohio State's ${termName(ui.term)} list. Check that they're all here. Nothing changes until you press Update My Schedule.`),
      unread.length ? h("div", { class: "alert" }, h("p", null, `${unread.length > 1 ? `These ${unread.length} boxes` : "This box"} couldn't be matched for sure, so ${unread.length > 1 ? "they aren't" : "it isn't"} included. This planner doesn't list every class. If you know the class number, add it below.`),
        h("div", { class: "unread" }, unread.map((src, i) => h("img", { src, alt: `Class box ${i + 1} from your picture that couldn't be matched` })))) : null,
      missed.length ? h("p", { class: "alert" }, `No section was found for ${listText(missed)}. Check the number, or add it from What I Need.`) : null,
      h("ul", { class: "read" }, next.rows.map((r) => h("li", null,
        h("div", { class: "read-top" }, h("h3", null, r.key), chip(...label[r.status]), h("span", null, r.c.title)),
        r.parts.map((p, i) => [sectionLine(p.s),
          p.ways.length > 1 ? h("label", { class: "which" }, "More than one section could be yours. Pick the right one:",
            h("select", { id: `which-${r.key}-${i}`, onchange: (e) => { p.f.id = e.target.value; render(e.target.id); } },
              p.ways.map((s) => h("option", { value: s.id, selected: s === p.s }, [`Class ${s.id}`, ...realMeetings(s).slice(0, 1).map((m) => `${dayText(m.days)}, ${m.place}`), s.teachers.join(" and ")].filter(Boolean).join(", "))))) : null]),
        r.extra.map((s) => [sectionLine(s), h("small", { class: "soft" }, timed(s) ? `Ohio State pairs this ${s.type.toLowerCase()} with it, but it wasn't in what you added. Check that it's yours.` : "This online part goes with it.")]),
        r.lost ? h("small", { class: "bad" }, `This also needs a ${r.lost}. Add its class number below.`) : null,
        r.was.length ? h("small", { class: "soft" }, `Was ${r.was.map((s) => (timed(s) ? realMeetings(s).map((m) => `${dayText(m.days)} ${shortTime(m)}`).join(" and ") : "online")).join("; ")}.`) : null))),
      next.others.length ? h("div", { class: "changes", role: "group", "aria-labelledby": "others-name" }, h("b", { id: "others-name" }, "In Your Planner but Not in What You Added"),
        next.others.map((o) => h("label", { class: "check" },
          h("input", { type: "checkbox", id: `keep-${o.key}`, checked: o.keep, onchange: (e) => { up.read.keep[o.key] = e.target.checked; render(e.target.id); } }),
          h("span", null, h("b", null, `Keep ${o.key}`), up.read.numbersOnly ? ". Uncheck it if you aren't taking it." : o.online ? ". It has no set time, so it wouldn't show in a picture. Uncheck it if you aren't enrolled." : ". Uncheck it if you dropped it."))),
        next.others.some((o) => !o.keep && !next.rows.some((r) => sameClass(r.key, o.key)) && SLOTS.some((s) => state.slots[s.id].term === ui.term && sameClass(state.slots[s.id].course, o.key))) ? h("small", { class: "soft" }, "If you still need a class you don't keep, it moves to a later semester, and so do the classes that come after it.") : null) : null,
      clashes(list).map(([a, b]) => h("p", { class: "alert" }, `${a.key} and ${b.key} overlap. Check that both are right.`)),
      h("p", { class: load < 12 || load > 18 ? "alert" : "soft" }, h("b", null, `New Total: ${hrs(load)}. `), load < 12 ? "Full time at Ohio State is 12 to 18 hours, and going under can affect financial aid and housing." : load > 18 ? "That's over the usual 18, so check with your advisor." : sure < 12 && maybe.length ? `That's full time, but it's only ${hrs(sure)} without ${listText(maybe.map((o) => o.key))}. Make sure you're enrolled in ${maybe.length > 1 ? "them" : "it"}.` : "That's full time."),
      up.problem ? h("p", { class: "alert", role: "alert" }, up.problem) : null,
      numbersForm(true),
      h("div", { class: "btns" },
        h("button", { class: "btn main", onclick: applySchedule }, "Update My Schedule"),
        h("button", { class: "btn", onclick: () => { Object.assign(up, { read: null, problem: "", text: "", open: true }); render(); document.getElementById("picture")?.focus(); } }, "Try Another Picture"),
        h("button", { class: "btn", onclick: () => { Object.assign(up, { read: null, problem: "", text: "", open: false }); render("upload-open"); } }, "Cancel")));
  }

  function viewSchedule() {
    const list = picked(ui.term);
    const pairs = clashes(list);
    const bad = new Set(pairs.flat().map((p) => p.key));
    const keys = [...new Set(list.map((p) => p.key))];
    const tint = tints(list);
    const hours = keys.reduce((n, k) => n + (courseAt(k, ui.term)?.max ?? 0), 0);
    const full = list.filter((p) => p.s?.seats && !isOpen(p.s));
    const taking = COURSES.filter((c) => c.status !== "done" && D.termCode(c.term) === ui.term && !keys.some((k) => sameClass(k, c.code))).reduce((n, c) => n + c.hours, 0);
    const load = hours + taking;
    const unlisted = COURSES.filter((c) => c.status !== "done" && D.termCode(c.term) === ui.term && !keys.some((k) => sameClass(k, c.code))).map((c) => c.code);
    const ideas = keys.filter((k) => SLOTS.some((s) => isIdea(s) && base(state.slots[s.id].course) === base(k)));
    const plannedHours = [...new Set((REQ.draftPicks[ui.term] ?? []).map((p) => p.split("|")[0]))].reduce((n, k) => n + (courseAt(k, ui.term)?.max ?? 0), 0);
    const untimed = live().map((s) => state.slots[s.id]).filter((v) => v.course && v.term === ui.term && !keys.some((k) => base(k) === base(v.course))).map((v) => v.course);
    return [
      hero(`${termName(ui.term)} Schedule`, `${plural(keys.length, "class", "es")}, ${plural(hours, "hour")}. Use the class numbers to enroll in BuckeyeLink.`, [
        termCodes.length > 1 ? termSelect() : null,
        AWAY[ui.term] ? null : h("button", { class: "btn", id: "upload-open", "aria-expanded": String(up.open), onclick: () => { Object.assign(up, { open: !up.open, read: null, problem: "", undo: null }); render("upload-open"); } }, "Upload My Schedule"),
        REQ.draftPicks[ui.term]?.length ? h("button", { class: "btn", onclick: () => {
          if (!confirm("Replace this schedule with the suggested one?")) return;
          useDraft(ui.term); save(); render();
        } }, "Use Suggested Schedule") : null,
        h("button", { class: "btn", onclick: () => window.print() }, "Print")]),
      h("div", { class: "wrap page" },
        up.undo ? h("div", { class: "tip", id: "schedule-done", tabindex: "-1" }, h("b", null, "Your Schedule Is Updated. "), "Not what you wanted? ", h("button", { class: "linkbtn", onclick: () => { state = JSON.parse(up.undo); up.undo = null; save(); say("Your old schedule is back"); render(); } }, "Undo")) : null,
        shiftedNote(),
        up.read?.term === ui.term ? scheduleReview() : up.open ? uploadCard() : null,
        !load && !untimed.length && !REQ.draftPicks[ui.term]?.length && (D.isSummer(ui.term) || AWAY[ui.term]) ? emptyNote() : load < 12 ? h("p", { class: "alert" }, h("b", null, `${load ? `This Is Only ${hrs(load)}. ` : "Nothing Is Scheduled Yet. "}`), "Full time at Ohio State is 12 to 18 hours, and going under can affect financial aid and housing. ",
          plannedHours + taking > load && plannedHours + taking >= 12 ? "Press Use Suggested Schedule to fill it." : "Add more from What I Need, or ask your advisor.") : null,
        ideas.length ? h("p", { class: "tip" }, h("b", null, "Suggested to Keep You Full Time: "), `${listText(ideas)}. ${full.some((p) => ideas.includes(p.key)) ? "The" : `${ideas.length > 1 ? "They have" : "It has"} open seats and the`} prereqs look met. Press Change Class to swap ${ideas.length > 1 ? "any of them" : "it"}.`) : null,
        unlisted.length ? h("p", { class: "alert" }, h("b", null, "Not on This Calendar: "), `You're already enrolled in ${listText(unlisted)}, and the times here don't work around ${unlisted.length > 1 ? "them" : "it"}. Press Upload My Schedule to add ${unlisted.length > 1 ? "them" : "it"} and see if anything overlaps.`) : null,
        AWAY[ui.term] && keys.length ? h("p", { class: "alert" }, h("b", null, "You Have This Semester Off. "), `${listText(keys)} ${keys.length > 1 ? "aren't" : "isn't"} part of your plan.`) : null,
        pairs.map(([a, b]) => h("p", { class: "alert" }, `${a.key} and ${b.key} overlap. Pick a different time for one of them.`)),
        missingParts(list).map((m) => h("p", { class: "alert" }, `${m.key} also needs a ${m.type}. Click Change Time to pick one.`)),
        untimed.length ? h("p", { class: "tip untimed" }, h("b", null, "No Time Picked Yet: "), `${untimed.join(", ")}. Open ${untimed.length > 1 ? "them" : "it"} in What I Need to add ${untimed.length > 1 ? "times" : "a time"}.`) : null,
        full.map((p) => h("p", { class: "alert" }, `${p.key} class ${p.s.id} is full. Pick another time, or join its waitlist.`)),
        list.filter((p) => p.gone && !fetching && !D.missedSubjects()).map((p) => h("p", { class: "alert" }, `${p.key} class ${p.id} isn't on OSU's list anymore. Remove it and pick another time.`)),
        calendar(list, bad),
        h("h2", { class: "sub" }, "Your Classes"),
        keys.length ? h("div", { class: "picks" }, keys.map((k) => {
          const c = courseAt(k, ui.term);
          const req = reqForCourse(k);
          return h("article", { class: "card pick" },
            h("div", { class: `pick-top ${tint[k]}` }, h("h3", null, classLink(k, ui.term)), h("span", null, c ? hoursOf(c) : "")),
            h("div", { class: "pick-body" },
              c?.title ? h("h4", null, c.title) : null,
              list.filter((p) => p.key === k).map((p) => p.s
                ? h("div", { class: "pick-sec" },
                    realMeetings(p.s).length ? realMeetings(p.s).map((m) => h("div", { class: "pick-time" }, dayDots(m.days), h("b", null, shortTime(m)))) : h("div", { class: "pick-time" }, h("b", null, noTime(p.s))),
                    h("p", null, teachers(p.s, k)),
                    /Lab|Recit/.test(p.s.type) ? null : pastGrades(k, p.s),
                    seatMeter(p.s), copyNumber(p.s.id))
                : h("p", null, fetching || D.missedSubjects() ? `Class ${p.id} is waiting for its class list.` : `Class ${p.id} is no longer listed.`)),
              req ? h("p", { class: "counts" }, "Counts for ", h("b", null, cap(req.name)), ideas.includes(k) ? ". Suggested." : "") : h("p", { class: "note" }, h("b", null, `${needFor(k).title}. `), needFor(k).text),
              h("div", { class: "btns" },
                req && ideas.includes(k) ? h("button", { class: "btn", "aria-label": `Pick a different class instead of ${k}`, onclick: () => { ui.req = req.id; ui.slot = SLOTS.find((s) => s.req === req && sameClass(state.slots[s.id].course, k))?.id; ui.filter = "left"; ui.online = false; ui.search = ""; ui.toDetail = true; location.hash = "left"; } }, "Change Class") : null,
                req ? h("button", { class: "btn", "aria-label": `Change time for ${k}`, onclick: () => { ui.req = req.id; ui.open.add(`${req.id}|${k}`); ui.filter = "left"; ui.online = false; ui.search = k; ui.toDetail = true; location.hash = "left"; } }, "Change Time") : null,
                h("button", { class: "btn", "aria-label": `Remove ${k}`, onclick: () => dropCourse(k, ui.term) }, "Remove"))));
        })) : h("p", { class: "empty" }, "Nothing here yet. Go to What I Need, open a class, and add a time.")),
    ];
  }

  // ---------- Pace ----------
  let paceDraft = null;
  const paceMemo = new Map();
  const PACES = [[0, "Full Time"], [4, "Up to 4 Classes"], [3, "Up to 3 Classes"], [2, "Up to 2 Classes"], [1, "1 Class"]];
  const SUMMERS = [[0, "No Summer Classes"], [1, "Up to 1 Class"], [2, "Up to 2 Classes"], [3, "Up to 3 Classes"]];
  const STARTS = [[0, "Any Time"], [540, "9 AM"], [600, "10 AM"], [660, "11 AM"], [720, "Noon"]];
  const WEEKDAYS = [["M", "Mon"], ["T", "Tue"], ["W", "Wed"], ["R", "Thu"], ["F", "Fri"]];
  const paceName = (p) => (p.classes ? `${PACES.find((x) => x[0] === p.classes)[1]} a Semester` : "Full Time") + (p.summer ? `, Plus ${plural(p.summer, "Class", "es")} in Summer` : "");
  // When a plan would finish. Civic Literacy shares a class with another requirement, so it's left out.
  function finishOf(plan) {
    const reqOf = new Map(plan.left.flatMap((r) => r.slots.map((s) => [s.id, r])));
    const used = Object.entries(plan.plan).filter(([id]) => !reqOf.get(id)?.overlay).map(([, v]) => v.term).filter(Boolean);
    return { end: used.sort().at(-1) ?? "", count: new Set(used).size };
  }
  function tryPace(pace) {
    const key = JSON.stringify(pace);
    if (!paceMemo.has(key)) paceMemo.set(key, finishOf(D.build(window.REQUIREMENTS, DATA, AUDIT, marked, { track: TRACK, pace })));
    return paceMemo.get(key);
  }
  // The lightest pace that still finishes by the goal.
  function paceFor(goal, draft) {
    for (const classes of [1, 2, 3, 4, 0]) {
      for (const summer of [0, 1, 2, 3]) {
        const p = cleanPace({ off: draft.off, classes, summer });
        if (tryPace(p).end && tryPace(p).end <= goal) return p;
      }
    }
    return null;
  }
  function paceCard() {
    const draft = paceDraft ?? { ...PACE };
    const set = (change, id) => { paceDraft = cleanPace({ ...draft, ...change }); render(id); };
    const first = REQ.planTerms[0]?.code ?? "";
    const ahead = first ? D.termsFrom(first, 25) : [];
    const offNow = draft.off ?? Object.keys(PLAN.away);
    // Summers only show once summer classes are on, unless one is already set as a semester off.
    const offOptions = ahead.slice(0, 13).filter((t) => !t.endsWith("4") || draft.summer || offNow.includes(t));
    const coming = D.coming(DATA, Object.fromEntries(offNow.map((t) => [t, true])), draft.summer);
    const changed = JSON.stringify(cleanPace(draft)) !== JSON.stringify(PACE);
    const next = tryPace(cleanPace({ classes: draft.classes, summer: draft.summer, off: draft.off }));
    const nowEnd = endTerm();
    const late = Boolean(draft.by && next.end > draft.by);
    const goal = late ? paceFor(draft.by, draft) : null;
    const select = (id, label, list, value, change) => h("div", { class: "pace-field" },
      h("label", { for: id }, label),
      h("select", { id, onchange: (e) => change(e.target.value) }, list.map(([v, text]) => h("option", { value: v, selected: String(v) === String(value ?? (typeof v === "number" ? 0 : "")) }, text))));
    const cell = (classes, summer) => {
      const r = tryPace(cleanPace({ classes, summer, off: draft.off }));
      const mine = (draft.classes ?? 0) === classes && Boolean(draft.summer) === Boolean(summer);
      return h("td", { class: mine ? "mine" : "" }, r.end ? [h("b", null, D.termName(r.end)), h("small", null, plural(r.count, "semester"))] : "Nothing Left");
    };
    return h("section", { class: "card keep pace", id: "pace" },
      h("h2", { tabindex: "-1" }, "Your Pace"),
      h("p", { class: "soft" }, "Tell the planner how you want to go, and it builds your plan around it."),
      h("div", { class: "pace-grid" },
        select("pace-classes", "Classes Each Semester", PACES, draft.classes, (v) => set({ classes: Number(v) }, "pace-classes")),
        select("pace-summer", "Summer Classes", SUMMERS, draft.summer, (v) => set({ summer: Number(v) }, "pace-summer")),
        select("pace-by", "Graduate By", [["", "No Set Date"], ...ahead.slice(1).map((t) => [t, D.termName(t)])], draft.by, (v) => set({ by: v || undefined }, "pace-by"))),
      draft.classes ? h("p", { class: "soft" }, "Fewer than 12 hours a semester is part time at OSU. That can change financial aid, scholarships, housing and student visas, so check with an advisor first.") : null,
      draft.summer ? h("p", { class: "soft" }, "OSU offers fewer classes in summer, so check that the ones planned there are offered.") : null,
      h("div", { class: "changes", role: "group", "aria-labelledby": "off-name" }, h("b", { id: "off-name" }, "Semesters With No Classes"),
        h("div", { class: "pace-off" }, offOptions.map((t) => h("label", { class: "check" },
          h("input", { type: "checkbox", id: `off-${t}`, checked: offNow.includes(t), onchange: (e) => set({ off: e.target.checked ? [...offNow, t] : offNow.filter((x) => x !== t) }, `off-${t}`) }),
          PLAN.away[t] && PLAN.away[t] !== "Time Off" ? `${D.termName(t)} (${PLAN.away[t]})` : D.termName(t))))),
      posted.length ? h("div", { class: "changes", role: "group", "aria-labelledby": "times-name" }, h("b", { id: "times-name" }, `Class Times for ${coming ? termName(coming) : "Your Next Semester"}`),
        select("pace-early", "Start No Earlier Than", STARTS, draft.early, (v) => set({ early: Number(v) || undefined }, "pace-early")),
        h("p", { class: "soft" }, "Days you'd like to keep free:"),
        h("div", { class: "pace-off" }, WEEKDAYS.map(([d, name]) => h("label", { class: "check" },
          h("input", { type: "checkbox", id: `free-${d}`, checked: (draft.days ?? "").includes(d), onchange: (e) => set({ days: WEEKDAYS.map((x) => x[0]).filter((x) => (x === d ? e.target.checked : (draft.days ?? "").includes(x))).join("") || undefined }, `free-${d}`) }), name))),
        h("p", { class: "soft" }, "The planner picks sections that fit these when it can. Required classes still come first.")) : null,
      h("div", { class: "changes", role: "status" },
        h("b", null, next.end ? `You'd Finish in ${D.termName(next.end)}` : "Nothing Left to Plan"),
        next.end ? h("p", null, `That's ${plural(next.count, "semester")} with classes${nowEnd && next.end !== nowEnd ? `, ${next.end > nowEnd ? "later" : "sooner"} than your current plan, which ends in ${D.termName(nowEnd)}` : ""}.`) : null,
        late ? h("p", { class: "bad" }, goal
          ? `That's after ${D.termName(draft.by)}. To finish by then, try ${paceName(goal).toLowerCase()}, which ends in ${D.termName(tryPace(goal).end)}.`
          : `Even full time with summer classes, the planner can't fit everything by ${D.termName(draft.by)}. Ask your advisor about heavier semesters or other options.`) : null,
        draft.by && next.end && !late ? h("p", null, `That's in time for your goal of ${D.termName(draft.by)}.`) : null),
      h("div", { class: "pace-table" },
        h("table", null,
          h("caption", null, "How Long at Each Pace"),
          h("thead", null, h("tr", null, h("th", { scope: "col" }, "Each Semester"), h("th", { scope: "col" }, "No Summers"), h("th", { scope: "col" }, "Up to 2 in Summer"))),
          h("tbody", null, PACES.map(([n, name]) => h("tr", null, h("th", { scope: "row" }, name), cell(n, 0), cell(n, 2)))))),
      changed ? [
        h("p", { class: "soft" }, "Updating rebuilds your plan, so classes you moved by hand go back to the planner's suggestion."),
        h("div", { class: "btns" },
          h("button", { class: "btn main", onclick: () => {
            const pace = cleanPace(draft);
            const plan = D.build(window.REQUIREMENTS, DATA, AUDIT, marked, { track: TRACK, pace });
            try {
              localStorage.setItem(KEYS.pace, JSON.stringify(pace));
              localStorage.setItem(KEYS.state, JSON.stringify({ slots: plan.plan, picks: plan.picks, away: Object.keys(plan.away).sort().join(), past: state.past }));
            } catch { unsaved = true; render(); return; }
            history.replaceState(null, "", "#plan");
            location.reload();
          } }, "Update My Plan"),
          h("button", { class: "btn", onclick: () => { paceDraft = null; render("pace-classes"); } }, "Cancel"))] : null);
  }


  // ---------- Semester plan ----------
  function viewPlan() {
    const total = live().reduce((n, s) => n + slotHours(s), 0);
    const count = new Set(live().map((s) => state.slots[s.id].term)).size;
    return [
      hero("Semester Plan", `${total} hours over ${plural(count, "semester")}${PACE.classes || PACE.summer ? `, ${paceName(PACE).toLowerCase()}` : ""}. Move a class and the planner checks its prereqs.`, [
        h("a", { class: "btn", href: "#pace", onclick: (e) => { e.preventDefault(); document.getElementById("pace")?.scrollIntoView({ block: "start" }); document.querySelector("#pace h2")?.focus({ preventScroll: true }); } }, "Change My Pace"),
        PLAN.byAudit ? null : h("a", { class: "btn", href: "#audit", onclick: () => { ui.toSpec = true; } }, `Specialization: ${PLAN.spec?.name ?? "Not Decided"}`),
        h("button", { class: "btn", onclick: () => {
          if (!confirm("Go back to the suggested plan and schedule? Your changes will be lost.")) return;
          state = freshState(); save(); render();
        } }, "Start Over")]),
      h("div", { class: "wrap page" },
        shiftedNote(),
        h("div", { class: "terms" }, REQ.planTerms.map((t) => {
          const here = live().filter((s) => state.slots[s.id].term === t.code);
          const hours = here.reduce((n, s) => n + slotHours(s), 0);
          // Classes already signed up for count toward the limit too.
          const most = D.isSummer(t.code) ? PACE.summer : PACE.classes;
          const added = here.filter((s) => slotHours(s) > 1).length;
          const count = added + COURSES.filter((c) => c.status !== "done" && D.termCode(c.term) === t.code && c.hours > 1).length;
          if (AWAY[t.code] && !here.length) {
            return h("section", { class: "card term away" },
              h("div", { class: "term-top" }, h("h3", null, AWAY[t.code])),
              h("div", { class: "term-body" }, h("div", { class: "rest" }, star(), h("b", null, t.name), h("p", null, "No classes this semester."))));
          }
          return h("section", { class: `card term${here.length ? "" : " off"}` },
            h("div", { class: "term-top" }, h("h3", null, t.name), h("span", null, h("b", null, hours), hours === 1 ? " Hour" : " Hours")),
            h("div", { class: "term-body" },
              hours > 18 ? h("p", { class: "alert" }, "That's a heavy semester. Consider moving a class.") : null,
              most && added && count > most ? h("p", { class: "alert" }, `That's ${plural(count, "class", "es")}, more than the ${most} you picked.`) : null,
              here.length ? here.map((s) => slotCard(s, t.code)) : h("p", { class: "empty" }, /Summer/.test(t.name) ? "Nothing planned. Move a class here to lighten another semester." : "Nothing planned.")));
        })),
        h("p", { class: "fine" }, "OSU hasn't posted every future semester, so later classes may change."),
        paceCard()),
    ];
  }

  function slotCard(s, term) {
    const v = state.slots[s.id];
    const key = v.course && (courseAt(v.course, term) ? v.course : keysFor(v.course, term)[0]);
    const info = key ? courseAt(key, term) : null;
    const ready = v.course ? readiness(v.course, term, info) : null;
    const missing = v.course && DATA.terms[term] && !info;
    return h("div", { class: `slot ${tone(s.req.group)}${v.course ? "" : " todo"}` },
      h("span", { class: "badge" }, h("b", null, slotHours(s)), h("small", null, slotHours(s) === 1 ? "hr" : "hrs")),
      h("div", { class: "slot-text" },
        h("b", null, v.course ? classLink(v.course, term) : cap(s.req.name)),
        h("small", null, v.course ? `${cap(s.req.name)}${isIdea(s) ? ", Suggested" : ""}` : "Not Picked Yet"),
        ready && ready.state !== "ok" ? h("small", { class: "bad" }, ready.text) : null,
        missing ? h("small", { class: "bad" }, notHere(v.course, term)) : null,
        h("div", { class: "slot-act" },
          h("select", { id: `t-${s.id}`, "aria-label": `Semester for ${v.course ?? s.req.name}`, onchange: (e) => { v.term = e.target.value; save(); render(`t-${s.id}`); } },
            REQ.planTerms.filter((t) => !AWAY[t.code] || t.code === term).map((t) => h("option", { value: t.code, selected: t.code === term }, t.name))),
          h("button", { class: "linkbtn", "aria-label": `${v.course ? "Change class" : "Pick a Class"} for ${cap(s.req.name)}`, onclick: () => { ui.req = s.req.id; ui.slot = s.id; if (termCodes.includes(term)) ui.term = term; ui.filter = "left"; ui.online = false; ui.search = ""; ui.toDetail = true; location.hash = "left"; } }, v.course ? "Change" : "Pick a Class"))));
  }

  // ---------- My classes ----------
  let showGrades = false;
  try { showGrades = Boolean(GRADES) && localStorage.getItem(KEYS.grades) === "yes"; } catch { /* Grades stay hidden. */ }

  // ---------- GPA ----------
  // Ohio State's scale. Transfer (K), satisfactory (S), exam (EM) and replaced (#) grades aren't on it, so they're left out.
  const POINTS = { "A": 4, "A-": 3.7, "B+": 3.3, "B": 3, "B-": 2.7, "C+": 2.3, "C": 2, "C-": 1.7, "D+": 1.3, "D": 1, "E": 0 };
  let gpa = { expect: {}, goal: "" };
  const loadGpa = () => { const g = read(KEYS.gpa); gpa = { expect: { ...g?.expect }, goal: texts([g?.goal])[0] ?? "" }; };
  loadGpa();
  const saveGpa = () => { try { localStorage.setItem(KEYS.gpa, JSON.stringify(gpa)); } catch { /* It still works until the page closes. */ } };
  const tally = (rows) => rows.filter((r) => r.grade in POINTS).reduce((t, r) => ({ hours: t.hours + r.hours, sum: t.sum + r.hours * POINTS[r.grade] }), { hours: 0, sum: 0 });
  // Ohio State cuts GPAs to three decimals without rounding up.
  const showGpa = (t) => (t.hours ? (Math.floor((t.sum / t.hours) * 1000 + 1e-6) / 1000).toFixed(3) : "None");

  function goalText(past, ahead) {
    const goal = Number(gpa.goal);
    if (!gpa.goal.trim()) return "Type a goal to see the grades you'd need.";
    if (!(goal > 0 && goal <= 4)) return "Type a goal between 0 and 4.";
    const open = ahead.filter((r) => !(r.grade in POINTS)).reduce((n, r) => n + r.hours, 0);
    const known = tally([...past, ...ahead]);
    if (!open) return Number(showGpa(known)) >= goal ? "You'd reach your goal with these grades." : "These grades don't reach your goal. Set a class to Not Sure to see what it would take.";
    const need = (goal * (known.hours + open) - known.sum) / open;
    if (need > 4) return `You can't reach ${goal.toFixed(2)} with only these classes. Straight A's would bring you to ${showGpa({ hours: known.hours + open, sum: known.sum + open * 4 })}.`;
    if (need <= 0) return "You'd reach your goal no matter what you get in these classes.";
    const letter = Object.keys(POINTS).reverse().find((g) => POINTS[g] >= need - 1e-9);
    return `You need about a ${(Math.ceil(need * 100 - 1e-6) / 100).toFixed(2)} average in the classes marked Not Sure. All ${letter}'s would do it.`;
  }

  function calculator() {
    if (!showGrades) {
      return h("section", { class: "card gpa shut" }, h("div", null, h("h2", null, "GPA Calculator"), h("p", null, "It uses your grades, so show them first.")),
        h("button", { class: "btn main", onclick: () => document.getElementById("grades").click() }, "Show Grades and Open"));
    }
    const past = [...COURSES.filter((c) => c.status === "done"), ...(GRADES.repeated ?? [])];
    const groups = [
      { name: "Taking Now", rows: COURSES.filter((c) => c.status !== "done") },
      { name: `Planned for ${termName(ui.term)}`, rows: [...new Set(picked(ui.term).filter((p) => p.s).map((p) => p.key))].filter((k) => !COURSES.some((c) => c.status !== "done" && sameClass(c.code, k))).map((k) => ({ code: k, title: courseAt(k, ui.term).title, hours: courseAt(k, ui.term).max ?? 0 })) },
    ].map((g) => ({ ...g, rows: g.rows.map((r) => ({ ...r, grade: gpa.expect[r.code] })) }));
    const ahead = groups.flatMap((g) => g.rows);
    const now = tally(past);
    const then = tally([...past, ...ahead]);
    const result = h("p", { class: "goal-text", role: "status" }, goalText(past, ahead));
    return h("section", { class: "card gpa" },
      h("div", { class: "gpa-top" },
        h("div", null, h("h2", null, "GPA Calculator"), h("p", null, "Pick the grades you expect.")),
        h("div", { class: "big" }, h("b", null, showGpa(now)), "Now"),
        h("div", { class: "big" }, h("b", null, showGpa(then)), "With These Grades")),
      GRADES.cgpa && GRADES.cgpa !== showGpa(now) ? h("p", { class: "note gpa-note" }, `Your audit says ${GRADES.cgpa}. Trust that number, since some of your grades may count differently.`) : null,
      h("div", { class: "gpa-body" },
        groups.filter((g) => g.rows.length).map((g) => h("div", null,
          h("h3", null, g.name),
          g.rows.map((r) => {
            const id = `g-${r.code.replace(/\W/g, "-")}`;
            return h("div", { class: "gpa-row" },
              h("label", { for: id }, h("b", null, r.code), h("small", null, [hrs(r.hours), r.title].filter(Boolean).join(", "))),
              h("select", { id, onchange: (e) => { gpa.expect[r.code] = e.target.value; saveGpa(); render(id); } },
                [["", "Not Sure"], ...Object.keys(POINTS).map((x) => [x, x])].map(([v, t]) => h("option", { value: v, selected: v === (r.grade ?? "") }, t))));
          }),
          tally(g.rows).hours ? h("p", { class: "gpa-sum" }, "Semester GPA ", h("b", null, showGpa(tally(g.rows)))) : null)),
        h("div", { class: "goal" },
          h("h3", null, "My Goal"),
          h("label", { for: "goal" }, "Goal GPA"),
          h("input", { id: "goal", type: "text", inputmode: "decimal", maxlength: "5", placeholder: "3.50", value: gpa.goal, oninput: (e) => { gpa.goal = e.target.value; saveGpa(); result.textContent = goalText(past, ahead); } }),
          result,
          Object.values(gpa.expect).some(Boolean) ? h("button", { class: "btn", onclick: () => { gpa.expect = {}; saveGpa(); render(); } }, "Clear Grades") : null)));
  }

  function viewClasses() {
    const order = (term) => { if (!D.termCode(term)) return 0; const [season, year] = term.split(" "); return Number(year) * 10 + ["Spring", "Summer", "Autumn"].indexOf(season); };
    const repeated = showGrades ? (GRADES.repeated ?? []).map((c) => ({ ...c, again: true })) : [];
    const list = [...COURSES, ...repeated];
    const terms = [...new Set(list.map((c) => c.term))].sort((a, b) => order(b) - order(a));
    const done = COURSES.filter((c) => c.status === "done");
    const now = COURSES.length - done.length;
    return [
      hero("My Classes", `${plural(done.length, "class", "es")} finished and ${now} in progress.`, [GRADES
        ? h("button", { class: "btn", id: "grades", "aria-pressed": String(showGrades), onclick: () => {
            showGrades = !showGrades;
            try { localStorage.setItem(KEYS.grades, showGrades ? "yes" : "no"); } catch { /* The button still works until the page closes. */ }
            say(showGrades ? "Grades are showing" : "Grades are hidden");
            render("grades");
          } }, showGrades ? "Hide Grades" : "Show Grades")
        : null, h("a", { class: "btn", href: "#audit" }, "Update My Audit")]),
      h("div", { class: "wrap page" },
        list.length ? null : h("p", { class: "empty" }, "No classes yet. Add your audit once you've started."),
        AUDIT.unlisted ? h("p", { class: "tip" }, h("b", null, "Something Is Missing: "), `Your audit counts ${plural(AUDIT.unlisted.courses, "more finished class", "es")} (${hrs(AUDIT.unlisted.hours)}) than it names. Ask your advisor which ${AUDIT.unlisted.courses > 1 ? "classes those are" : "class that is"}.`) : null,
        showGrades ? h("p", { class: "tip" }, "A K in front of a grade means transfer credit, S means satisfactory, and EM means credit from an exam. Those don't count in your GPA, and neither do classes marked Taken Again Later.") : null,
        GRADES ? calculator() : null,
        h("div", { class: "terms" }, terms.map((t) => {
          const here = list.filter((c) => c.term === t);
          const hours = here.filter((c) => !c.again).reduce((n, c) => n + c.hours, 0);
          return h("section", { class: "card term" },
            h("div", { class: "term-top" }, h("h3", null, t), h("span", null, h("b", null, hours), hours === 1 ? " Hour" : " Hours")),
            h("div", { class: "term-body" }, here.map(pastClass),
              showGrades && tally(here).hours ? h("p", { class: "gpa-sum" }, "Semester GPA ", h("b", null, showGpa(tally(here)))) : null));
        }))),
    ];
  }

  function pastClass(c) {
    const req = REQ.done.find((r) => r.id === c.fills) ?? REQ.left.find((r) => r.id === c.fills);
    const extra = c.again || !req || c.fills === "extra";
    const line = c.again ? c.retaken === false ? "No Credit" : "Taken Again Later" : extra ? "Extra Hours" : `Counts for ${cap(req.name)}`;
    return h("div", { class: `slot ${extra ? "tone-gray" : tone(req.group)}` },
      h("span", { class: "badge" }, h("b", null, c.hours), h("small", null, c.hours === 1 ? "hr" : "hrs")),
      h("div", { class: "slot-text" }, h("b", null, c.code), h("small", null, c.title), h("small", { class: "for" }, line)),
      c.status === "in-progress" ? h("span", { class: "chip warn" }, "Taking Now") : showGrades ? h("span", { class: "grade", role: "img", "aria-label": `Grade ${c.grade}` }, c.grade ?? "None") : null);
  }

  // ---------- Audit upload ----------
  let found = null;
  let problem = "";
  let busy = false;
  // Grades are only kept if the student asks. Agreeing to read the audit lasts until the page closes.
  const keepBox = { grades: false, plan: true };
  let agreed = false;
  function removeData() {
    if (!confirm("Remove the audit, plan and settings saved in this browser? This can't be undone.")) return;
    Object.values(KEYS).forEach((k) => localStorage.removeItem(k));
    if (!VISITOR) localStorage.removeItem("degree-planner-color");
    history.replaceState(null, "", "#left");
    location.reload();
  }

  // ---------- Specialization ----------
  let wish = TRACK;
  let wishNew = "";
  const specName = (audit) => D.specOf(window.REQUIREMENTS, audit, "")?.name;
  // A newer audit keeps the choice made here, unless the official specialization has changed since.
  function firstWish(audit) {
    if (audit.needs) return "";
    const official = D.specOf(window.REQUIREMENTS, audit, "");
    return official?.id === TRACK || (official && official.name !== specName(AUDIT)) ? "" : TRACK;
  }
  function specSelect(id, audit, value, change) {
    const own = D.specOf(window.REQUIREMENTS, audit, "");
    const others = REQ.specializations.filter((s) => s.id !== own?.id);
    return h("select", { id, onchange: (e) => change(e.target.value) },
      [["", own ? `Keep ${own.name}` : "Not Decided Yet"],
        ...others.map((s) => [s.id, s.id === "individual" ? "Individualized (No Set List)" : `${own ? "Change to " : ""}${s.name}`]),
        ...(own ? [["none", "Not Decided Yet"]] : [])]
        .map(([v, text]) => h("option", { value: v, selected: v === value }, text)));
  }
  function specNotes(audit, value, plan) {
    const spec = plan.spec;
    const own = specName(audit);
    return [
      h("p", null, !spec ? "The planner leaves these classes open for now. OSU does need you to pick one before you graduate."
        : spec.id === "individual" ? "OSU asks every CSE major to have a specialization. Individualized is the one without a set list, so you and a CSE advisor choose your electives together."
        : D.specText(spec)),
      plan.spill.length ? h("p", { class: "alert" }, `You don't have enough CSE elective hours left for ${listText(plan.spill)}, so this could add classes. Ask your advisor first.`) : null,
      value && own ? h("p", { class: "soft" }, `Your audit will still say ${own} until a CSE advisor changes it.`) : null,
    ];
  }
  // Builds the plan for a new choice while keeping as much of the current one as possible.
  function replan(audit, marks, track, before, slots, picks) {
    const was = D.specCodes(D.specOf(window.REQUIREMENTS, audit, before));
    const next = D.specCodes(D.specOf(window.REQUIREMENTS, audit, track));
    return D.build(window.REQUIREMENTS, DATA, audit, marks, { track, pace: PACE, keep: { slots, picks, drop: new Set([...was].filter((c) => !next.has(c))) } });
  }
  function specCard() {
    const plan = wish === TRACK ? PLAN : replan(AUDIT, marked, wish, TRACK, state.slots, state.picks);
    const rows = wish === TRACK ? [] : plan.left.flatMap((r) => r.slots.map((s) => ({ r, from: state.slots[s.id], to: plan.plan[s.id] }))).filter((x) => x.from && x.to);
    const swaps = [...new Set(rows.map((x) => x.r))].map((r) => {
      const codes = (side) => rows.filter((x) => x.r === r && x[side].course).map((x) => x[side].course);
      return { r, add: codes("to").filter((c) => !codes("from").includes(c)), drop: codes("from").filter((c) => !codes("to").includes(c)) };
    }).filter((x) => x.add.length || x.drop.length);
    const end = (side) => rows.map((x) => x[side].term).sort().pop();
    const shifted = rows.filter((x) => x.from.term !== x.to.term).length;
    return h("section", { class: "card keep", id: "spec" },
      h("h2", { tabindex: "-1" }, "Your Specialization"),
      h("label", { for: "spec-pick" }, "What do you want to do?"),
      specSelect("spec-pick", AUDIT, wish, (v) => { wish = v; render("spec-pick"); }),
      specNotes(AUDIT, wish, plan),
      wish === TRACK ? null : [
        h("div", { class: "changes" }, h("b", null, swaps.length || shifted ? "What Changes in Your Plan" : "Your Classes Stay the Same"),
          swaps.length ? h("ul", null, swaps.map((x) => h("li", null, `${cap(x.r.name)}: `, h("b", null, x.add.length ? listText(x.add) : "Open, your choice"), x.drop.length ? ` instead of ${listText(x.drop)}` : ""))) : null,
          shifted ? h("p", null, `${plural(shifted, "later class", "es")} ${shifted === 1 ? "moves" : "move"} to a different semester so the prereqs still work.`) : null,
          end("to") > end("from") ? h("p", { class: "bad" }, `You'd finish in ${D.termName(end("to"))} instead of ${D.termName(end("from"))}.`) : null),
        h("div", { class: "btns" },
          h("button", { class: "btn main", onclick: () => {
            try {
              localStorage.setItem(KEYS.state, JSON.stringify({ slots: plan.plan, picks: plan.picks, away: awayKey, past: state.past }));
              if (wish) localStorage.setItem(KEYS.track, JSON.stringify(wish)); else localStorage.removeItem(KEYS.track);
            } catch { unsaved = true; render(); return; }
            history.replaceState(null, "", "#plan");
            location.reload();
          } }, "Update My Plan"),
          h("button", { class: "btn", onclick: () => { wish = TRACK; render("spec-pick"); } }, "Cancel"))]);
  }

  async function openFile(file) {
    if (!file || busy) return;
    busy = true; problem = ""; found = null; wishNew = ""; render();
    try { found = await window.AUDIT_READER.read(file); if (found.audit.needs) await D.loadSubjects(); wishNew = found.backup ? found.backup.track ?? "" : firstWish(found.audit); say("Your audit was read. Check it below."); }
    catch (e) { problem = e instanceof window.AUDIT_READER.AuditError ? e.message : "That file couldn't be opened. Try another one."; }
    busy = false;
    // Showing the result also works out a plan. If that fails, say so instead of staying on "Reading Your Audit".
    try { render(); } catch (e) { console.error(e); found = null; problem = "That file couldn't be opened. Try another one."; say(problem); render(); }
    if (found) { const el = document.getElementById("found"); el?.scrollIntoView({ block: "center" }); el?.focus({ preventScroll: true }); }
  }

  // A kept plan only makes sense when the new audit is for the same major.
  const sameMajor = (audit) => Boolean(audit.needs) === PLAN.byAudit && !STALE && (!audit.needs || audit.program === AUDIT.program);
  const planned = () => Boolean(read(KEYS.state) || marked.length) && !AUDIT.sample;
  function store(result, keepPlan) {
    const strip = (list) => list.map(({ grade, ...c }) => c);
    const audit = { ...result.audit };
    // A backup was already saved with grades or without them, so the checkbox isn't shown for it.
    const keepGrades = result.backup ? Boolean(result.grades) : keepBox.grades;
    if (!result.backup && !NEW && !audit.sample && !AUDIT.sample && AUDIT.away) audit.away = AUDIT.away;
    if (!keepGrades && !audit.sample) audit.courses = strip(audit.courses);
    let old = [];
    try {
      old = Object.values(KEYS).map((k) => [k, localStorage.getItem(k)]);
      if (!keepPlan) for (const k of [KEYS.state, KEYS.marked, KEYS.gpa]) localStorage.removeItem(k);
      localStorage.setItem(KEYS.audit, JSON.stringify({ audit, grades: keepGrades ? result.grades ?? { repeated: [] } : null }));
      if (wishNew) localStorage.setItem(KEYS.track, JSON.stringify(wishNew)); else localStorage.removeItem(KEYS.track);
      if (keepPlan && (wishNew !== TRACK || specName(audit) !== specName(AUDIT))) {
        const next = replan(audit, marked, wishNew, TRACK, state.slots, state.picks);
        // When a class is back too, replan() reorders nearly everything. The old semesters go back, and only what breaks moves.
        if (Object.keys(next.plan).some((id) => !state.slots[id])) for (const id in next.plan) if (state.slots[id]) next.plan[id].term = state.slots[id].term;
        localStorage.setItem(KEYS.state, JSON.stringify({ slots: next.plan, picks: next.picks, away: Object.keys(next.away).sort().join() }));
      }
      // The newest audit is in, so the plan no longer has to ask for it.
      const same = result.backup ? null : read(KEYS.state);
      if (same?.past) {
        const { past, before, moved, ...rest } = same;
        const untouched = before && moved === JSON.stringify(rest.slots);
        localStorage.setItem(KEYS.state, JSON.stringify(untouched ? { ...rest, slots: before } : rest));
      }
      // How the plan stood before, so the reloaded page moves only what no longer works.
      const held = keepPlan && read(KEYS.state);
      if (held) localStorage.setItem(KEYS.state, JSON.stringify({ ...held, shifted: undefined, check: { ...D.standing(PLAN, state.slots, size), end: endTerm() } }));
      for (const k of ["state", "marked", "gpa"]) if (result.backup?.[k]) localStorage.setItem(KEYS[k], JSON.stringify(result.backup[k]));
      if (result.backup) localStorage.setItem(KEYS.pace, JSON.stringify(cleanPace(result.backup.pace)));
    } catch {
      // The new audit didn't fit, so put the old plan back.
      try {
        for (const [k] of old) localStorage.removeItem(k);
        for (const [k, v] of old) if (v !== null) localStorage.setItem(k, v);
      } catch { /* Nothing was saved before either. */ }
      problem = "Your browser won't let this page save. Check that you aren't in a private window, and that this device isn't out of storage."; found = null; render(); return;
    }
    history.replaceState(null, "", "#left");
    location.reload();
  }

  function saveBackup() {
    const { suggested, tip, ...audit } = AUDIT;
    const copy = { kind: "degree-planner-backup", saved: new Date().toISOString(), audit: { ...audit, courses: COURSES.map(({ hint, ...c }) => ({ ...c, fills: hint })) }, grades: GRADES ? { repeated: GRADES.repeated ?? [], cgpa: GRADES.cgpa } : null, state, marked, gpa, track: TRACK, pace: PACE };
    const link = h("a", { href: URL.createObjectURL(new Blob([JSON.stringify(copy)], { type: "application/json" })), download: "my-degree-plan.json" });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
    say("Backup saved");
  }

  function picker() {
    return h("div", null,
      h("label", { class: "check consent" },
        h("input", { type: "checkbox", id: "agree", checked: agreed, "aria-describedby": "agree-more", onchange: (e) => { agreed = e.target.checked; problem = null; render("agree"); } }),
        h("span", null, "I agree to let this page read my audit inside this browser and save my classes and plan here until I remove them.")),
      h("p", { class: "soft", id: "agree-more", style: "margin: -8px 0 16px; max-width: 62ch" }, "Nothing is uploaded. ", h("a", { href: "#privacy" }, "Read what's saved and how to remove it"), "."),
      h("label", { class: `drop${busy ? " busy" : ""}${agreed ? "" : " off"}`,
        ondragover: (e) => { e.preventDefault(); e.currentTarget.classList.add("over"); },
        ondragleave: (e) => e.currentTarget.classList.remove("over"),
        ondrop: (e) => { e.preventDefault(); e.currentTarget.classList.remove("over"); if (agreed) openFile(e.dataTransfer.files[0]); else { problem = "Check the box above first, then add your audit."; render("agree"); } } },
        h("input", { type: "file", id: "file", class: "sr", disabled: !agreed, "aria-describedby": "drop-note", accept: ".pdf,.json,application/pdf,application/json", onchange: (e) => openFile(e.target.files[0]) }),
        h("b", null, busy ? "Reading Your Audit…" : "Drop Your Audit PDF Here"),
        h("span", { class: "btn main" }, "Choose a File"),
        h("small", { id: "drop-note" }, agreed ? "A backup file from this planner works too." : "Check the box above to add your audit.")),
      problem ? h("p", { class: "alert", role: "alert" }, problem) : null);
  }

  function review() {
    const { audit, facts, backup } = found;
    const plan = D.build(window.REQUIREMENTS, DATA, audit, backup?.marked ?? [], { track: wishNew, pace: backup ? cleanPace(backup.pace) : PACE });
    const part = (status) => { const list = audit.courses.filter((c) => (c.status === "done") === (status === "done")); return { courses: list.length, hours: list.reduce((n, c) => n + c.hours, 0) }; };
    const done = part("done");
    const now = part("now");
    const left = plan.left.reduce((n, r) => n + r.hours, 0);
    const keepable = planned() && sameMajor(audit);
    const gap = audit.unlisted;
    const off = facts ? [["finished", done, facts.taken], ["in-progress", now, facts.now]].filter(([name, mine, theirs]) => theirs && !(gap && name === "finished") && (mine.courses !== theirs.courses || Math.abs(mine.hours - theirs.hours) > 0.5)) : [];
    const box = (id, text) => h("label", { class: "check" }, h("input", { type: "checkbox", checked: keepBox[id], onchange: (e) => { keepBox[id] = e.target.checked; } }), text);
    return h("section", { class: "card found", id: "found", tabindex: "-1", "aria-label": "What was found" },
      h("h2", null, backup ? "Open This Backup?" : "Does This Look Right?"),
      h("div", { class: "facts" },
        h("div", null, h("b", null, done.courses), h("span", null, "Classes Finished"), h("small", null, hrs(done.hours))),
        h("div", null, h("b", null, now.courses), h("span", null, "In Progress"), h("small", null, hrs(now.hours))),
        h("div", null, h("b", null, left), h("span", null, "Hours Left"), h("small", null, "By This Planner's Count"))),
      off.map(([name, mine, theirs]) => h("p", { class: "alert" }, `Your audit lists ${theirs.courses} ${name} classes (${hrs(theirs.hours)}), but this found ${mine.courses} (${hrs(mine.hours)}). You can still use it, but check My Classes afterward.`)),
      gap ? h("p", { class: "alert" }, `Your audit counts ${facts?.taken?.courses ?? done.courses + gap.courses} finished classes, but it only names ${done.courses}. ${gap.courses > 1 ? "The others are" : "The other one is"} worth ${hrs(gap.hours)}, so ask your advisor what ${gap.courses > 1 ? "they are" : "it is"}.`) : null,
      audit.courses.some(isTransfer) ? h("p", { class: "tip" }, h("b", null, "You Have Transfer Credit. "), `${plural(audit.courses.filter(isTransfer).length, "class", "es")} came from another college. If one is missing, it may not be on your audit yet, so check with your advisor.`)
        : audit.sample ? null : h("p", { class: "soft" }, "Took classes at another college? If they aren't counted above, they may not be on your audit yet."),
      majorTip(audit, false),
      facts?.taken && !off.length && !gap ? h("p", { class: "good-note" }, "These class counts match your audit.") : null,
      facts?.open && facts.open.want !== facts.open.got ? h("p", { class: "alert" }, `Your audit counts ${plural(facts.open.want, "class", "es")} still needed for your major and General Education, but this found ${facts.open.got}. Check What I Need against your audit.`) : null,
      backup ? h("p", null, "This replaces the plan saved in this browser.") : [
        audit.needs ? null : h("div", { class: "wish" }, h("label", { for: "wish" }, specName(audit) ? `Your Audit Says ${specName(audit)}. Still Want It?` : "Which Specialization Do You Want?"),
          specSelect("wish", audit, wishNew, (v) => { wishNew = v; render("wish"); }), specNotes(audit, wishNew, plan)),
        box("grades", "Also keep my grades, for the GPA calculator"),
        keepable ? box("plan", "Keep the plan I already made") : null],
      h("div", { class: "btns" },
        h("button", { class: "btn main", onclick: () => store(found, !backup && keepable && keepBox.plan) }, backup ? "Open Backup" : "Use This Audit"),
        h("button", { class: "btn", onclick: () => { found = null; render(); } }, "Pick Another File")));
  }

  function viewAudit() {
    const step = (n, title, text) => h("li", null, h("i", null, n), h("div", null, h("b", null, title), h("p", null, text)));
    return [
      hero(NEW ? "Plan Your Ohio State Degree" : "Your Audit", NEW ? "See what you still need, which classes have seats, and when you could graduate." : "Add a new audit when your classes change, or save a copy of your plan."),
      h("div", { class: "wrap page audit" },
        h("div", null, found ? review() : picker(), NEW || found || PLAN.byAudit ? null : specCard(),
          h("p", { class: "private" }, h("b", null, "Your Audit Stays With You. "), "It's read inside this browser and never uploaded. Your name and student ID aren't saved. ", h("a", { href: "#privacy" }, "Privacy and Storage")),
          NEW ? h("div", { class: "btns" },
            h("button", { class: "btn", onclick: () => store({ audit: D.SAMPLE, grades: { repeated: [] } }, false) }, "Try a Made-Up Student"),
            h("button", { class: "btn", onclick: () => store({ audit: { program: D.SAMPLE.program, courses: [] }, grades: { repeated: [] } }, false) }, "Start a CSE Plan Without an Audit"),
            h("p", { class: "soft" }, "The made-up student is a computer science major. For any other major here, add your own audit.")) : null),
        h("div", { class: "side" },
          h("h2", null, "How It Works"),
          h("ol", { class: "steps" },
            step(1, "Save Your Audit", "Open your degree audit on OSU's website and save the report as a PDF."),
            step(2, "Add It Here", "The planner reads your classes and works out what's left. CSE majors can also keep, change or drop their specialization."),
            step(3, "Come Back Anytime", "Your plan is saved in this browser, so you won't need the PDF again until your classes change.")),
          h("p", { class: "note" }, h("b", null, `Built Mainly for ${listText((window.REQUIREMENTS.majors ?? []).map((m) => cap(m.short ?? m.name)))}. `),
            "It's made for Ohio State students in Columbus in those majors, so other majors may not work here yet. The planner is open source, so anyone can add the rules for their own major. ",
            h("a", { href: "https://github.com/HareIsDare/course-planner-friends#add-your-major", target: "_blank", rel: "noopener noreferrer" }, "How to Add a Major", h("span", { class: "sr" }, ", opens a new tab"), "\u00a0↗")),
          NEW ? null : h("section", { class: "card keep" },
            h("h2", null, "Your Saved Plan"),
            h("p", null, SAVED ? "It's saved in this browser only. To use it on another device, save a backup and open it there." : "This copy uses the audit in your planner folder. Adding a new one here takes its place."),
            h("div", { class: "btns" },
              h("button", { class: "btn", onclick: saveBackup }, "Save a Backup"),
              SAVED ? h("button", { class: "btn", onclick: removeData }, "Remove My Data") : null),
            OWN ? h("p", null, h("a", { href: "?visitor", target: "_blank", rel: "noopener" }, "See What a New Visitor Sees ↗")) : null,
            VISITOR ? h("p", null, h("a", { href: location.pathname }, "Leave Visitor Mode")) : null))),
    ];
  }

  function viewPrivacy() {
    const part = (title, ...kids) => h("section", { class: "card" }, h("h2", null, title), ...kids);
    const list = (...items) => h("ul", null, items.map((x) => h("li", null, x)));
    const out = (url, text) => h("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, text, h("span", { class: "sr" }, ", opens a new tab"), "\u00a0↗");
    return [
      hero("Privacy and Storage", "What this planner keeps, where it keeps it, and how to remove it."),
      h("div", { class: "wrap page" }, h("div", { class: "policy" },
        part("The Short Version", list(
          "Your audit is read inside your browser. It's never uploaded or sent anywhere.",
          "What you save stays in this browser on this device. This site uses no cookies.",
          "There are no accounts, ads, trackers or analytics, and the page loads nothing from other sites.",
          "You can remove everything at any time.")),
        part("What Gets Saved", list(
          "From your audit: your major, the classes you've finished or are taking (code, title, hours and term), and what your audit says is left. Your name and student ID are never saved.",
          "Your grades, only if you check \u201cAlso keep my grades.\u201d They're used only for the GPA calculator.",
          "Your plan: the semesters, times and classes you pick, classes you mark as done, and your specialization choice.",
          "From a schedule picture: only the classes you confirm. The picture is read inside your browser and is never uploaded or saved.",
          "Your settings: your color and whether past grades are shown."),
          h("p", null, "Nothing is saved until you add an audit, try the made-up student, or change a setting.")),
        part("Why There's No Cookie Banner",
          h("p", null, "This site doesn't use cookies. It saves only what you ask it to, in your own browser's storage, so your plan is still here next time. None of it is used to track you or shared with anyone. You agree to this with the checkbox before you add your audit.")),
        part("How to Remove It",
          list("Press Remove My Data on the Your Audit page.", "Or clear this site's data in your browser's settings."),
          SAVED ? h("div", { class: "btns" }, h("button", { class: "btn", onclick: removeData }, "Remove My Data")) : null),
        part("Backups",
          h("p", null, "Save a Backup puts a file on your device with your classes, plan and any grades you kept. Treat it like your audit, and don't post it anywhere.")),
        part("Other Sites", list(
          ["GitHub Pages hosts this site. Like most web hosts, GitHub keeps basic visit logs, such as your IP address, for security. ", out("https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement", "GitHub's Privacy Statement")],
          "Links to Ohio State, Rate My Professors and Finder open in a new tab and follow those sites' own rules. They only see the class or teacher you clicked, never your audit.",
          `Feedback opens ${window.FEEDBACK?.formReady ? "a Google Form or GitHub" : "GitHub"} in a new tab. That site gets only the details shown in the Feedback box, and you can leave those out. Never your audit or plan.`)),
        part("About This Project",
          h("p", null, "A student project, not run or approved by Ohio State. Class times and seats come from Ohio State's public class pages, and past grades come from public records prepared by Finder. The photos were taken by the planner's maker. Check your plan with your advisor before you enroll."),
          h("p", { class: "soft" }, "Last updated December 22, 2026.")),
        h("p", null, h("a", { href: NEW ? "#audit" : "#left" }, "Back to the Planner")))),
    ];
  }

  // ---------- Page ----------
  const credit = (url, name, note) => h("div", null, h("a", { href: url, target: "_blank", rel: "noopener" }, name), note ? h("small", null, note) : null);
  function footer() {
    const age = Math.floor((Date.now() - new Date(DATA.fetched)) / 86400000);
    const when = new Date(DATA.fetched).toLocaleString([], { month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
    document.getElementById("foot").replaceChildren(h("div", { class: "wrap" },
      h("div", null, h("h2", null, "Keep It Fresh"),
        h("p", null, `Classes and seats were saved ${when}. `, age >= 2 ? h("strong", null, `That's ${age} days old. `) : "", LOCAL ? "To refresh, double-click “Update classes” in the planner folder, then reload this page." : "Check OSU for the latest seats."),
        h("p", null, "This isn't an official audit. Check with your advisor before you enroll. It's a student project, not run or approved by Ohio State."),
        h("p", null, h("a", { href: "#privacy" }, "Privacy and Storage")),
        NEW ? null : h("p", null, h("a", { href: "#audit" }, "Update or Remove Your Audit"))),
      h("nav", { "aria-label": "Sources and credits" }, h("h2", null, "Sources and Credits"),
        h("h3", null, "Ohio State"), REQ.sources.filter((s) => !PLAN.byAudit || !/CSE/.test(s.label)).map((s) => credit(s.url, cap(s.label))), PLAN.pages.filter((p) => p.url).map((p) => credit(p.url, `${AUDIT.program} Class Lists`)),
        h("h3", null, "Past Grades"), credit("https://enesyilmazcode.github.io/Finder/", "Finder by Enes Yilmaz", "OSU public records, used with permission"),
        credit("https://github.com/EnesYilmazcode/Finder/blob/main/LICENSE", "Finder's License"),
        h("h3", null, "Teacher Ratings"), credit("https://www.ratemyprofessors.com/school/724", "Rate My Professors", "Links only, no ratings are copied. Finder helped match the pages."),
        h("h3", null, "Fonts"), h("div", null, h("small", null, "Nunito Sans and Zilla Slab, stored with this site under the SIL Open Font License")),
        h("h3", null, "Photos"), h("div", null, h("small", null, "Taken by this planner's maker. Please don't reuse them without asking.")),
        h("p", null, h("small", null, "This planner isn't run or approved by any of these sites.")))));
  }

  const VIEWS = { left: viewLeft, schedule: viewSchedule, plan: viewPlan, classes: viewClasses, audit: viewAudit, privacy: viewPrivacy };
  const tab = () => (location.hash === "#privacy" ? "privacy" : NEW ? "audit" : Object.hasOwn(VIEWS, location.hash.slice(1)) ? location.hash.slice(1) : "left");
  // Redrawing replaces every button, so keyboard focus goes back to the same spot, or to the page if that spot is gone.
  function focusSpot(same) {
    const el = document.activeElement;
    if (el === app || !app.contains(el)) return null;
    const path = [];
    for (let e = el; e !== app; e = e.parentElement) path.unshift([...e.parentElement.children].indexOf(e));
    return () => {
      const to = same ? path.reduce((e, i) => e?.children[i], app) : null;
      if (to?.tagName === el.tagName) to.focus({ preventScroll: true });
      if (!app.contains(document.activeElement)) app.focus({ preventScroll: true });
    };
  }
  // After a redraw, the second click of a double click would land on whatever moved under the mouse.
  let redrawn = false;
  app.addEventListener("click", (e) => {
    if (e.detail < 2) redrawn = false;
    else if (redrawn) { e.preventDefault(); e.stopPropagation(); }
  }, true);
  let shown = "";
  function render(focusId) {
    redrawn = true;
    const t = tab();
    if (t !== "left") ui.slot = null;
    const refocus = focusId ? null : focusSpot(t === shown);
    shown = t;
    document.body.dataset.screen = NEW && t === "audit" ? "start" : t; // The Feedback box names the screen.
    const keep = focusId ? document.getElementById(focusId) : null;
    const caret = keep?.type === "search" ? keep.selectionStart : null;
    document.querySelectorAll("[data-tab]").forEach((a) => (a.dataset.tab === t ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
    // On very narrow screens the tabs scroll sideways, so bring the open one into view.
    const open = document.querySelector(".tabs [aria-current]");
    if (open) { const bar = open.parentElement, a = open.getBoundingClientRect(), b = bar.getBoundingClientRect(); bar.scrollLeft += a.right > b.right ? a.right - b.right : Math.min(0, a.left - b.left); }
    app.replaceChildren(...VIEWS[t]().flat(3).filter(Boolean));
    const warn = (...text) => [...app.querySelectorAll(":scope > .hero, :scope > .road")].pop()?.after(h("div", { class: "wrap", style: "padding-top: 24px" }, h("p", { class: "alert", role: "alert" }, ...text)));
    if (D.missedSubjects()) warn("Some class lists didn't load, so classes and times may be missing. Check your connection, then reload this page.");
    if (unsaved) warn("Your browser isn't saving your changes. Its storage may be full or turned off. ", h("a", { href: "#audit" }, "Save a backup"), " before you close this page.");
    if (focusId) {
      const el = document.getElementById(focusId);
      el?.focus({ preventScroll: true });
      if (caret !== null) el?.setSelectionRange(caret, caret);
    }
    refocus?.();
  }
  // Another tab changed the plan. Show that here too, so this tab can't save an old copy over it.
  addEventListener("storage", (e) => {
    if (e.key === KEYS.state && e.newValue) {
      // The newest plan is taken at once, so this tab can't save an old one over it, even if the class lists never arrive.
      state = withNotes(loadState()); up.undo = null;
      if (needsLists() && !D.hasSubjects()) { fetching = true; D.loadSubjects().catch(console.error).then(() => { fetching = false; render(); }); }
      render();
    }
    else if (e.key === KEYS.gpa && e.newValue) { loadGpa(); render(); }
    else if (e.key === null || (e.key !== KEYS.grades && Object.values(KEYS).includes(e.key))) location.reload();
  });
  addEventListener("hashchange", () => {
    render();
    if (ui.toDetail && tab() === "left") { document.getElementById("detail").scrollIntoView({ block: "start" }); document.querySelector("#detail h2")?.focus({ preventScroll: true }); }
    else if (ui.toPace && tab() === "plan") { document.getElementById("pace")?.scrollIntoView({ block: "start" }); document.querySelector("#pace h2")?.focus({ preventScroll: true }); }
    else if (ui.toSpec && tab() === "audit") { document.getElementById("spec")?.scrollIntoView({ block: "start" }); document.querySelector("#spec h2")?.focus({ preventScroll: true }); }
    else scrollTo(0, 0);
    ui.toDetail = ui.toSpec = ui.toPace = false;
  });
  document.querySelector(".skip")?.addEventListener("click", (e) => { e.preventDefault(); app.focus(); app.scrollIntoView(); });
  document.body.classList.toggle("fresh", NEW);
  // A newer audit was just added.
  if (state.check) {
    const was = state.check;
    delete state.check;
    mendPlan(was);
    save();
  }
  render();
  footer();
})();
