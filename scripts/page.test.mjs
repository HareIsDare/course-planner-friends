// Runs the whole page with a small stand-in for the browser, made-up classes and made-up students. Nothing goes online.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const REPO = process.env.SITE ?? join(dirname(fileURLToPath(import.meta.url)), ".."); // SITE points the tests at another copy.
const code = await Promise.all(["data/requirements.js", "audit.js", "degree.js", "schedule.js", "app.js"].map((f) => readFile(join(REPO, f), "utf8")));
const REQ = JSON.parse(code[0].slice(code[0].indexOf("{")).trim().replace(/;$/, ""));

// Every class a CSE plan can name, each with one section at its own time.
function classes() {
  const codes = [...new Set([...REQ.requirements.flatMap((r) => r.options), "CSE 3461", "CSE 3241"])].sort();
  const hours = new Map(REQ.requirements.flatMap((r) => r.options.map((o) => [o, r.slots[0].hours])));
  return Object.fromEntries(codes.map((k, i) => [k, { title: k, min: hours.get(k) ?? 3, max: hours.get(k) ?? 3, prereq: "", themes: [], ge: [], sections: [{ id: String(10001 + i), type: "Lecture", mode: "In Person", seats: [0, 40, 0], auto: [], teachers: [], meetings: [{ days: "MTWRF"[i % 5], start: `${1 + (Math.floor(i / 5) % 9)}:00 pm`, end: `${1 + (Math.floor(i / 5) % 9)}:55 pm`, from: "2027-01-11", to: "2027-04-26" }] }] }]));
}
const idOf = (key) => classes()[key].sections[0].id;
const took = (code, hours, grade = "A") => ({ code, title: code, hours, term: "Spring 2026", status: "done", grade });
const taking = (code, hours) => ({ code, title: code, hours, term: "Autumn 2026", status: "in-progress" });
const audit = (courses) => ({ program: "BS Computer Science and Engineering", courses });

// Just enough of a browser for app.js: elements, events, saved data and the address.
class El {
  constructor(tag) { Object.assign(this, { tagName: tag.toUpperCase(), children: [], attrs: {}, listeners: {}, style: {}, dataset: {}, parentElement: null, value: "", checked: false, disabled: false }); this.classList = { add() {}, remove() {}, toggle() {} }; }
  append(...kids) { for (const k of kids) { const el = typeof k === "string" || typeof k === "number" ? { text: String(k), children: [] } : k; el.parentElement = this; this.children.push(el); } }
  replaceChildren(...kids) { this.children = []; this.append(...kids); }
  after() {}
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === "value") this.value = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(type, f) { (this.listeners[type] ??= []).push(f); }
  contains() { return false; }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  focus() {}
  scrollIntoView() {}
  showModal() {}
  get textContent() { return this.text ?? this.children.map((c) => (c instanceof El ? c.textContent : c.text)).join(""); }
  set textContent(v) { this.children = []; this.append(String(v)); }
}
const walk = (el) => [el, ...el.children.filter((c) => c instanceof El).flatMap(walk)];

