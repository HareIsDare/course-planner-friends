// Checks the data refresh against a pretend OSU, so it runs offline: node --test scripts/
import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { currentTerm, inWords, nextTerms, parseSeats, readData, refresh } from "./refresh-data.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const SUBJECTS = ["CSE", "MATH", "STAT", "ART"];
const REQ = {
  fetchSubjects: ["CSE"], majorSubjects: ["CSE", "MATH", "STAT", "DANCE"],
  requirements: [{ options: ["CSE 2000", "MATH 2001"] }],
  themes: ["GEN Theme: Sustainability"], foundations: [{ id: "ge-arts", category: "GEN Foundation: Arts" }],
};

// What the pretend OSU answers. Each test bends one part of it.
let osu;
const healthy = () => ({ list: ["1268", "1272"], posted: { 1268: 100, 1272: 100 }, taken: 10, seatDate: "14-Jan-2027", listDown: false, down: false, garbage: false, noSeats: false, newLayout: false, finderDown: false, title: "Class", counts: [9, 9, 0, 0, 0, 0, 0, 0, 0, 0, 0], bend: () => {}, seats: (subject, text) => text });
let server;
let src;
let root;

const classId = (subject, n, s) => String(10000 + SUBJECTS.indexOf(subject) * 5000 + n * 4 + s);
function rows(subject, count, term) {
  const list = Array.from({ length: count }, (_, n) => ({
    course: { subject, catalogNumber: String(2000 + n), title: `${osu.title} ${n}`, minUnits: 3, maxUnits: 3, description: "About it.\nPrereq: Math 1151." },
    sections: Array.from({ length: 4 }, (_, s) => ({
      classNumber: classId(subject, n, s), component: "Lecture", instructionMode: "In Person", sessionDescription: "Regular Academic Term", term,
      meetings: [{ monday: true, startTime: "9:00 am", endTime: "9:55 am", buildingDescription: "Hall 1", startDate: "2027-01-11", endDate: "2027-04-26", instructors: [{ displayName: `Pat Teacher${subject}${n}` }] }],
    })),
  }));
  list.forEach((r) => osu.bend(`${subject} ${r.course.catalogNumber}`, r));
  return list;
}
function answer(url) {
  const { pathname: path, searchParams: q } = new URL(url, "http://x");
  if (path.startsWith("/finder/")) {
    if (osu.finderDown) return [503, "down"];
    const people = SUBJECTS.flatMap((s) => Array.from({ length: 100 }, (_, n) => [s, n]));
    if (path === "/finder/grades.json") return [200, { firstTerm: "1182", lastTerm: "1264", instructors: Object.fromEntries(people.map(([s, n]) => [`pat teacher${s.toLowerCase()}${n}`, 1])) }];
    if (path === "/finder/ratings.json") return [200, { professors: [...people.map(([s, n], i) => ({ legacyId: i + 1, firstName: "Pat", lastName: `Teacher${s}${n}`, department: s })), ...Array.from({ length: 1000 }, (_, i) => ({ legacyId: 5000 + i, firstName: "No", lastName: `Body${i}` }))] }];
    if (path === "/finder/ratings-courses.json") return [200, { professors: Object.fromEntries(people.map(([s, n], i) => [i + 1, { [`${s}${2000 + n}`]: 3 }])) }];
    const s = /grades\/(\w+)\.json/.exec(path)[1];
    return [200, { instructors: Object.fromEntries(people.filter(([x]) => x === s).map(([, n]) => [`pat teacher${s.toLowerCase()}${n}`, { [`${s} ${2000 + n}`]: { counts: osu.counts, sections: 1, coTaught: 0 } }])) }];
  }
  if (osu.down) return [503, "down"];
  if (osu.garbage) return [200, "<html>Scheduled maintenance</html>"];
  if (path.endsWith("/searchableTermsV2")) return osu.listDown ? [503, "down"] : [200, { data: { data: osu.list.map((strm) => ({ strm })) } }];
  if (path.startsWith("/seats/")) {
    const [, , subject, file] = path.split("/");
    const term = file.slice(0, 4);
    if (osu.noSeats) return [404, "none"];
    const lines = rows(subject, subject === "ART" ? 300 : 100, term).flatMap((r) => [...r.sections.map((s) => (osu.newLayout
      ? `${subject} ${r.course.catalogNumber} ${s.classNumber} L M 0900A HA0001 ${osu.taken} of 40`
      : `     ${subject} ${r.course.catalogNumber}            ${s.classNumber} L                 M         0900A       HA0001      ${osu.taken}/40       P.T`)), ""]);
    return [200, osu.seats(subject, `${subject}         ${term} (Some 2027)         updated: ${osu.seatDate}\n\n   class#    (autoenrolls)    enrld/limit/+wait\n\n${lines.join("\n")}`)];
  }
  const count = q.get("subject") === "dance" ? 0 : osu.posted[q.get("term")] ?? 0;
  const subject = q.get("subject")?.toUpperCase();
  let list = subject ? rows(subject, count, q.get("term")) : rows("ART", count * 3, q.get("term"));
  if (q.get("q")) list = list.filter((r) => r.course.catalogNumber === q.get("q"));
  return [200, { data: { totalItems: list.length, totalPages: list.length ? 1 : 0, courses: list } }];
}

