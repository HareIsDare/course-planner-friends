// Checks the audit reader and the plan with made-up students and classes. Nothing here goes online.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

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