function open(saved = {}, { hash = "", courses = classes(), read, majors } = {}) {
  const store = new Map(Object.entries(saved).map(([k, v]) => [`degree-planner-${k}`, typeof v === "string" ? v : JSON.stringify(v)]));
  const tab = { hash, errors: [] };
  const load = () => {
    const roots = Object.fromEntries(["app", "foot", "live"].map((id) => [id, new El("div")]));
    const location = { hash: tab.hash, search: "", hostname: "example.test", pathname: "/", reload: () => { tab.hash = location.hash; tab.again = true; } };
    const globals = {};
    const page = vm.createContext({
      console: { error() {} }, TextDecoder, Response, Blob, DecompressionStream, URL, URLSearchParams, setTimeout, location,
      history: { replaceState: (a, b, url) => { location.hash = url; } },
      localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
      document: {
        activeElement: null, body: new El("body"), createElement: (t) => new El(t), querySelector: () => null, querySelectorAll: () => [],
        getElementById: (id) => roots[id] ?? walk(roots.app).find((e) => e.attrs.id === id) ?? null,
      },
      addEventListener: (type, f) => { globals[type] = f; }, matchMedia: () => ({ matches: false }), scrollTo() {}, confirm: () => true,
    });
    page.window = page;
    page.CLASSES = { fetched: "2026-12-28T00:00:00Z", terms: { 1272: { name: "Spring 2027", courses: structuredClone(courses) } } };
    for (const c of code.slice(0, 4)) vm.runInContext(c, page);
    if (read) page.AUDIT_READER.read = async () => read();
    if (majors) page.REQUIREMENTS.majors = majors;
    page.DEGREE.hasSubjects = () => true;
    page.DEGREE.loadSubjects = async () => {}; // There are no extra class lists here.
    vm.runInContext(code[4], page);
    Object.assign(tab, { page, roots, location, globals });
  };
  const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((next) => setImmediate(next)); if (tab.again) { tab.again = false; load(); } };
  const all = () => walk(tab.roots.app);
  const event = (el, extra) => ({ preventDefault() {}, stopPropagation() {}, currentTarget: el, target: el, detail: 1, ...extra });
  Object.assign(tab, {
    all,
    byId: (id) => all().find((e) => e.attrs.id === id),
    find: (test) => all().filter(test),
    button: (label) => all().find((e) => e.tagName === "BUTTON" && (e.textContent === label || e.attrs["aria-label"] === label)),
    text: () => tab.roots.app.textContent,
    saved: (name) => JSON.parse(store.get(`degree-planner-${name}`) ?? "null"),
    go: (to) => { tab.location.hash = `#${to}`; tab.hash = `#${to}`; tab.globals.hashchange(); },
    async click(el) { for (const f of el.listeners.click ?? []) f(event(el)); await settle(); },
    async change(el, value) { if (typeof value === "boolean") el.checked = value; else el.value = value; for (const f of el.listeners.change ?? []) f(event(el)); await settle(); },
    async input(el, value) { el.value = value; for (const f of el.listeners.input ?? []) f(event(el)); },
    async submit(el) { for (const f of el.listeners.submit ?? []) f(event(el)); for (let i = 0; i < 40; i++) await settle(); },
  });
  load();
  return tab;
}

// Where the Semester Plan page shows each class.
function shown(tab) {
  tab.go("plan");
  return Object.fromEntries(tab.find((e) => e.tagName === "SELECT" && /^t-/.test(e.attrs.id ?? "")).map((s) => [s.attrs.id.slice(2), s.children.find((o) => o.attrs.selected)?.attrs.value]));
}
const moveTo = (tab, slot, term) => { tab.go("plan"); return tab.change(tab.byId(`t-${slot}`), term); };

const BEFORE = audit([took("MATH 1151", 5), took("CSE 1223", 3), took("ENGR 1181", 2), took("ENGLISH 1110", 3), taking("CSE 2221", 4)]);
const AFTER = audit([took("MATH 1151", 5), took("CSE 1223", 3), took("ENGR 1181", 2), took("ENGLISH 1110", 3)]);

async function newerAudit(tab, result, track) {
  tab.go("audit");
  await tab.change(tab.byId("agree"), true);
  for (const f of tab.byId("file").listeners.change) f({ target: { files: [{ name: "audit.pdf" }] } });
  for (let i = 0; i < 5; i++) await new Promise((next) => setImmediate(next));
  if (track) await tab.change(tab.byId("wish"), track);
  await tab.click(tab.button("Use This Audit"));
}

