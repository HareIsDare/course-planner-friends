# Add a major

This adds Business as an example. Swap in your own major as you go. You only edit one file, `data/requirements.js`.

**Never commit a real audit**, or anything copied from one. Your name, student ID and grades are in it, and anyone can see this project. Git skips PDFs here. Use the made-up audit below to test.

You need [Node](https://nodejs.org) 20 or newer.

## 1. Get your own copy

Fork this repository on GitHub, then clone your fork. Open a terminal in its folder and check that the tests pass:

```
node --test scripts/
```

## 2. Make a made-up audit

[docs/business-audit.txt](docs/business-audit.txt) is a short audit for a student who doesn't exist. This turns it into a PDF laid out like OSU's:

```
node scripts/make-audit.mjs docs/business-audit.txt business-audit.pdf
```

Double-click `index.html`, check the box to agree, and add `business-audit.pdf`. The planner says it can't be used yet. That's what you're about to fix.

For another major, copy the text file and change the classes. The top of [scripts/make-audit.mjs](scripts/make-audit.mjs) explains each line.

## 3. Add the major

In `data/requirements.js`, find `"majors"` and add a line. Put a comma after the line above it.

```json
    { "name": "engineering", "match": "engineering|welding|aviation" },
    { "name": "business", "match": "\\bbusiness" }
```

- `name` is how the planner says it in a sentence, in lowercase.
- `short` is optional. It's a shorter name for the note on the Your Audit page, like `CSE`.
- `match` is what to look for in the major's name at the top of an audit. Capital letters don't matter, `|` means "or", and `\\b` means the start of a word.

## 4. Add its subjects

A subject is the letters in front of a class number, like `BUSFIN` in BUSFIN 3220. An audit uses the same letters. To find them:

1. Go to [classes.osu.edu](https://classes.osu.edu/) and search for a word, like `finance`.
2. Read the letters in front of each class number. The **Subject** list on the side only shows full names, like "Business Admin : Finance". Click one, and its code shows up in the address bar, like `subject=busfin`.

Add each one to the end of `"majorSubjects"`, and keep the ones already there. For Business:

```json
"WELDENG", "ACCTMIS", "BUSADM", "BUSFIN", "BUSMHR", "BUSML", "BUSOBA", "ECON"],
```

Don't guess. Operations classes are `BUSOBA`. OSU's prereqs still call some of them `BUSMGT`, but searching for that finds nothing.

## 5. Download the classes

```
node scripts/refresh-data.mjs
```

It takes about two minutes. No Node? On Windows, double-click `Update classes.cmd` instead.

Read the last lines. If a subject brought back nothing, it says so:

```
CHECK THIS: No classes came back for BUSMGT. It may be misspelled in "majorSubjects" in data/requirements.js, or OSU may have no BUSMGT classes right now.
```

## 6. Name the elective lists

Many audits say "Finance Electives" and stop there. If OSU's website has the list, add it to `"published"`, before the `]` that closes it. Put a comma after the entry above yours.

```json
    { "major": "^Business", "url": "https://fisher.osu.edu/undergraduate/academics/specializations/finance", "lists": [
      { "in": "Finance", "name": "Finance Elective", "hours": 3, "options": ["BUSFIN 4225", "BUSFIN 4226", "BUSFIN 4235", "BUSFIN 4265"], "note": "This list is shortened for the example." }] }
```

The list is only used when the audit doesn't name any classes itself. If two lists fit, the first one wins.

| Field | What it does |
| --- | --- |
| `major` | Which majors get these lists. It works like `match`. `^` means the name starts with it. |
| `url` | The OSU page the lists came from. The planner links to it. |
| `name` | Words to look for in the audit's own line, like "Finance Electives". |
| `in` | Optional. Words to look for in that line or any line above it, when two parts of an audit use the same name. |
| `options` | The classes that count. Use `[]` if there's no list. |
| `ranges` | Optional. Whole blocks of classes, like `[["BUSFIN", 4000, 4999]]`. |
| `hours` | Optional. Hours for each class, if the audit doesn't say. |
| `note` | Optional. A sentence to show the student. |
| `rank` | Optional. When to take it. Lower is sooner, from about 1 (first year) to 6 (last semester). |
| `overlay` | Optional. `true` if a class already in the plan can cover this too. |
| `closed` | Optional. `true` if the planner shouldn't list classes, and should send the student to OSU's class search. |

## 7. Check it

1. Reload the planner and add `business-audit.pdf` again. It should say the class counts match your audit.
2. Click **Use This Audit** and open **What I Need**. Click each requirement. You should see the right classes, with times.
3. Look for "No Class Times for BUSOBA in This Planner". It means that subject is missing from `"majorSubjects"`. "Not Offered" means the planner looked and OSU has no sections that semester.
4. Run `node --test scripts/` again. It catches most typos in the lists.
5. Try your own audit too, on your own computer.

## 8. Share it

Commit `data/` and `index.html`, which now ask for the new class files. If your copy is already online, raise the number after `data/requirements.js?v=` in `index.html` first, so browsers don't keep the old list.

Then share your own copy. GitHub Pages can put it online for free: see [GitHub's guide](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site), and choose your main branch as the source.

Please don't open a pull request for a new major. [This planner](https://hareisdare.github.io/course-planner-friends/) stays with computer science, math, physics and engineering, so it's easy to keep right. Pull requests that fix a bug or make the planner better for everyone are welcome.
