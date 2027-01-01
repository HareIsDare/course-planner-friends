#!/usr/bin/env node
// Refreshes the planner's data files. The "Refresh data" workflow runs this every day.
// It needs Node 20 or newer and nothing else: no packages, no keys and no local files.
//
//   node scripts/refresh-data.mjs            refresh everything
//   node scripts/refresh-data.mjs --force    also accept a big drop in classes or seats
//   node scripts/refresh-data.mjs --term 1272
//
// Where the data comes from, all public:
//   content.osu.edu         classes, times and teachers (the data behind classes.osu.edu)
//   www.asc.ohio-state.edu  seats for each section, rebuilt once a day
//   Finder on GitHub        past grades, and which Rate My Professors page belongs to each teacher
//
// New data is checked before it replaces the old. A semester that looks wrong keeps its old data,
// and the script exits with an error so the run shows up as failed.
// A class that OSU hasn't finished filling in keeps its last good copy, or is left out until it's ready.

import { createHash, X509Certificate } from "node:crypto";
import { appendFile, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import { dirname, join } from "node:path";
import tls from "node:tls";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";

const SOURCES = {
  classes: "https://content.osu.edu/v2/classes",
  seats: "https://www.asc.ohio-state.edu/barrett.3/schedule",
  finder: "https://raw.githubusercontent.com/EnesYilmazcode/Finder/main/data",
};
const AGENT = "course-planner-data-refresh/1.0";

// The smallest a new semester can be before the planner switches to it. OSU posts semesters in pieces.
// These are about half of what 2026 had: 234 courses in Summer, 726 in Autumn.
const FLOOR = {
  summer: { courses: 100, sections: 250, majorCourses: 40, seatShare: 0.5 },
  regular: { courses: 350, sections: 1500, majorCourses: 250, seatShare: 0.5 },
};
// The most one day can take away from a semester the planner already has.
const DROP = { courses: 0.1, sections: 0.15, seatShare: 0.15, taken: 0.3, subjectSeats: 0.3, subjectTaken: 0.5, timed: 0.3, prereqs: 0.3 };
const STALE_SEATS_DAYS = 14;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const byCode = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const sum = (list) => list.reduce((n, x) => n + x, 0);

// ---------- Requests ----------

const extraCerts = [];

function requestOnce(url, { insecure = false } = {}) {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith("http:") ? http : https;
    const options = { headers: { "user-agent": AGENT, accept: "application/json, text/plain, */*", "accept-encoding": "gzip" } };
    if (extraCerts.length) options.ca = [...tls.rootCertificates, ...extraCerts];
    const req = lib.get(url, options, (res) => {
      const parts = [];
      res.on("data", (d) => parts.push(d));
      res.on("error", reject);
      res.on("end", () => {
        try {
          const raw = Buffer.concat(parts);
          resolve({ status: res.statusCode, headers: res.headers, body: res.headers["content-encoding"] === "gzip" ? gunzipSync(raw) : raw });
        } catch (e) { reject(e); }
      });
    });
    req.setTimeout(45000, () => req.destroy(new Error("timed out")));
    req.on("error", reject);
  });
}

// OSU's servers have at times left out the middle certificate that links them to a trusted root.
// Browsers fetch the missing one on their own and Node doesn't, so this does the same.
// A certificate is only used when it signs the one below it and leads to a root Node already trusts.
export async function findMissingCerts(host, port = 443) {
  const leaf = await new Promise((resolve, reject) => {
    // Nothing is sent or read here. This only looks at which certificate the server shows.
    const socket = tls.connect({ host, port, servername: host, rejectUnauthorized: false }, () => {
      const raw = socket.getPeerCertificate().raw;
      socket.destroy();
      if (raw) resolve(new X509Certificate(raw)); else reject(new Error("no certificate"));
    });
    socket.setTimeout(20000, () => socket.destroy(new Error("timed out")));
    socket.on("error", reject);
  });
  const roots = tls.rootCertificates.map((pem) => new X509Certificate(pem));
  const signs = (parent, child) => parent.ca && child.checkIssued(parent) && child.verify(parent.publicKey);
  const found = [];
  let cert = leaf;
  for (let step = 0; step < 4; step++) {
    if (roots.some((root) => signs(root, cert))) return found.map((c) => c.toString());
    const url = /CA Issuers - URI:(http:\S+)/.exec(cert.infoAccess ?? "")?.[1];
    if (!url) break;
    const next = new X509Certificate((await requestOnce(url)).body);
    if (!signs(next, cert)) break;
    found.push(next);
    cert = next;
  }
  throw new Error(`${host} has a certificate that doesn't lead to a trusted root`);
}

const lastCall = new Map();
const repaired = new Set();
let calls = 0;