test("a failed class keeps hand moves and moves only what it broke", async () => {
  let next = BEFORE;
  const tab = open({ audit: { audit: BEFORE, grades: null }, marked: ["ge-arts"] }, { read: () => ({ audit: structuredClone(next), grades: { repeated: [] } }) });
  const first = shown(tab);
  assert.equal(first["s-2231"], "1272", "Software II is planned right after Software I");
  // Two hand moves: a General Education class to a summer, and a math class later.
  await moveTo(tab, "s-history", "1284");
  await moveTo(tab, "s-2568", "1302");
  const mine = shown(tab);
  next = AFTER;
  await newerAudit(tab, next);
  const now = shown(tab);
  assert.equal(now["s-history"], "1284", "the General Education class stays where it was put");
  assert.equal(now["s-2568"], "1302", "the later math class stays where it was put");
  assert.ok(now["s-2231"] > now["s-2221"], `Software II (${now["s-2231"]}) comes after Software I (${now["s-2221"]})`);
  assert.ok(now["s-2321"] > now["s-2221"], "Foundations I comes after Software I");
  assert.equal(now["s-2221"], "1272", "the class to retake comes first");
  assert.deepEqual(tab.saved("marked"), ["ge-arts"], "marks stay");
  // Only what had to move did.
  for (const [slot, term] of Object.entries(mine)) if (now[slot] !== term) assert.ok(!["s-history", "s-2568", "s-calc1"].includes(slot), slot);
  assert.match(tab.byId("shifted").textContent, /CSE 2221 is needed again.*CSE 2231.*moved to a different semester/);
  await tab.click(tab.button("OK"));
  assert.ok(!tab.byId("shifted"), "the note goes once it's read");
});

test("a newer audit where the classes were passed moves nothing and says nothing", async () => {
  let next = BEFORE;
  const tab = open({ audit: { audit: BEFORE, grades: null } }, { read: () => ({ audit: structuredClone(next), grades: { repeated: [] } }) });
  await moveTo(tab, "s-history", "1284");
  const mine = shown(tab);
  next = audit([...AFTER.courses, took("CSE 2221", 4)]);
  await newerAudit(tab, next);
  const now = shown(tab);
  for (const [slot, term] of Object.entries(now)) assert.equal(term, mine[slot], slot);
  assert.ok(!tab.byId("shifted"));
});

test("a failed class with a new specialization in the same upload still keeps hand moves", async () => {
  for (const spec of REQ.specializations) {
    let next = BEFORE;
    const tab = open({ audit: { audit: BEFORE, grades: null } }, { read: () => ({ audit: structuredClone(next), grades: { repeated: [] } }) });
    await moveTo(tab, "s-history", "1284");
    await moveTo(tab, "s-2568", "1302");
    next = AFTER;
    await newerAudit(tab, next, spec.id);
    const now = shown(tab);
    assert.equal(now["s-history"], "1284", `${spec.id}: the General Education class stays`);
    assert.equal(now["s-2568"], "1302", `${spec.id}: the math class stays`);
    assert.ok(now["s-2231"] > now["s-2221"], `${spec.id}: Software II comes after Software I`);
  }
});

test("Calculus II is done with MATH 1152 or 4181H", () => {
  for (const math of ["MATH 1152", "MATH 4181H", "MATH 1172"]) {
    const tab = open({ audit: { audit: audit([took("MATH 1151", 5), took(math, 5)]), grades: null } });
    assert.ok(!("s-calc2" in shown(tab)), `${math} counts`);
  }
  const tab = open({ audit: { audit: audit([took("MATH 1151", 5)]), grades: null } });
  assert.ok("s-calc2" in shown(tab), "still planned without one");
});

