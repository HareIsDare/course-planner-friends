// Checks the audit reader and the plan with made-up students and classes. Nothing here goes online.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { auditPdf } from "./make-audit.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const code = await Promise.all(["data/requirements.js", "audit.js", "degree.js"].map((f) => readFile(join(REPO, f), "utf8")));

const section = (id, days, start, end, dates = { from: "2027-01-11", to: "2027-04-26" }) => ({ id, type: "Lecture", seats: [0, 40, 0], auto: [], teachers: [], meetings: [{ days, start, end, ...dates }] });
const made = (title, sections, more = {}) => ({ title, min: 3, max: 3, prereq: "", themes: [], ge: [], sections, ...more });
function load(courses = {}) {
  const page = vm.createContext({ console: { error() {} }, TextDecoder, Response, Blob, DecompressionStream });
  page.window = page;
  page.CLASSES = { terms: { 1272: { name: "Spring 2027", courses } } };
  for (const c of code) vm.runInContext(c, page);
  return page;
}
const build = (page, audit, opts) => page.DEGREE.build(page.REQUIREMENTS, page.CLASSES, audit, [], opts);
const need = (name, codes = []) => ({ group: "Major", name, path: `Major > ${name}`, n: 1, codes, ranges: [] });
const other = (more) => ({ program: "Physics", courses: [], needs: [], met: [], ge: [], geDone: [], ...more });

test("classes the student already signed up for count toward the coming semester", () => {
  const courses = Object.fromEntries([1, 2, 3].map((n) => [`CSE 500${n}`, made(`Topic ${n}`, [section(`${n}`, "MWF", `${n}:00 pm`, `${n}:55 pm`)])]));
  const audit = other({
    courses: [1, 2].map((n) => ({ code: `MATH 200${n}`, title: "Math", hours: 3, term: "Spring 2027", status: "in-progress" })),
    needs: [...["A", "B", "C", "D"].map((x) => need(`Elective ${x}`)), ...Object.keys(courses).map((c) => need(c, [c]))],
  });
  const { plan, left } = build(load(courses), audit);
  const hours = left.flatMap((r) => r.slots).filter((s) => plan[s.id].term === "1272").reduce((n, s) => n + s.hours, 6);
  assert.ok(hours <= 18, `${hours} hours in one semester`);
});

test("a class can count for the major and for the General Education part the audit lists it under", () => {
  const took = (code, hours, fills) => ({ code, title: "Class", hours, term: "Spring 2026", status: "done", fills });
  const { done, left } = build(load(), { courses: [took("PHILOS 2338", 4, "ge-citizen"), took("ENGR 1100.11", 1, "ge-launch")] });
  for (const id of ["ethics", "survey", "ge-citizen", "ge-launch"]) assert.ok(done.some((r) => r.id === id), `${id} is done`);
  assert.ok(left.some((r) => r.id === "theme"), "one class still fills only one theme");
  // Without the audit saying so, a class never counts twice.
  assert.ok(build(load(), { courses: [took("PHILOS 2338", 4)] }).left.some((r) => r.id === "ge-citizen"));
});

test("times still clash when OSU leaves out the dates", () => {
  const clash = (dates) => build(load({ "CSE 5001": made("One", [section("1", "MWF", "9:10 am", "10:05 am", dates)]), "CSE 5002": made("Two", [section("2", "MWF", "9:10 am", "10:05 am", dates)]) }),
    other({ needs: [need("One", ["CSE 5001"]), need("Two", ["CSE 5002"])] })).picks[1272].length;
  assert.equal(clash({ from: "2027-01-11", to: "2027-04-26" }), 1);
  assert.equal(clash({}), 1);
});