// One request at a time, with a pause between requests to the same site.
async function get(url, { missingOk = false, pause = 250, tries = 4, wait = 2000 } = {}) {
  const host = new URL(url).host;
  let problem;
  for (let attempt = 0; attempt < tries; attempt++) {
    if (attempt) await sleep(wait * 2 ** (attempt - 1));
    await sleep(Math.max(0, (lastCall.get(host) ?? 0) + pause - Date.now()));
    calls++;
    try {
      const res = await requestOnce(url);
      lastCall.set(host, Date.now());
      if (res.status === 200) return res.body.toString("utf8");
      if (res.status === 404 && missingOk) return null;
      problem = `answered ${res.status}`;
      if (res.status >= 400 && res.status < 500 && ![403, 408, 425, 429].includes(res.status)) break;
      const after = Number(res.headers["retry-after"]);
      if (after > 0) await sleep(Math.min(after, 60) * 1000);
    } catch (e) {
      lastCall.set(host, Date.now());
      problem = e.code ?? e.message;
      if (/UNABLE_TO_(VERIFY_LEAF_SIGNATURE|GET_ISSUER_CERT)/.test(e.code ?? "") && !repaired.has(host)) {
        repaired.add(host);
        try { extraCerts.push(...await findMissingCerts(new URL(url).hostname, new URL(url).port || 443)); } catch (e2) { problem = e2.message; }
      }
    }
  }
  throw new Error(`${url} ${problem}`);
}

async function getJson(url, options) {
  const text = await get(url, options);
  if (text === null) return null;
  try { return JSON.parse(text); } catch { throw new Error(`${url} sent something that isn't JSON`); }
}

// ---------- Semesters ----------

const SEASONS = { 2: "Spring", 4: "Summer", 8: "Autumn" };
export const termName = (code) => `${SEASONS[code[3]]} 20${code.slice(1, 3)}`;
export function currentTerm(now) {
  const [year, month] = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit" }).format(now).split("-").map(Number);
  return `1${String(year % 100).padStart(2, "0")}${month <= 4 ? 2 : month <= 7 ? 4 : 8}`;
}
// Students can still change their classes until the fourth Friday, so a semester that just started stays until then.
const DROP_ENDS = { 2: "02-07", 4: "06-06", 8: "09-20" };
export function stillOpen(code, now) {
  const [year, month, day] = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now).split("-");
  return code === currentTerm(now) && code.slice(1, 3) === year.slice(2) && `${month}-${day}` <= DROP_ENDS[code[3]];
}
export function nextTerms(code, count) {
  const list = [];
  let year = Number(code.slice(1, 3));
  let digit = code[3];
  while (list.length < count) {
    if (digit === "8") { digit = "2"; year = (year + 1) % 100; } else digit = digit === "2" ? "4" : "8";
    list.push(`1${String(year).padStart(2, "0")}${digit}`);
  }
  return list;
}

// OSU's list of semesters goes down on its own at times. Class search then still works, and it returns
// nothing for a semester that isn't posted, so the list can be worked out by asking about each one.
async function postedTerms(src, now, log) {
  try {
    const rows = (await getJson(`${src.classes}/searchableTermsV2`, src.http))?.data?.data;
    const terms = (Array.isArray(rows) ? rows : []).map((t) => String(t?.strm ?? "")).filter((t) => /^1\d\d[248]$/.test(t));
    if (terms.length) return [...new Set(terms)].sort();
    throw new Error("OSU's list of semesters came back empty");
  } catch (e) {
    log(`${e.message}. Asking class search about each semester instead.`);
  }
  const now0 = currentTerm(now);
  const terms = [];
  for (const term of [now0, ...nextTerms(now0, 4)]) {
    const data = (await getJson(`${src.classes}/search?q=&subject=math&campus=col&term=${term}&p=1&sort=catalogNumber`, src.http))?.data;
    if (!Number.isInteger(data?.totalItems)) throw new Error(`Class search sent no totals for ${termName(term)}`);
    if (data.totalItems > 0) terms.push(term);
  }
  if (!terms.length) throw new Error("Class search has no classes for this semester or the next four");
  return terms;
}

// ---------- Classes and seats ----------

async function search(src, query, term) {
  const rows = [];
  for (let page = 1, pages = 1; page <= pages; page++) {
    const url = `${src.classes}/search?${query}&campus=col&term=${term}&p=${page}&sort=catalogNumber`;
    const data = (await getJson(url, src.http))?.data;
    if (!data || !Array.isArray(data.courses) || !Number.isInteger(data.totalPages)) throw new Error(`${url} sent an unexpected shape`);
    rows.push(...data.courses);
    pages = data.totalPages;
    if (pages > 50) throw new Error(`${url} matched far too many classes`);
  }
  return rows;
}

const SEAT_LINE = /^\s*[A-Z]+\s+\S+\s+(?:\(?[A-Z]{3}\)?\s+)?(?<id>\d{4,5})\s+(?<kind>[A-Z])\b\s*(?<auto>\([\s\d]+\))?.*?\s(?<taken>\d+)\/\s*(?<limit>\d+)\s*(?:\+\s*(?<wait>\d+))?/;
const SECTION_LINE = /^\s*[A-Z]+\s+\S+\s+(?:\(?[A-Z]{3}\)?\s+)?\d{4,5}\s+[A-Z]\b/;