test("a semester off takes no classes from What I Need, the schedule or a saved pick", async () => {
  const off = { audit: { audit: audit([took("MATH 1151", 5), took("CSE 1223", 3), took("ENGR 1181", 2)]), grades: null }, pace: { off: ["1272"] } };
  const tab = open(off);
  tab.go("left");
  for (const b of tab.find((e) => e.attrs["aria-label"]?.startsWith("See times for "))) await tab.click(b);
  const rows = tab.find((e) => e.textContent === "You Have This Semester Off");
  assert.ok(rows.length > 0, "the rows say why there's no button");
  assert.equal(tab.find((e) => e.tagName === "BUTTON" && /^Add .* class /.test(e.attrs["aria-label"] ?? "")).length, 0);
  tab.go("schedule");
  assert.ok(!tab.byId("upload-open"), "no upload");
  tab.globals.paste({ clipboardData: { files: [{ type: "image/png" }] }, preventDefault() {} });
  await new Promise((next) => setImmediate(next));
  assert.ok(!tab.byId("upload") && !tab.byId("schedule-review"), "a pasted picture does nothing");
  // A saved time for a class that isn't in any spot is shown with a warning, not as if it were planned.
  const extra = "MATH 1151"; // Already passed, so no spot in the plan holds it.
  const kept = open({ ...off, v1: { slots: {}, picks: { 1272: [`${extra}|${idOf(extra)}`] }, away: "1272" } });
  kept.go("schedule");
  assert.match(kept.text(), /You Have This Semester Off\. MATH 1151 isn't part of your plan/);
  // The same pages without the semester off still add classes.
  const on = open({ audit: off.audit });
  on.go("left");
  for (const b of on.find((e) => e.attrs["aria-label"]?.startsWith("See times for "))) await on.click(b);
  // The class filled in for that term can be taken out and added back.
  await on.click(on.find((e) => e.tagName === "BUTTON" && /^Remove .* class /.test(e.attrs["aria-label"] ?? ""))[0]);
  assert.ok(on.find((e) => e.tagName === "BUTTON" && /^Add .* class /.test(e.attrs["aria-label"] ?? "")).length > 0);
  on.go("schedule");
  assert.ok(on.byId("upload-open"));
});

test("a class put late stays there when the plan gets shorter, and nothing else lengthens the list", () => {
  const done = REQ.requirements.filter((r) => !["survey", "ge-history"].includes(r.id)).map((r) => r.id);
  const student = { audit: { audit: audit([]), grades: null }, marked: done };
  const terms = (tab) => { tab.go("plan"); return tab.find((e) => e.tagName === "SELECT" && e.attrs.id === "t-s-history")[0].children.map((o) => o.attrs.value); };
  const at = (term) => open({ ...student, v1: { slots: { "s-history": { course: null, term } }, picks: {}, away: "" } });
  const fresh = terms(open(student));
  assert.ok(!fresh.includes("1308"), "the short plan doesn't reach Autumn 2030 by itself");
  assert.equal(shown(at("1308"))["s-history"], "1308");
  assert.deepEqual(terms(at("1308")).slice(0, fresh.length), fresh);
  assert.equal(terms(at("1308")).at(-1), "1308", "no further than the class");
  assert.deepEqual(terms(at(fresh[1])), fresh, "no extra semesters without a late class");
  for (const bad of ["1998", "1888", "2999999", "abc", "", null, 1308, ["1308"]]) assert.deepEqual(terms(at(bad)), fresh, `damaged term ${JSON.stringify(bad)}`);
  assert.ok(terms(at("1478")).length <= 150 && terms(at("2999999")).length <= 150, "a far term only stretches the list so far");
});

test("a one-class pace never piles classes into the last semester, and a full semester says so", () => {
  const off = ["1272", "1278", "1282", "1284", "1288", "1292", "1298", "1302", "1304"];
  const tab = open({ audit: { audit: audit([]), grades: null }, pace: { classes: 1, off } });
  const where = shown(tab);
  const hours = Object.fromEntries(REQ.requirements.flatMap((r) => r.slots.map((s) => [s.id, s.hours])));
  const count = {};
  for (const [slot, term] of Object.entries(where)) if (hours[slot] > 1) count[term] = (count[term] ?? 0) + 1;
  assert.deepEqual(Object.entries(count).filter(([, n]) => n > 1), [], "one class a semester");
  assert.ok(!/more than the 1 you picked/.test(tab.text()));
  // Moving a second class in by hand is allowed, and the semester says it's over.
  const [a, b] = Object.keys(where).filter((slot) => hours[slot] > 1);
  return moveTo(tab, b, where[a]).then(() => assert.match(tab.text(), /That's 2 classes, more than the 1 you picked\./));
});

test("typed class numbers are all found or reported, and a pasted schedule reports no false ones", () => {
  const page = open().page;
  const real = (id, meetings = []) => ({ id, type: "Lecture", mode: "In Person", seats: [0, 40, 0], auto: [], teachers: [], meetings });
  const at = (start, end, place) => [{ days: "MWF", start, end, place, from: "2027-01-11", to: "2027-04-26" }];
  const courses = {
    "CSE 2421": { sections: [real("6594", at("9:10 am", "10:05 am", "Dreese Laboratories 357"))] },
    "MATH 1172": { sections: [real("24579", at("11:30 am", "12:25 pm", "Enarson Classroom Building 100"))] },
    "STAT 3470.01": { sections: [real("13001")] },
    "HISTORY 1151": { sections: [real("2027"), real("1005")] },
  };
  const read = (text) => {
    const { found, missed } = page.SCHEDULE_READER.readText(text, courses);
    return JSON.parse(JSON.stringify({ found: found.map((f) => f.options.join()).sort(), missed: [...missed].sort() })); // Out of the page's sandbox.
  };
  const both = { found: ["24579", "6594"], missed: ["99999"] };
  assert.deepEqual(read("CSE 2421 6594 24579 99999"), both);
  assert.deepEqual(read("6594 24579 99999"), both);
  assert.deepEqual(read("cse2421: 6594, class nbr 24579 and 99999"), both);
  assert.deepEqual(read("CSE 6594"), { found: ["6594"], missed: [] });
  assert.deepEqual(read("Spring 2027: CSE 2421 6594 STAT 3470 13001"), { found: ["13001", "6594"], missed: [] });
  assert.deepEqual(read("CSE 2421 MATH 1172 6594"), { found: ["6594"], missed: ["MATH 1172"] });
  assert.deepEqual(read("CSE 9999 6594"), { found: ["6594"], missed: ["CSE 9999"] });
  const paste = `Spring 2027 | Undergraduate | Ohio State University
CSE 2421 - Systems I
Class Nbr 6594 MoWeFr 9:10AM - 10:05AM Dreese Laboratories 357 01/11/2027 - 04/26/2027
MATH 1172 - Engineering Mathematics
24579 MoWeFr 11:30AM - 12:25PM Enarson Classroom Building 100 01/11/2027 - 04/26/2027`;
  assert.deepEqual(read(paste), { found: ["24579", "6594"], missed: [] });
  assert.deepEqual(read(paste.replace(/^(CSE|MATH).*$/gm, "") + "\nEnarson Classroom Building 1005").missed, [], "rooms and years aren't reported");
  assert.throws(() => read("nothing here"), /No classes were found/);
});

test("a link that ends in a built-in name opens What I Need", () => {
  for (const hash of ["#constructor", "#toString", "#__proto__", "#hasOwnProperty", "#nothing"]) {
    const tab = open({ audit: { audit: audit([]), grades: null } }, { hash });
    assert.match(tab.text(), /Hours to Go/, hash);
  }
});

test("unticking a required class on an uploaded schedule moves it and what comes after it, with a way back", async () => {
  const student = { audit: { audit: audit([took("MATH 1151", 5), took("CSE 1223", 3), took("ENGR 1181", 2), took("CSE 2221", 4)]), grades: null } };
  const upload = async (keep) => {
    const tab = open(student);
    const first = shown(tab);
    assert.equal(first["s-2231"], "1272");
    tab.go("schedule");
    const ids = tab.find((e) => /^Copy class number /.test(e.attrs["aria-label"] ?? "")).map((e) => e.attrs["aria-label"].split(" ").at(-1));
    const mine = ids.filter((id) => id !== idOf("CSE 2231"));
    assert.ok(mine.length && mine.length < ids.length, "CSE 2231 is on the schedule, and left out of what's typed");
    await tab.click(tab.byId("upload-open"));
    await tab.input(tab.byId("numbers"), mine.join(" "));
    await tab.submit(tab.find((e) => e.tagName === "FORM" && e.attrs.class === "numbers")[0]);
    await tab.change(tab.byId("keep-CSE 2231"), keep);
    if (!keep) assert.match(tab.text(), /it moves to a later semester/, "said before anything is saved");
    await tab.click(tab.button("Update My Schedule"));
    return { tab, first };
  };
  const kept = await upload(true);
  assert.ok(!kept.tab.byId("shifted"));
  assert.deepEqual(shown(kept.tab), kept.first, "keeping it changes nothing");

  const { tab, first } = await upload(false);
  assert.match(tab.byId("shifted").textContent, /CSE 2231 isn't in your schedule, so it moved to a later semester/);
  const now = shown(tab);
  assert.ok(now["s-2231"] > "1272", "it isn't counted this semester");
  for (const slot of ["s-2421", "s-2331", "s-project"]) assert.ok(now[slot] > now["s-2231"], `${slot} ${now[slot]} comes after CSE 2231 ${now["s-2231"]}`);
  assert.equal(now["s-2321"], first["s-2321"], "a class that doesn't depend on it stays");
  tab.go("schedule");
  await tab.click(tab.button("Undo"));
  assert.deepEqual(shown(tab), first, "Undo puts the plan back");
  assert.ok(!tab.byId("shifted"));
});

test("typed class numbers add to a schedule, while a picture or a paste replaces it", async () => {
  const student = { audit: { audit: audit([took("MATH 1151", 5), took("MATH 1172", 5), took("CSE 1223", 3), took("ENGR 1181", 2), took("CSE 2221", 4)]), grades: null } };
  const second = { ...classes()["CSE 2231"], sections: [{ ...classes()["CSE 2231"].sections[0], id: "20001" }] };
  const courses = { ...classes(), "CSE 2231.02": second };
  const start = (saved = {}) => {
    const tab = open({ ...student, ...saved }, { courses });
    const first = shown(tab);
    tab.go("schedule");
    const ids = tab.find((e) => /^Copy class number /.test(e.attrs["aria-label"] ?? "")).map((e) => e.attrs["aria-label"].split(" ").at(-1));
    const on = Object.keys(courses).filter((k) => ids.includes(courses[k].sections[0].id));
    return { tab, first, on };
  };
  const boxes = (tab) => Object.fromEntries(tab.find((e) => e.attrs.id?.startsWith("keep-")).map((e) => [e.attrs.id.slice(5), e.checked]));
  const form = (tab) => tab.find((e) => e.tagName === "FORM" && e.attrs.class === "numbers")[0];
  const type = async (tab, text) => {
    if (!tab.byId("numbers")) await tab.click(tab.byId("upload-open"));
    await tab.input(tab.byId("numbers"), text);
    await tab.submit(form(tab));
  };
  const picture = async (tab, key) => {
    tab.page.SCHEDULE_READER.readPicture = async () => ({ found: [{ key, score: 1, options: [courses[key].sections[0].id] }], unread: [] });
    tab.globals.paste({ clipboardData: { files: [{ type: "image/png" }] }, preventDefault() {} });
    for (let i = 0; i < 20; i++) await new Promise((next) => setImmediate(next));
  };

  // One typed number: everything already there stays ticked, counted and in its semester.
  const added = start({ pace: { classes: 4 } });
  assert.ok(added.on.length > 2 && !added.on.includes("CSE 2421"));
  await type(added.tab, idOf("CSE 2421"));
  assert.deepEqual(Object.values(boxes(added.tab)), added.on.map(() => true));
  const hours = [...added.on, "CSE 2421"].reduce((n, k) => n + courses[k].max, 0);
  assert.match(added.tab.text(), new RegExp(`New Total: ${hours} Hours\\.`));
  assert.match(added.tab.text(), /without .*Make sure you're enrolled in them\./);
  assert.match(added.tab.text(), /Uncheck it if you aren't taking it\./);
  assert.ok(!/moves to a later semester/.test(added.tab.text()));
  await added.tab.click(added.tab.button("Update My Schedule"));
  assert.ok(!added.tab.byId("shifted"));
  for (const [slot, term] of Object.entries(shown(added.tab))) if (slot !== "s-2421") assert.equal(term, added.first[slot], slot);

  // Over 18 hours is said too.
  const full = start();
  await type(full.tab, idOf("CSE 2421"));
  assert.match(full.tab.text(), /That's over the usual 18, so check with your advisor\./);

  // A typed number that clashes with a class that stays says so.
  const clash = start();
  const same = Object.keys(courses).find((k) => !clash.on.includes(k) && clash.on.some((o) => JSON.stringify(courses[o].sections[0].meetings) === JSON.stringify(courses[k].sections[0].meetings)));
  assert.ok(same, "there is a class at the same time as one on the schedule");
  await type(clash.tab, courses[same].sections[0].id);
  assert.match(clash.tab.text(), /overlap\. Check that both are right\./);

  // A box the student unticked stays unticked when another number is added.
  const picked = start();
  await type(picked.tab, idOf("CSE 2421"));
  await picked.tab.change(picked.tab.byId("keep-CSE 2231"), false);
  await type(picked.tab, idOf("CSE 2431"));
  assert.equal(boxes(picked.tab)["CSE 2231"], false);
  assert.equal(boxes(picked.tab)["CSE 2321"], true);

  // Another version of a course that's there takes its place.
  const version = start();
  assert.ok(version.on.includes("CSE 2231"));
  await type(version.tab, "20001");
  assert.equal(boxes(version.tab)["CSE 2231"], false);
  assert.ok(!/moves to a later semester/.test(version.tab.text()), "nothing has to move for that");

  // A picture is the whole schedule, also after a number is added to it.
  const pic = start();
  await picture(pic.tab, "CSE 2321");
  const unticked = boxes(pic.tab);
  assert.ok(Object.keys(unticked).length > 2 && Object.values(unticked).every((v) => !v));
  assert.match(pic.tab.text(), /Uncheck it if you dropped it\./);
  await type(pic.tab, idOf("CSE 2421"));
  assert.ok(Object.values(boxes(pic.tab)).every((v) => !v), "the picture's default stays");
  await pic.tab.change(pic.tab.byId("keep-CSE 2231"), true);
  await type(pic.tab, idOf("CSE 2431"));
  assert.equal(boxes(pic.tab)["CSE 2231"], true, "a ticked box stays ticked");

  // So is a schedule pasted from BuckeyeLink.
  const pasted = start();
  await type(pasted.tab, `CSE 2321 Class Nbr ${idOf("CSE 2321")} MoWeFr 9:10AM - 10:05AM 01/11/2027 - 04/26/2027`);
  assert.ok(Object.keys(boxes(pasted.tab)).length > 2 && Object.values(boxes(pasted.tab)).every((v) => !v));
});

test("a class the planner never asked OSU about isn't called not offered", async () => {
  // What the page says, on What I Need and on the plan, about a class with no times this semester.
  const says = async (code, courses = classes()) => {
    const needs = [{ group: "Business Core", name: "Class", path: `Business Core > ${code}`, n: 1, codes: [code], ranges: [] }];
    const tab = open({ audit: { audit: { program: "Business Administration", courses: [], needs, met: [], ge: [], geDone: [], reader: 2 }, grades: { repeated: [] } } }, { courses, hash: "#left" });
    const find = () => /Not Offered in Spring 2027|No Class Times for .*? in This Planner/.exec(tab.text())?.[0];
    const row = find();
    await moveTo(tab, "n-business-core-class-1", "1272");
    assert.equal(find(), row, `${code} on the plan`);
    return row;
  };
  const some = { ...classes(), "ZZZGEO 1900": classes()["MATH 1151"] };
  const { "ENGLISH 1110": gone, ...noEnglish } = classes();
  assert.equal(await says("ZZZBUS 3230"), "No Class Times for ZZZBUS in This Planner");
  assert.equal(await says("ZZZGEO 5900", some), "No Class Times for ZZZGEO 5900 in This Planner");
  // The planner did ask about these, so they really aren't offered.
  assert.equal(await says("MATH 5801"), "Not Offered in Spring 2027");
  assert.equal(await says("ENGLISH 1110", noEnglish), "Not Offered in Spring 2027");
});

test("the note about majors comes from the list of majors", () => {
  const four = [{ name: "computer science", short: "CSE", match: "comput" }, { name: "math", match: "math" }, { name: "physics", match: "physics" }, { name: "engineering", match: "engineering" }];
  assert.match(open({}, { majors: four, hash: "#audit" }).text(), /Built Mainly for CSE, Math, Physics and Engineering\. It's made for/);
  assert.match(open({}, { majors: [...four, { name: "business", match: "business" }], hash: "#audit" }).text(), /Built Mainly for CSE, Math, Physics, Engineering and Business\./);
});