before(async () => {
  server = http.createServer((req, res) => {
    const [status, body] = answer(req.url);
    res.writeHead(status).end(typeof body === "string" ? body : JSON.stringify(body));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  src = { classes: `${base}/classes`, seats: `${base}/seats`, finder: `${base}/finder`, http: { pause: 0, wait: 1, tries: 2 } };
});
after(() => server.close());

const JAN = new Date("2027-01-15T12:00:00Z");
const MARCH = new Date("2027-03-01T12:00:00Z"); // Spring classes can't be changed anymore.
const run = (now = JAN, more = {}) => refresh({ root, src, now, log: () => {}, ...more });
const file = (name) => readFile(join(root, name), "utf8");
const classes = async () => readData(await file("data/classes.js"), "window.CLASSES = ");
async function everything() {
  const out = {};
  for (const f of ["index.html", ...(await readdir(join(root, "data"), { recursive: true })).filter((f) => f.endsWith(".js")).map((f) => join("data", f))]) out[f] = await file(f);
  return out;
}

// Every test starts with a planner that already has good Spring 2027 data.
beforeEach(async () => {
  osu = healthy();
  root = await mkdtemp(join(tmpdir(), "planner-"));
  await mkdir(join(root, "data/subjects"), { recursive: true });
  await cp(join(REPO, "index.html"), join(root, "index.html"));
  await writeFile(join(root, "data/requirements.js"), `window.REQUIREMENTS = ${JSON.stringify(REQ)};\n`);
  await writeFile(join(root, "data/classes.js"), 'window.CLASSES = {"fetched":"2026-12-16T00:18:27","terms":{}};\n');
  await writeFile(join(root, "data/grades.js"), 'window.PAST_GRADES = {"from":"","to":"","courses":{}};\n');
  await writeFile(join(root, "data/ratings.js"), "window.RATINGS = {};\n");
  const first = await run();
  assert.deepEqual(first.problems, []);
  assert.deepEqual(first.changed, ["classes and seats", "grades", "ratings"]);
});
afterEach(() => rm(root, { recursive: true, force: true }));

async function keepsOld(what) {
  const old = await everything();
  const { changed, problems } = await run();
  assert.equal(changed, false);
  assert.ok(problems.length > 0, "the run should fail visibly");
  assert.match(problems.join("\n"), what);
  assert.deepEqual(await everything(), old);
}

test("good data is saved, and the page asks for the new files", async () => {
  const data = await classes();
  assert.deepEqual(Object.keys(data.terms), ["1272"]);
  assert.deepEqual(data.terms[1272].courses["CSE 2000"].sections[0].seats, [10, 40, 0]);
  assert.equal(data.terms[1272].courses["CSE 2000"].prereq, "Prereq: Math 1151.");
  const page = await file("index.html");
  osu.taken = 12;
  assert.deepEqual((await run()).changed, ["classes and seats"]);
  assert.notEqual(await file("index.html"), page);
  assert.match(await file("index.html"), /data\/classes\.js\?v=[0-9a-f]{10}"/);
});
test("a subject with no classes gets an empty file, not a missing one", async () => {
  assert.match(await file("data/subjects/DANCE.js"), /"subject":"DANCE","terms":{}/);
});
test("a subject with no classes is named at the end, without failing the run", async () => {
  const notes = [];
  assert.deepEqual(await run(JAN, { note: (n) => notes.push(n) }), { changed: false, problems: [] });
  assert.equal(notes.length, 1);
  assert.match(notes[0], /DANCE.*misspelled/);
});
test("no subject is called misspelled when OSU is down", async () => {
  osu.down = true;
  const notes = [];
  await run(JAN, { note: (n) => notes.push(n) });
  assert.deepEqual(notes, []);
});
test("nothing is written when only the date moved", async () => {
  const old = await everything();
  osu.seatDate = "15-Jan-2027";
  assert.deepEqual(await run(), { changed: false, problems: [] });
  assert.deepEqual(await everything(), old);
});
test("keeps old data when OSU is down", async () => { osu.down = true; await keepsOld(/503/); });
test("keeps old data when OSU sends a web page", async () => { osu.garbage = true; await keepsOld(/isn't JSON/); });
test("keeps old data when classes come back empty", async () => { osu.posted = {}; await keepsOld(/courses fell from/); });
test("keeps old data when many classes vanish", async () => { osu.posted[1272] = 75; await keepsOld(/courses fell from/); });
test("keeps old data when the seat lists are gone", async () => { osu.noSeats = true; await keepsOld(/seat counts fell/); });
test("keeps old data when the seat lists change layout", async () => { osu.newLayout = true; await keepsOld(/new layout/); });
test("keeps old data when seats reset to zero", async () => { osu.taken = 0; await keepsOld(/seats taken fell/); });
test("an unfinished class keeps its last good copy", async () => {
  const old = (await classes()).terms[1272].courses["CSE 2005"];
  for (const spoil of [(r) => delete r.course.title, (r) => { delete r.course.minUnits; delete r.course.maxUnits; }, (r) => delete r.sections[1].component]) {
    osu.taken++;
    osu.bend = (code, r) => { if (code === "CSE 2005") spoil(r); };
    const said = [];
    assert.deepEqual(await run(JAN, { log: (x) => said.push(x) }), { changed: ["classes and seats"], problems: [] });
    const { courses } = (await classes()).terms[1272];
    assert.deepEqual(courses["CSE 2005"], old);
    assert.equal(courses["CSE 2006"].sections[0].seats[0], osu.taken);
    assert.match(said.join("\n"), /missing details for CSE 2005, so the last good copy was kept/);
  }
  assert.match(await file("data/subjects/CSE.js"), /"CSE 2005":{"title":"Class 5"/);
});
test("an unfinished new class is left out until it's ready", async () => {
  osu.posted[1272] = 101;
  osu.bend = (code, r) => { if (code === "CSE 2100") { delete r.course.title; delete r.course.minUnits; delete r.course.maxUnits; } };
  const said = [];
  assert.deepEqual((await run(JAN, { log: (x) => said.push(x) })).problems, []);
  assert.match(said.join("\n"), /missing details for CSE 2100, so it was left out/);
  const { courses } = (await classes()).terms[1272];
  assert.equal(courses["CSE 2100"], undefined);
  assert.ok(courses["ART 2300"], "other new classes still come in");
  assert.doesNotMatch(await file("data/subjects/CSE.js"), /CSE 2100/);
  osu.bend = () => {};
  await run();
  assert.equal((await classes()).terms[1272].courses["CSE 2100"].title, "Class 100");
});
test("a class worth 0 hours isn't unfinished", async () => {
  osu.bend = (code, r) => { if (code === "CSE 2005") r.course.minUnits = r.course.maxUnits = 0; };
  assert.deepEqual((await run()).problems, []);
  assert.equal((await classes()).terms[1272].courses["CSE 2005"].max, 0);
});
test("keeps old data when many classes are unfinished", async () => { osu.bend = (code, r) => { if (/^CSE 200/.test(code)) delete r.course.title; }; await keepsOld(/classes are missing a title/); });
test("keeps old data when one subject's seat list is cut short or reset", async () => {
  osu.seats = (subject, text) => (subject === "CSE" ? text.slice(0, text.length / 2) : text);
  await keepsOld(/CSE sections with seat counts fell/);
  osu.seats = (subject, text) => (subject === "CSE" ? text.replaceAll("10/40", "0/40") : text);
  await keepsOld(/CSE seats taken fell/);
});
test("keeps old data when class times or prereqs go blank", async () => {
  osu.bend = (code, r) => { for (const s of r.sections) for (const m of s.meetings) m.startTime = m.endTime = null; };
  await keepsOld(/class times fell/);
  osu.bend = (code, r) => { r.course.description = ""; };
  await keepsOld(/classes with prereqs fell/);
});
test("keeps old grades when the counts aren't numbers", async () => {
  for (const odd of ["9", null, -1]) { osu.counts = [9, 9, 0, 0, 0, 0, 0, 0, 0, 0, odd]; await keepsOld(/grade format changed/); }
});
test("a real drop goes through with force", async () => {
  osu.posted[1272] = 75;
  assert.deepEqual((await run(JAN, { force: true })).problems, []);
  assert.equal(Object.keys((await classes()).terms[1272].courses).length, 75 * 4 + 1);
});
test("grades and ratings can fail without holding back seats", async () => {
  const grades = await file("data/grades.js");
  osu.finderDown = true;
  osu.taken = 15;
  const { changed, problems } = await run();
  assert.deepEqual(changed, ["classes and seats"]);
  assert.equal(problems.length, 2);
  assert.equal(await file("data/grades.js"), grades);
});
test("an old seat list is reported", async () => {
  assert.match((await run(new Date("2027-02-20T12:00:00Z"))).problems.join(), /last updated 14-Jan-2027/);
});

test("rolls to new semesters by itself", async () => {
  osu.seatDate = "28-Feb-2027";
  // Summer shows up with only a few classes, so the planner stays on Spring.
  osu.list.push("1274", "1278");
  osu.posted[1274] = 10;
  assert.deepEqual((await run(MARCH)).problems, []);
  assert.deepEqual(Object.keys((await classes()).terms), ["1272"]);
  // Once both are ready, they replace Spring.
  osu.posted[1274] = osu.posted[1278] = 100;
  assert.deepEqual((await run(MARCH)).problems, []);
  assert.deepEqual(Object.keys((await classes()).terms), ["1274", "1278"]);
  assert.match(await file("data/subjects/MATH.js"), /"1278":/);
  // In June, Summer is well under way and Autumn is next.
  osu.seatDate = "07-Jun-2027";
  assert.deepEqual((await run(new Date("2027-06-08T12:00:00Z"))).problems, []);
  assert.deepEqual(Object.keys((await classes()).terms), ["1278"]);
});
test("Summer stays until Autumn is posted, even once it has started", async () => {
  osu.seatDate = "28-Feb-2027";
  osu.list.push("1274");
  osu.posted[1274] = 100;
  await run(MARCH);
  assert.deepEqual(Object.keys((await classes()).terms), ["1274"]);
  osu.seatDate = "07-Jun-2027";
  assert.deepEqual((await run(new Date("2027-06-08T12:00:00Z"))).problems, []);
  assert.deepEqual(Object.keys((await classes()).terms), ["1274"]);
  osu.list.push("1278");
  osu.posted[1278] = 100;
  await run(new Date("2027-06-09T12:00:00Z"));
  assert.deepEqual(Object.keys((await classes()).terms), ["1278"]);
});
test("a semester that hasn't started doesn't vanish because OSU stopped listing it", async () => {
  osu.seatDate = "28-Feb-2027";
  osu.list.push("1274", "1278");
  osu.posted[1274] = osu.posted[1278] = 100;
  await run(MARCH);
  osu.list = ["1268", "1272", "1274"];
  assert.match((await run(MARCH)).problems.join(), /no longer lists Autumn 2027/);
  assert.deepEqual(Object.keys((await classes()).terms), ["1274", "1278"]);
});
test("a semester that just started stays until its classes can't be changed", async () => {
  osu.list.push("1274", "1278");
  osu.posted[1274] = osu.posted[1278] = 100;
  osu.taken = 11;
  const terms = async (day, seats) => { osu.seatDate = seats; assert.deepEqual((await run(new Date(day))).problems, []); return Object.keys((await classes()).terms); };
  assert.deepEqual(await terms("2027-01-12T12:00:00Z", "12-Jan-2027"), ["1272", "1274", "1278"]);
  assert.deepEqual(await terms("2027-02-05T12:00:00Z", "05-Feb-2027"), ["1272", "1274", "1278"]);
  assert.deepEqual(await terms("2027-02-08T12:00:00Z", "08-Feb-2027"), ["1274", "1278"]);
  // Once it's gone it doesn't come back.
  assert.deepEqual(await terms("2027-02-06T12:00:00Z", "06-Feb-2027"), ["1274", "1278"]);
});
test("doesn't go back to an older semester when OSU's list misses this one", async () => {
  osu.list = ["1268"];
  await keepsOld(/no longer lists Spring 2027/);
});
test("reads the semesters when OSU's list has numbers instead of text", async () => {
  osu.list = [1268, 1272, null];
  assert.deepEqual((await run()).problems, []);
});
test("works out the semesters when OSU's list is down", async () => {
  osu.seatDate = "28-Feb-2027";
  osu.listDown = true;
  osu.posted[1278] = 100;
  assert.deepEqual((await run(MARCH)).problems, []);
  assert.deepEqual(Object.keys((await classes()).terms), ["1278"]);
});
test("says so when the newest data is for a semester that's over", async () => {
  osu.seatDate = "01-Sep-2027";
  assert.match((await run(new Date("2027-09-05T12:00:00Z"))).problems.join(), /Spring 2027, which is over/);
});

// The page itself, with a made-up audit that has a requirement with no class named, like many physics audits do.
test("the planner still makes a plan when a class is unfinished", async () => {
  const code = await Promise.all(["data/requirements.js", "degree.js"].map((f) => readFile(join(REPO, f), "utf8")));
  const { courses } = (await classes()).terms[1272];
  const plan = (change) => {
    const all = structuredClone(courses);
    all["CSE 2007"].title = "Quantum Mechanics";
    change(all["CSE 2005"], all);
    const page = vm.createContext({ console });
    page.window = page;
    page.CLASSES = { terms: { 1272: { name: "Spring 2027", courses: all } } };
    for (const c of code) vm.runInContext(c, page);
    const need = { group: "Major", name: "Quantum Mechanics", path: "Major > Quantum Mechanics", n: 1, codes: [], ranges: [] };
    const audit = { program: "Physics", courses: [], needs: [need, { ...need, name: "CSE 2005", codes: ["CSE 2005"] }], met: [], ge: ["ge-arts"], geDone: [] };
    return page.DEGREE.build(page.REQUIREMENTS, page.CLASSES, audit).left.filter((r) => r.need).map((r) => [r.options.join(), r.hours, r.slots.length].join(" "));
  };
  const usual = plan(() => {});
  assert.deepEqual([...usual], ["CSE 2007 3 1", "CSE 2005 3 1"]);
  const spoiled = {
    title: (c) => delete c.title, hours: (c) => { delete c.min; delete c.max; }, type: (c) => c.sections.forEach((s) => delete s.type),
    sections: (c) => delete c.sections, meetings: (c) => c.sections.forEach((s) => { delete s.meetings; delete s.teachers; delete s.auto; }),
    everything: (c, all) => { all["CSE 2005"] = {}; }, nothing: (c, all) => { all["CSE 2005"] = null; },
  };
  for (const [what, change] of Object.entries(spoiled)) assert.deepEqual([...plan(change)], [...usual], `missing ${what}`);
});

// Summer and Autumn come out together, but most students skip summer.
test("the planner suggests classes for the next semester the student takes", async () => {
  const code = await Promise.all(["data/requirements.js", "degree.js"].map((f) => readFile(join(REPO, f), "utf8")));
  const { courses } = (await classes()).terms[1272];
  const plan = (terms, pace, keep) => {
    const page = vm.createContext({ console });
    page.window = page;
    page.CLASSES = { terms: Object.fromEntries(terms.map((t) => [t, { name: t, courses: structuredClone(courses) }])) };
    for (const c of code) vm.runInContext(c, page);
    const needs = [0, 1, 2, 3].map((n) => ({ group: "Major", name: `CSE 201${n}`, path: "Major", n: 1, codes: [`CSE 201${n}`], ranges: [] }));
    const made = page.DEGREE.build(page.REQUIREMENTS, page.CLASSES, { program: "Physics", courses: [{ code: "MATH 1151", title: "Calculus I", hours: 5, term: "Autumn 2026", status: "done" }], needs, met: [], ge: [], geDone: [] }, [], { pace, keep });
    return { made, suggested: Object.keys(made.picks).filter((t) => made.picks[t].length).join(), used: new Set(Object.values(made.plan).map((v) => v.term)) };
  };
  const both = ["1274", "1278"];
  assert.equal(plan(both, {}).suggested, "1278");
  assert.equal(plan(both, {}).used.has("1274"), false);
  assert.equal(plan(both, {}).made.terms[0].code, "1274", "Summer can still be picked by hand");
  assert.equal(plan(both, { summer: 2 }).suggested, "1274");
  assert.equal(plan(both, { summer: 2, off: ["1274"] }).suggested, "1278");
  assert.equal(plan(both, { off: ["1278"] }).suggested, "");
  assert.equal(plan(["1274"], {}).suggested, "");
  assert.equal(plan(["1272", ...both], {}).suggested, "1272");
  // A class moved to Summer by hand stays there when the plan is worked out again.
  const { plan: slots, picks } = plan(both, {}).made;
  const [id] = Object.keys(slots);
  const drop = new Set(["CSE 2013"]);
  assert.equal(plan(both, {}, { slots: { ...slots, [id]: { ...slots[id], term: "1274" } }, picks, drop }).made.plan[id].term, "1274");
});

test("names only what changed in the commit message", async () => {
  assert.equal(inWords(["classes and seats", "grades", "ratings"]), "classes, seats, grades and ratings");
  assert.equal(inWords(["classes and seats"]), "classes and seats");
  assert.equal(inWords(["grades"]), "grades");
  assert.match(await readFile(join(REPO, ".github/workflows/refresh-data.yml"), "utf8"), /git commit -m "Data: refresh \$CHANGED"/);
});
test("semester codes", () => {
  assert.equal(currentTerm(new Date("2027-01-01T03:00:00Z")), "1268"); // still December in Ohio
  assert.equal(currentTerm(new Date("2028-05-01T12:00:00Z")), "1284");
  assert.deepEqual(nextTerms("1268", 4), ["1272", "1274", "1278", "1282"]);
  assert.deepEqual(nextTerms("1298", 1), ["1302"]);
});
test("reads a seat list", () => {
  const { seats, updated } = parseSeats(`CSE         1272 (Spring 2027)         updated: 21-Dec-2026

                       class#    (autoenrolls)                                enrld/limit/+wait

     CSE 1222             6799 L                  T R     1130A       EA0160     158/160 +1   J.W
     CSE 1222             6800 B  ( 6799)        M        1020A       CL0112      80/80  +1   J.W

     CSE 1223            11902 L                   W F    1130A       BE0120      52/80       S.A
     CSE 1223            11904 B                  T       1240P       CL0112       0/0
`, "CSE", "1272");
  assert.equal(updated, "21-Dec-2026");
  assert.deepEqual(seats.get("6800"), { taken: 80, limit: 80, wait: 1, auto: ["6799"] });
  assert.deepEqual(seats.get("11904"), { taken: 0, limit: 0, wait: 0, auto: ["11902"] });
});