export function parseSeats(text, subject, term) {
  const header = /^\s*(\S+)\s+(\d{4})\s.*updated:\s*(\S+)/.exec(text);
  if (!header || header[1] !== subject || header[2] !== term) throw new Error(`The seat list for ${subject} ${term} doesn't start the way it should`);
  const seats = new Map();
  let missed = 0;
  // OSU puts a blank line between groups of sections that go together. When a group has
  // one lecture and no other pairing is given, its labs and recitations belong to it.
  let lectures = [];
  let extras = [];
  for (const line of [...text.split(/\r?\n/), ""]) {
    if (!line.trim()) {
      if (lectures.length === 1) for (const id of extras) seats.get(id).auto = [lectures[0]];
      lectures = [];
      extras = [];
      continue;
    }
    const m = SEAT_LINE.exec(line)?.groups;
    if (!m) { if (SECTION_LINE.test(line)) missed++; continue; }
    const auto = m.auto?.match(/\d+/g) ?? [];
    seats.set(m.id, { taken: Number(m.taken), limit: Number(m.limit), wait: Number(m.wait ?? 0), auto });
    if (m.kind === "L") lectures.push(m.id);
    else if ("BR".includes(m.kind) && !auto.length) extras.push(m.id);
  }
  if (missed > 3 && missed > seats.size * 0.1) throw new Error(`The seat list for ${subject} ${term} has a new layout`);
  return { seats, updated: header[3] };
}

const DAYS = [["monday", "M"], ["tuesday", "T"], ["wednesday", "W"], ["thursday", "R"], ["friday", "F"], ["saturday", "S"], ["sunday", "U"]];
function makeSection(x, seat) {
  const meetings = (x.meetings ?? []).map((m) => ({
    days: DAYS.filter(([day]) => m[day]).map((d) => d[1]).join(""),
    start: m.startTime, end: m.endTime, place: m.buildingDescription, from: m.startDate, to: m.endDate,
  }));
  const teachers = [...new Set((x.meetings ?? []).flatMap((m) => m.instructors ?? []).map((i) => i.displayName).filter(Boolean))];
  return {
    id: String(x.classNumber), type: x.component, mode: x.instructionMode, session: x.sessionDescription,
    seats: seat ? [seat.taken, seat.limit, seat.wait] : null, auto: seat?.auto ?? [], teachers, meetings,
  };
}
function makeCourse(c) {
  const text = (c.description ?? "").replace(/\s+/g, " ");
  const at = text.search(/Prereq(?: or concur)?:/i);
  return {
    title: c.title, min: c.minUnits, max: c.maxUnits,
    about: (at < 0 ? text : text.slice(0, at)).trim(), prereq: at < 0 ? "" : text.slice(at).trim(),
    themes: [], ge: [], sections: [],
  };
}
const sorted = (map) => Object.fromEntries([...map].filter(([, c]) => c.sections.length).sort((a, b) => byCode(a[0], b[0])));

// Everything the planner keeps for one semester: the main list, and one list for each major subject.
async function fetchTerm(src, REQ, term) {
  const lists = new Map();
  let updated = null;
  const seatsFor = async (subject) => {
    if (!lists.has(subject)) {
      const text = await get(`${src.seats}/${subject}/${term}.txt`, { ...src.http, missingOk: true });
      const list = text === null ? { seats: new Map() } : parseSeats(text, subject, term);
      updated = list.updated ?? updated;
      lists.set(subject, list.seats);
    }
    return lists.get(subject);
  };
  const add = async (courses, seen, c, sections, skip) => {
    const key = `${c.subject} ${c.catalogNumber}`;
    if (!courses.has(key)) courses.set(key, makeCourse(c));
    const seats = await seatsFor(c.subject);
    for (const x of sections ?? []) {
      const id = String(x.classNumber);
      if (seen.has(`${key}|${id}`) || skip?.(x)) continue;
      seen.add(`${key}|${id}`);
      // 0/0 means the department has shut the section.
      if (seats.get(id)?.limit === 0) continue;
      courses.get(key).sections.push(makeSection(x, seats.get(id)));
    }
    return courses.get(key);
  };

  const batches = [];
  for (const s of REQ.fetchSubjects) batches.push({ query: `q=&subject=${s.toLowerCase()}&academic-career=ugrd`, match: /^[2-5]\d{3}/ });
  const wanted = [...new Set([...REQ.requirements, ...(REQ.otherMajors ?? [])].flatMap((r) => r.options ?? []))];
  for (const code of wanted) {
    const [s, n] = code.split(" ");
    if (!REQ.fetchSubjects.includes(s)) batches.push({ query: `q=${n}&subject=${s.toLowerCase()}`, match: new RegExp(`^${n.replace(/\./g, "\\.")}(\\.\\d+)?$`, "i") });
  }
  for (const theme of REQ.themes) batches.push({ query: `q=&gen-categories=${encodeURIComponent(theme)}`, match: /./, theme });
  for (const g of REQ.foundations) batches.push({ query: `q=&academic-career=ugrd&gen-categories=${encodeURIComponent(g.category)}`, match: /\d(?!.*[HE]$)/i, ge: g.id });

  const courses = new Map();
  const seen = new Set();
  for (const b of batches) {
    for (const row of await search(src, b.query, term)) {
      if (!b.match.test(row.course.catalogNumber)) continue;
      const entry = await add(courses, seen, row.course, row.sections);
      if (b.ge && !entry.ge.includes(b.ge)) entry.ge.push(b.ge);
      if (b.theme && !entry.themes.includes(b.theme)) entry.themes.push(b.theme);
    }
  }

  const subjects = {};
  for (const name of REQ.majorSubjects) {
    const list = new Map();
    const had = new Set();
    for (const row of await search(src, `q=&subject=${name.toLowerCase()}&academic-career=ugrd`, term)) {
      if (row.course.subject !== name || !/^[1-5]\d{3}/.test(row.course.catalogNumber)) continue;
      await add(list, had, row.course, row.sections, (x) => x.component === "Independent Study");
    }
    const kept = sorted(list);
    if (Object.keys(kept).length) subjects[name] = kept;
  }
  return { name: termName(term), seatsUpdated: updated, courses: sorted(courses), subjects };
}