// A small audit laid out like OSU's: text, where it sits across the page, and its size. Each line is [text, term, grade] or a heading.
const HEAD = "Mechanical Engineering - MECHENG-BSME - BSME";
const TOP = "AUDIT REPORT";
function pdf(pages) {
  const objects = [];
  const draw = (lines) => {
    let y = 760;
    const out = [];
    const put = (x, size, text) => { for (const w of text.split(" ")) { out.push(`BT /F1 ${size} Tf 1 0 0 1 ${x} ${y} Tm (${w.replace(/[()]/g, "\\$&")}) Tj ET`); x += w.length * 4 + 3; } };
    for (const l of lines) {
      if (typeof l === "string") put(44, l.startsWith("# ") ? 13 : 9, l.replace("# ", ""));
      else if (l.columns) l.columns.forEach((c, i) => put([40, 136, 227, 322][i], 9, c));
      else { put(45, 9, l[0]); if (l[1]) put(455, 9, l[1]); if (l[2]) put(523, 9, l[2]); }
      y -= 20;
    }
    return out.join("\n");
  };
  const kids = pages.map((_, i) => 3 + i * 2);
  objects.push("<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`);
  for (const [i, lines] of pages.entries()) {
    const text = draw(lines);
    objects.push(`<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 99 0 R >> >> /Contents ${4 + i * 2} 0 R >>`, `<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  }
  return `%PDF-1.4\n${objects.map((o, i) => `${i + 1} 0 obj\n${o}\nendobj\n`).join("")}trailer\n<< /Root 1 0 R >>\n%%EOF\n`;
}
const readAudit = (text) => { const bytes = new TextEncoder().encode(text); return load().AUDIT_READER.read({ name: "audit.pdf", size: bytes.length, arrayBuffer: async () => bytes.buffer }); };
const FIRST = [TOP, HEAD, "# Mechanical Engineering - BSME", ["MATH 1151 Calculus I (5 hours)", "Autumn '25", "B+"], "MECHENG 3260 Mechanical Systems (3 hours) remaining"];
const SECOND = ["# General Education Requirements", "Theme: Citizenship for a Diverse World (Courses: (1 remaining))"];

test("an audit with a page missing is turned away, not half read", async () => {
  const whole = pdf([FIRST, SECOND]);
  const { audit } = await readAudit(whole);
  assert.deepEqual([audit.courses.length, audit.needs.length, audit.ge.join()], [1, 1, "ge-citizen"]);
  const damaged = { message: /missing or damaged/ };
  await assert.rejects(readAudit(whole.replace(/5 0 obj[\s\S]*?endobj\n/, "")), damaged, "no second page");
  await assert.rejects(readAudit(whole.replace(/6 0 obj[\s\S]*?endobj\n/, "")), damaged, "no words for the second page");
  for (const part of ["5 0 obj", "/Contents 6", "6 0 obj", "Citizenship"]) await assert.rejects(readAudit(whole.slice(0, whole.indexOf(part))), damaged, `cut off at ${part}`);
});

test("a new student's audit with no classes yet still makes a plan", async () => {
  const audit = (taken) => pdf([[TOP, HEAD, "Courses", { columns: ["Taken", "In Progress", "Remaining", "Unmatched"] },
    { columns: [`${taken} courses (${taken * 3} hours)`, "0 courses (0 hours)", "34 courses (129 hours)", "0 courses (0 hours)"] },
    "# Mechanical Engineering - BSME", "MECHENG 3260 Mechanical Systems (3 hours) remaining"]]);
  const { audit: found } = await readAudit(audit(0));
  assert.deepEqual([found.courses.length, found.needs.length], [0, 1]);
  assert.equal(build(load(), found).left.length, 1);
  // When the audit says classes were taken and none could be read, something went wrong.
  await assert.rejects(readAudit(audit(2)), { message: /No classes could be read/ });
});

test("a class with no credit isn't counted as finished", async () => {
  for (const mark of ["E", "EN", "NP", "NEN", "U", "UEN", "W", "I", "IX", "R"]) {
    const { audit, grades } = await readAudit(pdf([[...FIRST, "# Unmatched Courses", ["MECHENG 2010 Statics (2 hours)", "Spring '26", mark]]]));
    assert.equal(audit.courses.map((c) => c.code).join(), "MATH 1151", mark);
    assert.equal(grades.repeated[0].code, "MECHENG 2010", mark);
  }
  const { audit } = await readAudit(pdf([[...FIRST, "# Unmatched Courses", ["MECHENG 2010 Statics (2 hours)", "Spring '26", "PA"]]]));
  assert.equal(audit.courses.length, 2);
});

test("classes that need a choice still to be made come after it, in order", () => {
  const full = (n) => [{ ...section(n, "TR", "9:35 am", "10:55 am"), seats: [40, 40, 0] }];
  const page = load({
    "MATH 2255": made("Differential Equations", full("1")), "MATH 2415": made("Ordinary and Partial", full("2")),
    "PHYSICS 5500": made("Quantum I", full("3"), { prereq: "Prereq: Math 2255 or 2415." }), "PHYSICS 5501": made("Quantum II", full("4"), { prereq: "Prereq: 5500." }),
  });
  const { plan } = build(page, other({ needs: [need("Differential Equations", ["MATH 2255", "MATH 2415"]), need("Quantum I", ["PHYSICS 5500"]), need("Quantum II", ["PHYSICS 5501"])] }));
  assert.deepEqual(Object.values(plan).map((v) => [v.course ?? "Choice", v.term]).sort((a, b) => a[1] - b[1]).map((x) => x.join(" ")), ["Choice 1272", "PHYSICS 5500 1278", "PHYSICS 5501 1282"]);
});

test("a prereq in a subject the planner has no classes for keeps its own name", () => {
  const page = load({
    "WELDENG 2001": made("Welding Lab", [], { prereq: "Prereq: MatScEng 2010, Physics 1251; or permission of instructor." }),
    "PHYSIO 3200": made("Physiology", [], { prereq: "Prereq: Anatomy 2300, 2301 or 2302, and Math 1151." }),
    "ECE 3561": made("Advanced Digital Design", [], { prereq: "Prereq: 2060 (Autumn 2024 or later)." }),
    "ISE 5810": made("Systems", [], { prereq: "Prereq: 3200 in Autumn 2024." }),
  });
  const { prereqs } = build(page, other({ needs: [need("Physiology", ["PHYSIO 3200"])] }));
  assert.equal(JSON.stringify(prereqs["WELDENG 2001"].before), JSON.stringify([["MATSCEN 2010"], ["PHYSICS 1251"]]));
  assert.equal(JSON.stringify(prereqs["PHYSIO 3200"].before), JSON.stringify([["ANATOMY 2300", "ANATOMY 2301", "ANATOMY 2302"], ["MATH 1151"]]));
  assert.equal(JSON.stringify(prereqs["ECE 3561"].before), JSON.stringify([["ECE 2060"]]));
  assert.ok(!prereqs["ISE 5810"].before.flat().some((c) => c.startsWith("AUTUMN")));
});

// CSE students, with everything marked done except the requirements named here.
const onlyLeft = (page, ids, audit = {}, opts = {}) => page.DEGREE.build(page.REQUIREMENTS, page.CLASSES, { courses: [], ...audit }, page.REQUIREMENTS.requirements.map((r) => r.id).filter((id) => !ids.includes(id)), opts);

test("the capstone comes right after the rest when the hours on the audit never reach 85", () => {
  const { plan } = onlyLeft(load(), ["capstone", "languages"]);
  assert.equal(plan["s-3341"].term, "1278");
  assert.equal(plan["s-capstone"].term, "1282");
});

test("a class waits when the one it's taken with is in a later semester", () => {
  const page = load({ "CSE 5001": made("Lab", [section("1", "MWF", "9:10 am", "10:05 am")], { prereq: "Concur: CSE 5002." }) });
  const when = (term) => Object.values(build(page, other({ needs: [need("Lab", ["CSE 5001"])], courses: [{ code: "CSE 5002", title: "Lecture", hours: 3, term, status: "in-progress" }] })).plan)[0].term;
  assert.equal(when("Spring 2027"), "1272");
  assert.equal(when("Autumn 2027"), "1278");
});

test("a 4-hour theme class leaves no empty semester for the second spot", () => {
  const themed = (days) => made("Theme", [section(days, days, "9:10 am", "10:05 am")], { min: 4, max: 4, themes: ["GEN Theme: Sustainability"] });
  const { plan } = onlyLeft(load({ "ENR 2001": themed("MWF") }), ["theme"], {}, { pace: { classes: 1 } });
  assert.deepEqual([plan["s-theme"].course, plan["s-theme"].term, plan["s-theme2"].term], ["ENR 2001", "1272", "1272"]);
});

test("planned electives move up when a newer audit needs fewer of them", () => {
  const page = load();
  const saved = { "s-tc1": { course: "CSE 3244", term: "1272" }, "s-tc2": { course: null, term: "1278" }, "s-tc3": { course: "CSE 5522", term: "1282" } };
  const next = onlyLeft(page, ["tech-cse"], { courses: [{ code: "CSE 3244", title: "Data", hours: 3, term: "Spring 2027", status: "in-progress" }] });
  const slots = page.DEGREE.moveUp(next, saved);
  assert.equal(next.left[0].slots.map((s) => `${slots[s.id].course ?? "Open"} ${slots[s.id].term}`).join(), "CSE 5522 1282,Open 1278");
});

test("classes left in a semester that's over don't pile up on the next one", () => {
  const page = load();
  const ids = ["math-1152", "math-2568", "tech-cse", "theme", "languages", "s-3341"].filter((id) => page.REQUIREMENTS.requirements.some((r) => r.id === id));
  const { plan } = onlyLeft(page, ids);
  const saved = Object.fromEntries(Object.entries(plan).map(([id, v], i) => [id, { ...v, term: i % 2 ? "1272" : "1268" }]));
  const next = onlyLeft(page, ids, {}, { pace: { classes: 2 }, keep: { slots: saved, picks: {} } });
  const count = {};
  for (const v of Object.values(next.plan)) count[v.term] = (count[v.term] ?? 0) + 1;
  assert.ok(Object.keys(count).every((t) => t >= "1272"), JSON.stringify(count));
  assert.ok(Object.entries(count).every(([t, n]) => t === "1272" || n <= 2), JSON.stringify(count));
  assert.deepEqual(Object.values(next.plan).map((v) => v.course).sort(), Object.values(plan).map((v) => v.course).sort());
});

test("an elective taken early leaves its later semester open, not the coming one", () => {
  const page = load();
  const saved = { "s-tc1": { course: "CSE 3244", term: "1278" }, "s-tc2": { course: "CSE 5522", term: "1282" }, "s-tc3": { course: null, term: "1272" } };
  const next = onlyLeft(page, ["tech-cse"], { courses: [{ code: "CSE 3244", title: "Data", hours: 3, term: "Spring 2027", status: "in-progress" }] });
  const slots = page.DEGREE.moveUp(next, saved);
  assert.equal(next.left[0].slots.map((s) => `${slots[s.id].course ?? "Open"} ${slots[s.id].term}`).join(), "Open 1278,CSE 5522 1282");
});

test("a class split across two pages is still read", async () => {
  const top = [...FIRST.slice(0, 4), ["ANTHROP 3350 Native Americans of the Ohio Valley to the Colonial", "Spring '26", "A"]];
  const { audit } = await readAudit(pdf([top, ["Period (3 hours)", FIRST[4], ...SECOND]]));
  assert.equal(audit.courses.map((c) => `${c.code} ${c.hours} ${c.grade}`).join(), "MATH 1151 5 B+,ANTHROP 3350 3 A");
  assert.equal(audit.needs.length, 1);
});

// The majors this planner started with. The tests use their own list, so they still pass in a copy with more majors.
const FOUR = [{ name: "computer science", short: "CSE", match: "comput" }, { name: "math", match: "\\bmath" }, { name: "physics", match: "physics" }, { name: "engineering", match: "engineering|welding|aviation" }];
const readMajor = (name, majors, page = load()) => {
  if (majors) page.REQUIREMENTS.majors = majors;
  const bytes = new TextEncoder().encode(pdf([[TOP, `${name} - ABC-BS - BS`, `# ${name}`, "MATH 1151 Calculus I (5 hours) remaining", ["MATH 1150 Precalculus (5 hours)", "Autumn '25", "B"]]]));
  return page.AUDIT_READER.read({ name: "audit.pdf", size: bytes.length, arrayBuffer: async () => bytes.buffer });
};

test("the majors in data/requirements.js decide which audits are accepted", async () => {
  for (const name of ["Computer and Information Science", "Mathematics", "Physics", "Engineering Physics", "Mechanical Engineering", "Welding Engineering", "Aviation"]) {
    assert.equal((await readMajor(name)).audit.program, name);
    assert.equal((await readMajor(name, FOUR)).audit.program, name);
  }
  const message = 'This planner covers computer science, math, physics and engineering majors. This audit is for Dance, so it can\'t be used here yet. The planner is open source, so anyone can add a major. See "Add Your Major" at github.com/HareIsDare/course-planner-friends.';
  await assert.rejects(readMajor("Dance", FOUR), { message });
  const more = [...FOUR, { name: "dance", match: "\\bdance" }];
  assert.equal((await readMajor("Dance", more)).audit.program, "Dance");
  await assert.rejects(readMajor("Aftermath Studies", more), { message: /covers computer science, math, physics, engineering and dance majors\. This audit is for Aftermath Studies,/ });
  // A major with no "match" goes by its name, and never lets every audit in.
  for (const match of [undefined, ""]) await assert.rejects(readMajor("History", [...FOUR, { name: "dance", match }]), { message: /for History/ });
});

test("a saved backup opens whatever its major is", async () => {
  const bytes = new TextEncoder().encode(JSON.stringify({ kind: "degree-planner-backup", audit: other({ program: "Dance", reader: 2 }) }));
  const { audit } = await load().AUDIT_READER.read({ name: "my-degree-plan.json", size: bytes.length, arrayBuffer: async () => bytes.buffer });
  assert.equal(audit.program, "Dance");
});

test("the lists in data/requirements.js are filled in right", () => {
  const { majors, majorSubjects, published } = load().REQUIREMENTS;
  for (const m of majors) {
    assert.ok(m.name && m.match, `"majors" needs a name and a match: ${JSON.stringify(m)}`);
    assert.doesNotThrow(() => new RegExp(m.match, "i"), `the match for ${m.name}`);
  }
  for (const s of majorSubjects) assert.match(s, /^[A-Z]{2,10}$/, "a subject code is all capital letters, like BUSFIN");
  assert.equal(new Set(majorSubjects).size, majorSubjects.length, "each subject is listed once");
  for (const p of published) for (const l of p.lists) {
    for (const words of [p.major, l.name, l.in ?? ""]) assert.doesNotThrow(() => new RegExp(words, "i"), `${p.major} ${l.name}`);
    for (const c of l.options) assert.match(c, /^[A-Z]{2,10} \d{4}(\.\d{1,2})?[A-Z]{0,2}$/, `a class in ${p.major}, ${l.name}`);
    for (const [subject, from, to] of l.ranges ?? []) assert.ok(/^[A-Z]{2,10}$/.test(subject) && from <= to, `a range in ${p.major}, ${l.name}`);
  }
});

test("the made-up Business audit works once Business is added", async () => {
  const bytes = new Uint8Array(auditPdf(await readFile(join(REPO, "docs/business-audit.txt"), "utf8")));
  const file = { name: "audit.pdf", size: bytes.length, arrayBuffer: async () => bytes.buffer };
  const page = load();
  page.REQUIREMENTS.majors = FOUR;
  await assert.rejects(page.AUDIT_READER.read(file), { message: /for Business Administration/ });
  page.REQUIREMENTS.majors = [...FOUR, { name: "business", match: "\\bbusiness" }];
  page.REQUIREMENTS.published = [{ major: "^Business", lists: [{ in: "Finance", name: "Finance Elective", hours: 3, options: ["BUSFIN 4224", "BUSFIN 4225"] }] }];
  const { audit, facts } = await page.AUDIT_READER.read(file);
  const count = (status) => audit.courses.filter((c) => c.status === status).length;
  assert.deepEqual([count("done"), count("in-progress"), facts.open.got], [facts.taken.courses, facts.now.courses, facts.open.want]);
  const { left } = build(page, audit);
  assert.ok(left.some((r) => r.options.join() === "BUSOBA 3230"));
  assert.equal(left.find((r) => r.name === "Finance Electives").options.join(), "BUSFIN 4224,BUSFIN 4225");
});
