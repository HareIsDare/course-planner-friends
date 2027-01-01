#!/usr/bin/env node
// Turns a short text file into a made-up degree audit PDF, laid out like the ones OSU makes.
// It lets you test a major without using anyone's real audit. It needs Node 20 or newer and nothing else.
//
//   node scripts/make-audit.mjs docs/business-audit.txt business-audit.pdf
//
// Git skips every PDF in this project, so the file it makes can't be committed by accident.
//
// How the text file works. Each line starts with what it is:
//   // a note                      skipped
//   #program Name - CODE-BSBA - BSBA   the major, the way the top of an audit names it
//   #totals 2 6 | 1 3 | 9 27 | 0 0     classes and hours: taken, in progress, remaining, unmatched
//   #gpa 3.4                       can be left out
//   H New General Education        a big heading
//   C Courses: (9 remaining)       the count under a heading
//   0 Business Core (Courses: (4 remaining))           a requirement
//   1 BUSFIN 3220 Business Finance (3 hours) remaining   a line inside it. 2 is a line inside that, and so on.
//   1 ECON 2001.01 Microeconomics (3 hours) | Autumn '25 | B   a class that was taken: the class, the semester, the grade

import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const TOP = 760;
const BOTTOM = 50;
const TERM_AT = 455; // Where the semester and grade columns start. Words wrap before them.
const GRADE_AT = 523;

// Places every word on a page. Returns a list of pages, each a list of { x, y, size, text }.
function layOut(text) {
  const facts = {};
  const lines = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith("//")) continue;
    const fact = /^#(\w+)\s+(.*)$/.exec(line);
    if (fact) facts[fact[1]] = fact[2];
    else lines.push(line);
  }
  if (!facts.program) throw new Error("The text needs a line that starts with #program");
  const totals = (facts.totals ?? "").split("|").map((part) => part.trim().split(/\s+/).map(Number));
  if (totals.length !== 4 || !totals.every((t) => t.length === 2 && t.every(Number.isFinite))) throw new Error("The #totals line needs four pairs of numbers, like #totals 2 6 | 1 3 | 9 27 | 0 0");

  const pages = [[]];
  let y = TOP;
  const down = (gap) => { y -= gap; if (y < BOTTOM) { pages.push([]); y = TOP; } };
  const width = (word, size) => word.length * size * 0.5;
  function write(words, left, size, { on = pages.length - 1, smallCounts = false } = {}) {
    let x = left;
    for (const word of words.trim().split(/\s+/)) {
      // OSU prints counts like "(Courses: (3 remaining))" a little smaller.
      const s = smallCounts && /^\((Courses|Milestones):|^\(\d|^(taken|remaining|in|progress)\b/.test(word) ? 8 : size;
      if (left < TERM_AT && x + width(word, s) > TERM_AT - 15) { down(10.5); x = left + 14; on = pages.length - 1; }
      pages[on].push({ x, y, size: s, text: word });
      x += width(word, s) + 3;
    }
  }

  write("AUDIT REPORT", 40, 10);
  down(38);
  write("Made-Up Student", 40, 15);
  down(65);
  write(facts.program, 40, 9);
  down(39);
  const columns = [["Taken", 40], ["In Progress", 136], ["Remaining", 227], ["Unmatched", 322]];
  write("Courses", 40, 9);
  down(12.5);
  for (const [name, x] of columns) write(name, x, 9);
  down(10.6);
  columns.forEach(([, x], i) => write(`${totals[i][0]} ${totals[i][0] === 1 ? "course" : "courses"} (${totals[i][1]} hours)`, x, 9));
  down(26);
  if (facts.gpa) { write("CGPA", 392, 9); down(11); write(facts.gpa, 392, 9); }
  down(26);

  for (const line of lines) {
    if (line.startsWith("H ")) { down(16); write(line.slice(2), 44, 13); down(10.6); continue; }
    if (line.startsWith("C ")) { write(line.slice(2), 44, 8); down(15.5); continue; }
    const [, depth, rest] = /^(\d) (.+)$/.exec(line) ?? [];
    if (!rest) throw new Error(`This line doesn't start with //, #, H, C or a number: ${line}`);
    const [name, term, grade] = rest.split("|").map((part) => part.trim());
    const deep = Number(depth);
    const start = { y, page: pages.length - 1 };
    if (deep) write("–".repeat(deep * 2), 45, 9);
    write(name, deep ? 59 + deep * 6 : 45, 9, { smallCounts: true });
    // A long name can wrap, even onto a new page. The semester and grade stay beside its first line.
    const end = y;
    y = start.y;
    if (term) write(term, TERM_AT, 9, { on: start.page });
    if (grade) write(grade, GRADE_AT, 9, { on: start.page });
    y = end;
    down(15.5);
  }
  return pages;
}

// Writes the pages as a plain PDF. Letters are stored as numbers, with a table that turns them back, like OSU's.
export function auditPdf(text) {
  const objects = [];
  const add = (body) => objects.push(body);
  const stream = (body) => `<< /Length ${body.length} >>\nstream\n${body}\nendstream`;
  const letters = add(stream("/CIDInit /ProcSet findresource begin 12 dict begin begincmap\n1 begincodespacerange <0000> <FFFF> endcodespacerange\n1 beginbfrange\n<0000> <FFFF> <0000>\nendbfrange\nendcmap end end"));
  const font = add(`<< /Type /Font /Subtype /Type0 /BaseFont /Helvetica /Encoding /Identity-H /ToUnicode ${letters} 0 R >>`);
  const pages = layOut(text);
  const list = objects.length + 1 + pages.length * 2;
  const hex = (word) => [...word].map((c) => c.charCodeAt(0).toString(16).padStart(4, "0")).join("");
  const kids = pages.map((words) => {
    const content = add(stream(words.map((w) => `BT /F1 ${w.size} Tf 1 0 0 1 ${w.x.toFixed(1)} ${w.y.toFixed(1)} Tm <${hex(w.text)}> Tj ET`).join("\n")));
    return `${add(`<< /Type /Page /Parent ${list} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`)} 0 R`;
  });
  add(`<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${kids.length} >>`);
  const root = add(`<< /Type /Catalog /Pages ${list} 0 R >>`);

  let pdf = "%PDF-1.4\n";
  const starts = objects.map((body, i) => { const at = pdf.length; pdf += `${i + 1} 0 obj\n${body}\nendobj\n`; return at; });
  const table = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${starts.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("")}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${root} 0 R >>\nstartxref\n${table}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [from, to] = process.argv.slice(2);
  if (!from || !/\.pdf$/i.test(to ?? "")) {
    console.log("Use it like this: node scripts/make-audit.mjs docs/business-audit.txt business-audit.pdf");
    process.exitCode = 1;
  } else {
    await writeFile(to, auditPdf(await readFile(from, "utf8")));
    console.log(`Saved ${resolve(to)}`);
  }
}