// ---------- Checks ----------

export function measure(t) {
  const main = Object.values(t.courses);
  const all = [...main, ...Object.values(t.subjects).flatMap((s) => Object.values(s))].flatMap((c) => c.sections);
  const withSeats = all.filter((s) => s.seats);
  return {
    courses: main.length,
    sections: sum(main.map((c) => c.sections.length)),
    majorCourses: sum(Object.values(t.subjects).map((s) => Object.keys(s).length)),
    seatShare: all.length ? withSeats.length / all.length : 0,
    taken: sum(withSeats.map((s) => s.seats[0])),
    timed: all.filter((s) => s.meetings.some((m) => m.start)).length,
    prereqs: main.filter((c) => c.prereq).length,
  };
}
const groups = (t) => {
  const out = Object.fromEntries(Object.entries(t.subjects).map(([s, list]) => [s, Object.keys(list).length]));
  for (const c of Object.values(t.courses)) for (const g of [...c.ge, ...c.themes]) out[g] = (out[g] ?? 0) + 1;
  return out;
};

// Seats come from one list for each subject, so one bad list can hide inside good totals.
const seatLists = (t) => {
  const out = {};
  for (const [code, c] of [...Object.entries(t.courses), ...Object.values(t.subjects).flatMap((s) => Object.entries(s))]) {
    const x = (out[code.split(" ")[0]] ??= { sections: 0, listed: 0, taken: 0 });
    for (const s of c.sections) { x.sections++; if (s.seats) { x.listed++; x.taken += s.seats[0]; } }
  }
  return out;
};

// A new semester only has to be big enough. One the planner already has can't lose much in a day.
export function tooSmall(t) {
  const m = measure(t);
  const floor = /Summer/.test(t.name) ? FLOOR.summer : FLOOR.regular;
  return Object.keys(floor).filter((k) => m[k] < floor[k]).map((k) => `${k} is ${Math.round(m[k] * 100) / 100}, under ${floor[k]}`);
}
// OSU can list a new class before its title and hours are filled in. A class worth 0 hours is fine.
const unfinished = (c) => !c.title || !Number.isFinite(c.min) || !Number.isFinite(c.max) || !c.sections.length || c.sections.some((s) => !/^\d+$/.test(s.id) || !s.type);
// Swaps each unfinished class for its last good copy, or leaves it out when there isn't one.
export function setAside(old, t) {
  const kept = new Set();
  const left = new Set();
  const lists = [[t.courses, old?.courses], ...Object.entries(t.subjects).map(([s, list]) => [list, old?.subjects[s]])];
  for (const [list, before] of lists) for (const [code, c] of Object.entries(list)) {
    if (!unfinished(c)) continue;
    const good = before?.[code];
    if (good && !unfinished(good)) { list[code] = good; kept.add(code); } else { delete list[code]; left.add(code); }
  }
  for (const [s, list] of Object.entries(t.subjects)) if (!Object.keys(list).length) delete t.subjects[s];
  return { kept: [...kept].sort(byCode), left: [...left].sort(byCode) };
}
export function suspicious(old, t) {
  const a = measure(old);
  const b = measure(t);
  const out = [];
  for (const k of ["courses", "sections", "majorCourses"]) {
    const most = DROP[k] ?? DROP.courses;
    if (b[k] < a[k] * (1 - most)) out.push(`${k} fell from ${a[k]} to ${b[k]}`);
  }
  if (b.timed < a.timed * (1 - DROP.timed)) out.push(`sections with class times fell from ${a.timed} to ${b.timed}`);
  if (b.prereqs < a.prereqs * (1 - DROP.prereqs)) out.push(`classes with prereqs fell from ${a.prereqs} to ${b.prereqs}`);
  if (b.seatShare < a.seatShare - DROP.seatShare) out.push(`sections with seat counts fell from ${Math.round(a.seatShare * 100)}% to ${Math.round(b.seatShare * 100)}%`);
  if (b.taken < a.taken * (1 - DROP.taken)) out.push(`seats taken fell from ${a.taken} to ${b.taken}`);
  const now = groups(t);
  for (const [g, n] of Object.entries(groups(old))) if (n >= 5 && (now[g] ?? 0) < n / 2) out.push(`${g} fell from ${n} classes to ${now[g] ?? 0}`);
  const seats = seatLists(t);
  for (const [s, x] of Object.entries(seatLists(old))) {
    const y = seats[s];
    if (!y?.sections || x.sections < 20) continue;
    if (y.listed / y.sections < x.listed / x.sections - DROP.subjectSeats) out.push(`${s} sections with seat counts fell from ${x.listed} of ${x.sections} to ${y.listed} of ${y.sections}`);
    else if (x.taken >= 100 && y.taken < x.taken * (1 - DROP.subjectTaken)) out.push(`${s} seats taken fell from ${x.taken} to ${y.taken}`);
  }
  const bad = [...Object.values(t.courses), ...Object.values(t.subjects).flatMap((s) => Object.values(s))]
    .filter((c) => unfinished(c) || !(c.max > 0)).length;
  if (bad > 5) out.push(`${bad} classes are missing a title, hours or class number`);
  return out;
}

// ---------- Past grades, from Finder ----------

const nameKey = (name) => name.toLowerCase().replace(/[^\p{L}\p{N}_\s]/gu, "").trim().replace(/\s+/g, " ");
function keyEnds(key) {
  const w = key.split(" ").filter((x) => !/^(jr|sr|ii|iii|iv)$/.test(x));
  return w.length < 2 ? "" : `${w[0]} ${w.at(-1)}`;
}

async function buildGrades(src, terms) {
  const want = new Map();
  for (const t of Object.values(terms)) for (const [code, c] of Object.entries(t.courses)) {
    if (!want.has(code)) want.set(code, new Set());
    for (const s of c.sections) s.teachers.forEach((n) => want.get(code).add(n));
  }
  const index = await getJson(`${src.finder}/grades.json`, src.http);
  if (!index?.instructors || !/^1\d\d[248]$/.test(index.firstTerm) || !/^1\d\d[248]$/.test(index.lastTerm)) throw new Error("Finder's grade list has a new shape");
  const ends = new Map();
  for (const key of Object.keys(index.instructors)) {
    const e = keyEnds(key);
    if (e) ends.set(e, [...(ends.get(e) ?? []), key]);
  }
  const courses = {};
  const codes = [...want.keys()].sort(byCode);
  for (const subject of new Set(codes.map((c) => c.split(" ")[0]))) {
    // A missing subject just has no records.
    const records = (await getJson(`${src.finder}/grades/${subject}.json`, { ...src.http, missingOk: true }))?.instructors;
    if (!records) continue;
    const all = new Map();
    for (const person of Object.values(records)) for (const [code, row] of Object.entries(person)) {
      if (!want.has(code)) continue;
      if (row.counts?.length !== 11 || !row.counts.every((n) => Number.isInteger(n) && n >= 0)) throw new Error(`Finder's grade format changed at ${code}`);
      if (!all.has(code)) all.set(code, Array(11).fill(0));
      row.counts.forEach((n, i) => { all.get(code)[i] += n; });
    }
    for (const code of codes.filter((c) => c.startsWith(`${subject} `))) {
      if (sum(all.get(code) ?? []) < 10) continue;
      const who = {};
      for (const n of [...want.get(code)].sort(byCode)) {
        // Match the full name, or first and last name when only one person at OSU has them.
        let key = nameKey(n);
        if (!Object.hasOwn(index.instructors, key)) { const same = ends.get(keyEnds(key)) ?? []; key = same.length === 1 ? same[0] : ""; }
        const row = Object.hasOwn(records, key) ? records[key][code] : null;
        if (row && sum(row.counts) >= 10) who[n] = { counts: row.counts, classes: row.sections, shared: row.coTaught };
      }
      courses[code] = { all: all.get(code), who };
    }
  }
  if (Object.keys(courses).length < 100) throw new Error("Too few past grades came back");
  return { from: termName(index.firstTerm), to: termName(index.lastTerm), courses };
}

// ---------- Rate My Professors page numbers, matched with Finder's teacher list ----------

// Checked by hand on December 15, 2026, because the names differ or the page has no reviews yet.
const CHECKED = {
  "Ali Alilooee": 2724468, "Dave Ogle": 2332985, "Lin Chiu": 2624647, "Shaileshh Bojja Venkatakrishnan": 2792587,
  "Sara Kay Court": 2733872, "Simon Zhang": 2325059,
};
function nameEnds(name) {
  const w = name.toLowerCase().replace(/[.,'`’-]/g, "").trim().split(/\s+/).filter((x) => !/^(jr|sr|ii|iii|iv|v)$/.test(x));
  return w.length < 2 ? null : [w[0], w.at(-1)];
}
// "Tim" can be "Timothy", but two letters or a shared initial isn't enough.
function sameFirst(a, b) {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return a === b || (short.length >= 3 && long.startsWith(short));
}
// Did students rate this person for this class? They type names like "CSE2421", "CS 2421" or just "2421".
function ratedFor(codes, course) {
  const [subject, number] = course.split(" ");
  const numbers = [number, number.split(".")[0], number.replace(/\./g, "")];
  let mine = false;
  let bare = false;
  let other = false;
  for (const text of codes) {
    const m = /^([A-Z]*)(\d+[A-Z]*)$/.exec(text);
    if (!m || !numbers.includes(m[2])) continue;
    if (!m[1]) bare = true;
    else if (m[1].length >= 2 && (subject.startsWith(m[1]) || m[1].startsWith(subject))) mine = true;
    else other = true;
  }
  return mine || (bare && !other);
}

async function buildRatings(src, terms) {
  const teaches = new Map();
  for (const t of Object.values(terms)) for (const [code, c] of Object.entries(t.courses)) for (const s of c.sections) for (const n of s.teachers) {
    if (!teaches.has(n)) teaches.set(n, new Set());
    teaches.get(n).add(code);
  }
  const people = (await getJson(`${src.finder}/ratings.json`, src.http))?.professors;
  const rated = (await getJson(`${src.finder}/ratings-courses.json`, src.http))?.professors;
  if (!Array.isArray(people) || people.length < 1000 || !rated) throw new Error("Too few teachers came back from Finder");
  const byId = new Map(people.map((p) => [String(p.legacyId), p]));
  const byLast = new Map();
  for (const p of people) {
    const e = nameEnds(`${p.firstName} ${p.lastName}`);
    if (e) byLast.set(e[1], [...(byLast.get(e[1]) ?? []), { id: String(p.legacyId), first: e[0], department: p.department ?? "" }]);
  }
  const codesOf = (id) => Object.keys(rated[id] ?? {}).map((c) => c.toUpperCase().replace(/[^A-Z0-9]/g, ""));

  // First pass: pages where students rated a class this teacher has.
  const found = new Map();
  const maybe = new Map();
  const departments = {};
  for (const [name, classes] of teaches) {
    let options;
    if (Object.hasOwn(CHECKED, name)) {
      const id = String(CHECKED[name]);
      options = [{ id, department: byId.get(id)?.department ?? "" }];
    } else {
      const e = nameEnds(name);
      const same = (e && byLast.get(e[1])) ?? [];
      options = same.filter((o) => o.first === e[0]);
      if (!options.length) options = same.filter((o) => sameFirst(o.first, e[0]));
    }
    const hits = options.map((page) => ({ page, sure: [...classes].filter((c) => ratedFor(codesOf(page.id), c)).sort(byCode) })).filter((x) => x.sure.length);
    if (hits.length === 1) {
      const [{ page, sure }] = hits;
      found.set(name, { id: Number(page.id), sure, department: page.department });
      for (const c of sure) { const d = (departments[c.split(" ")[0]] ??= {}); d[page.department] = (d[page.department] ?? 0) + 1; }
    } else if (!hits.length && options.length === 1) maybe.set(name, { id: Number(options[0].id), sure: [], department: options[0].department });
  }

  // Second pass: one person with that name, in a department that matches the subject.
  const out = {};
  for (const name of [...teaches.keys()].sort(byCode)) {
    const page = found.get(name) ?? maybe.get(name);
    if (!page) continue;
    const codes = codesOf(String(page.id));
    const likely = [...new Set([...teaches.get(name)].map((c) => c.split(" ")[0]))].sort(byCode).filter((s) =>
      Object.hasOwn(CHECKED, name) || page.sure.some((c) => c.startsWith(`${s} `)) || (departments[s]?.[page.department] ?? 0) >= 2 || codes.some((c) => c.startsWith(s) && /^\d/.test(c.slice(s.length))));
    if (likely.length) out[name] = { id: page.id, sure: page.sure, likely };
  }
  if (Object.keys(out).length < 100) throw new Error("Too few teachers matched");
  return out;
}

// ---------- Files ----------

const PREFIX = { classes: "window.CLASSES = ", grades: "window.PAST_GRADES = ", ratings: "window.RATINGS = ", requirements: "window.REQUIREMENTS = ", subject: "(window.SUBJECTS ??= []).push(" };
export function readData(text, prefix) {
  const at = text.indexOf(prefix);
  if (at < 0) throw new Error(`A data file doesn't have "${prefix.trim()}" in it`);
  return JSON.parse(text.slice(at + prefix.length).trim().replace(/\)?;$/, ""));
}
const hash = (text) => createHash("sha256").update(text).digest("hex").slice(0, 10);

// One class on each line, so a day's changes are easy to read on GitHub and cheap for git to store.
const courseLines = (courses) => `{\n${Object.entries(courses).map(([k, c]) => `${JSON.stringify(k)}:${JSON.stringify(c)}`).join(",\n")}\n}`;
function classesFile(fetched, stamp, terms) {
  const body = Object.entries(terms).map(([code, t]) => `${JSON.stringify(code)}:{"name":${JSON.stringify(t.name)},"seatsUpdated":${JSON.stringify(t.seatsUpdated)},"courses":${courseLines(t.courses)}}`);
  return `${PREFIX.classes}{"fetched":${JSON.stringify(fetched)},"stamp":${JSON.stringify(stamp)},"terms":{${body.join(",\n")}}};\n`;
}
const subjectFile = (name, terms) => `${PREFIX.subject}{"subject":${JSON.stringify(name)},"terms":{${Object.entries(terms).map(([code, list]) => `${JSON.stringify(code)}:${courseLines(list)}`).join(",\n")}}});\n`;
const GRADES_NOTE = "// Ohio State public records (request 27-0272), prepared by Finder: https://github.com/EnesYilmazcode/Finder\n// Counts are in this order: A, A-, B+, B, B-, C+, C, C-, D+, D, E.\n";
const RATINGS_NOTE = "// Page numbers for teachers on Rate My Professors. Scores and reviews are never copied.\n// sure: classes students rated this teacher for. likely: subjects where the name and department match.\n";
const gradesFile = (g) => `${GRADES_NOTE}${PREFIX.grades}{"from":${JSON.stringify(g.from)},"to":${JSON.stringify(g.to)},"courses":${courseLines(g.courses)}};\n`;
const ratingsFile = (r) => `${RATINGS_NOTE}${PREFIX.ratings}${courseLines(r)};\n`;

async function save(path, text) {
  await writeFile(`${path}.new`, text);
  await rename(`${path}.new`, path);
}

async function readOld(root) {
  const main = readData(await readFile(join(root, "data/classes.js"), "utf8"), PREFIX.classes);
  const terms = Object.fromEntries(Object.entries(main.terms).map(([code, t]) => [code, { ...t, subjects: {} }]));
  for (const file of await readdir(join(root, "data/subjects"))) {
    if (!file.endsWith(".js")) continue;
    const s = readData(await readFile(join(root, "data/subjects", file), "utf8"), PREFIX.subject);
    for (const [code, list] of Object.entries(s.terms)) if (terms[code]) terms[code].subjects[s.subject] = list;
  }
  return { fetched: main.fetched, terms };
}

// The page asks for data/classes.js?v=<hash>, so a browser can't keep showing an old copy.
async function stampPage(root) {
  const path = join(root, "index.html");
  const page = await readFile(path, "utf8");
  let next = page;
  for (const name of ["classes", "ratings", "grades"]) {
    const v = hash(await readFile(join(root, `data/${name}.js`), "utf8"));
    const tag = new RegExp(`(src="data/${name}\\.js)(?:\\?v=[^"]*)?"`);
    if (!tag.test(next)) throw new Error(`index.html doesn't load data/${name}.js`);
    next = next.replace(tag, `$1?v=${v}"`);
  }
  if (next !== page) await save(path, next);
}

// ---------- The refresh ----------

function seatDate(text) {
  const time = Date.parse(`${(text ?? "").replace(/-/g, " ")} UTC`);
  return Number.isNaN(time) ? null : time;
}

export async function refresh({ root, src = SOURCES, now = new Date(), only = null, force = false, log = console.log, note = log }) {
  // Problems never stop good data from being saved, but they do make the run fail so someone looks.
  const problems = [];
  const REQ = readData(await readFile(join(root, "data/requirements.js"), "utf8"), PREFIX.requirements);
  const old = await readOld(root);
  const current = currentTerm(now);

  let posted;
  try { posted = only ?? await postedTerms(src, now, log); } catch (e) { return { changed: false, problems: [`Couldn't tell which semesters are posted: ${e.message}`] }; }
  log(`Posted semesters: ${posted.map(termName).join(", ")}`);

  const terms = {};
  const take = async (code) => {
    const had = old.terms[code];
    let why;
    try {
      const t = await fetchTerm(src, REQ, code);
      const m = measure(t);
      log(`${t.name}: ${m.courses} courses, ${m.sections} sections, ${m.majorCourses} courses for other majors, seats for ${Math.round(m.seatShare * 100)}%, seat list from ${t.seatsUpdated}`);
      // Too many unfinished classes means something bigger is wrong, so this check comes before they're set aside.
      why = had && !force ? suspicious(had, t) : [];
      if (!why.length) {
        const { kept, left } = setAside(had, t);
        if (kept.length) log(`${t.name}: OSU is missing details for ${kept.join(", ")}, so the last good copy was kept`);
        if (left.length) log(`${t.name}: OSU is missing details for ${left.join(", ")}, so it was left out`);
        const small = had || only ? [] : tooSmall(t);
        if (small.length) { log(`${t.name} isn't ready yet: ${small.join("; ")}`); return; }
        const age = (now - seatDate(t.seatsUpdated)) / 86400000;
        if (code >= current && !(age < STALE_SEATS_DAYS)) problems.push(`The seat list for ${t.name} was last updated ${t.seatsUpdated}`);
        terms[code] = t;
        return;
      }
    } catch (e) { why = [e.message]; }
    problems.push(`${termName(code)} ${had ? "kept its old data" : "was left out"}: ${why.join("; ")}`);
    if (had) terms[code] = had;
  };

  // The planner is for signing up, so it shows the semesters after this one, or this one until the next is ready.
  // This one also stays while its classes can still be changed.
  const shown = (code) => code > current || (Boolean(old.terms[code]) && stillOpen(code, now));
  const ahead = only ?? posted.filter(shown);
  for (const code of ahead) await take(code);
  for (const code of Object.keys(old.terms)) if (shown(code) && !terms[code] && !only) {
    problems.push(`OSU no longer lists ${termName(code)}, so its old data was kept`);
    terms[code] = old.terms[code];
  }
  if (!Object.keys(terms).length) {
    const newest = (list) => list.filter((t) => t <= current).sort().at(-1);
    const latest = newest(posted);
    const had = newest(Object.keys(old.terms));
    // OSU's list can miss a semester for a day. That's no reason to go back to an older one.
    if (had && !(latest >= had)) problems.push(`OSU no longer lists ${termName(had)}, so its old data was kept`);
    else if (latest) await take(latest);
    if (!Object.keys(terms).length) Object.assign(terms, old.terms);
  }
  const codes = Object.keys(terms).sort();
  if (codes.at(-1) < current) problems.push(`The newest semester with data is ${termName(codes.at(-1))}, which is over`);

  const ordered = Object.fromEntries(codes.map((c) => [c, terms[c]]));
  const content = (list) => JSON.stringify(Object.keys(list).sort().map((c) => [c, list[c].name, list[c].courses, Object.entries(list[c].subjects).sort((a, b) => byCode(a[0], b[0]))]));
  const changed = [];
  if (content(ordered) !== content(old.terms)) {
    const dir = join(root, "data/subjects");
    await mkdir(dir, { recursive: true });
    const files = {};
    for (const name of REQ.majorSubjects) {
      const byTerm = Object.fromEntries(codes.filter((c) => ordered[c].subjects[name]).map((c) => [c, ordered[c].subjects[name]]));
      files[`${name}.js`] = subjectFile(name, byTerm);
    }
    for (const [file, text] of Object.entries(files)) await save(join(dir, file), text);
    // Subjects with no classes keep an empty file, so the page can tell them from one that didn't load.
    for (const file of await readdir(dir)) if (file.endsWith(".js") && !files[file]) await rm(join(dir, file));
    // When any semester kept its old data, the page keeps the old date too.
    const fetched = codes.some((c) => ordered[c] === old.terms[c]) ? old.fetched : `${now.toISOString().slice(0, 19)}Z`;
    await save(join(root, "data/classes.js"), classesFile(fetched, hash(Object.values(files).join("")), ordered));
    changed.push("classes and seats");
  }

  for (const [what, build, file, prefix] of [["grades", buildGrades, gradesFile, PREFIX.grades], ["ratings", buildRatings, ratingsFile, PREFIX.ratings]]) {
    try {
      const path = join(root, `data/${what}.js`);
      const next = await build(src, ordered);
      const before = readData(await readFile(path, "utf8"), prefix);
      const size = (x) => Object.keys(x.courses ?? x).length;
      const sameTerms = codes.join() === Object.keys(old.terms).sort().join();
      if (sameTerms && !force && size(next) < size(before) * 0.8) throw new Error(`${what} fell from ${size(before)} to ${size(next)}`);
      log(`${what}: ${size(next)}`);
      if (JSON.stringify(next) !== JSON.stringify(before)) { await save(path, file(next)); changed.push(what); }
    } catch (e) { problems.push(`The ${what} kept their old data: ${e.message}`); }
  }
  if (changed.length) await stampPage(root);
  log(`${calls} requests`);
  // A misspelled subject brings back nothing and looks the same as one with no classes this time, so this only says so
  // and never fails the run. When OSU sent nothing new there's nothing to tell it by.
  const fresh = codes.some((c) => ordered[c] !== old.terms[c]);
  for (const name of fresh ? REQ.majorSubjects.filter((s) => !codes.some((c) => ordered[c].subjects[s])) : []) {
    note(`No classes came back for ${name}. It may be misspelled in "majorSubjects" in data/requirements.js, or OSU may have no ${name} classes right now.`);
  }
  return { changed: changed.length ? changed : false, problems };
}

// The workflow puts this after "Data: refresh " in the commit message, like "classes, seats and grades".
export function inWords(changed) {
  const parts = changed.flatMap((x) => x.split(" and "));
  return parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const only = args.includes("--term") ? args[args.indexOf("--term") + 1].split(",") : null;
  if (only && !only.every((t) => /^1\d\d[248]$/.test(t))) throw new Error("--term needs a code like 1272");
  const notes = [];
  const { changed, problems } = await refresh({ root: join(dirname(fileURLToPath(import.meta.url)), ".."), only, force: args.includes("--force"), note: (n) => notes.push(n) });
  console.log(changed ? `Updated: ${inWords(changed)}` : "Nothing changed.");
  if (changed && process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `changed=${inWords(changed)}\n`);
  for (const p of problems) console.log(process.env.GITHUB_ACTIONS ? `::error::${p}` : `PROBLEM: ${p}`);
  for (const n of notes) console.log(process.env.GITHUB_ACTIONS ? `::warning::${n}` : `CHECK THIS: ${n}`);
  if (problems.length) process.exitCode = 1;
}
