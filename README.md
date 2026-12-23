# My Degree Plan

A clearer degree planner for computer science, math, physics and engineering majors at Ohio State's Columbus campus. Add your degree audit PDF and it shows what's left, which classes have seats, and when you could graduate.

The BS in Computer Science and Engineering has its rules built in. For other majors, the planner follows what your audit says is left, so check your plan with your advisor.

This is a student project. It isn't run or approved by Ohio State. Check your plan with an advisor before you enroll.

**Try it:** [hareisdare.github.io/course-planner-friends](https://hareisdare.github.io/course-planner-friends/). Click "Try a Made-Up Student" to look around without an audit.

![The Schedule page for the made-up student, showing five Spring 2027 classes on a weekly grid](docs/schedule.png)

## Your audit stays with you

The PDF is read inside your browser and never uploaded. Your name and student ID aren't saved, and grades are kept only if you choose. Your plan is kept in that browser only, and you can remove it from the Your Audit page.

You can also add a screenshot of your weekly schedule from BuckeyeLink. It's read the same way, matched to real sections, and never uploaded or saved. Nothing changes until you confirm it.

The site uses no cookies, ads, trackers or analytics, and it loads nothing from other sites. The Privacy and Storage page, linked at the bottom of every page, lists everything it saves.

## Open it

- **Online:** [hareisdare.github.io/course-planner-friends](https://hareisdare.github.io/course-planner-friends/)
- **On your computer:** download the project and double-click `index.html`.

## How it's built

Plain JavaScript, HTML and CSS, about 4,000 lines, with no libraries and no server. Everything runs in the browser, which is what keeps the audit private.

- **Reading the audit PDF** (`audit.js`): a small PDF reader written for this project. It finds the page objects, unpacks the compressed text with the browser's built-in `DecompressionStream`, maps each font back to real letters, and turns the audit's lines into finished, in-progress and missing requirements.
- **Reading a schedule screenshot** (`schedule.js`): it doesn't guess at letters like normal OCR. It finds the colored class boxes, draws the real OSU sections in common fonts, and scores how closely each box matches. A box it isn't sure about is left out instead of filled in wrong.
- **Planning** (`degree.js`): builds the list of what's left, reads prereqs from OSU's own wording (like "1250, 1260 or 1270" versus "2800, Math 2174 or 2415"), spreads classes over semesters in prereq order, and picks one section per class so nothing overlaps, preferring open seats.
- **Data** (`scripts/refresh-data.mjs`): a script pulls classes and seat counts from Ohio State's public pages and past grades from Finder, and saves them as plain files the page loads. GitHub runs it every day.
- **Privacy by design:** a strict Content Security Policy blocks every outside request, so the page can't send your audit anywhere even by mistake. Your plan lives only in your browser's local storage.

## Add your major

The planner is built mainly for computer science, math, physics and engineering majors. Other majors may not work yet, but the code is open source, so you can add yours:

1. Fork this repository.
2. In `audit.js`, add a word from your major's name to `MAJORS`, so audits for it are accepted.
3. In `data/requirements.js`, add your major's subjects to `majorSubjects`, so their classes load. If your audit leaves elective lists unnamed, add them under `published`. The Math and Physics entries are good examples.
4. Double-click `Update classes.cmd` to download the classes for those subjects.
5. Try it with your own audit on your own computer. Never commit an audit PDF or anything copied from one.
6. Open a pull request that says which major you added and what you checked.

## How the data stays fresh

A [GitHub Action](.github/workflows/refresh-data.yml) runs every morning, after Ohio State rebuilds its seat lists. It needs no server, keys or passwords.

1. It finds the semesters Ohio State has posted. When a new one has enough classes, the planner moves to it. When one starts, the planner moves on to the next. Summer is skipped unless the student chose summer classes or planned some.
2. It gets classes, seats, past grades and teacher pages, one request at a time.
3. It checks the new data. If a source is down, or too many classes or seats are suddenly gone, the old data stays and the run shows as failed.
4. It saves the new files only if something changed, then checks that the live site has them.

To run it by hand, open the [Actions tab](https://github.com/HareIsDare/course-planner-friends/actions/workflows/refresh-data.yml) and click **Run workflow**. Check **Accept the new data** only if a big drop is real.

On your own computer, run `node scripts/refresh-data.mjs`, or double-click `Update classes.cmd` on Windows if you don't have Node. Run `node --test scripts/` to test the refresh without the internet.

## Report a problem

Click **Feedback** at the top of any page in the planner. You can report a bug or suggest a fix or idea. It opens a new tab on another site, where you write your message and submit it. You can also [open an issue](https://github.com/HareIsDare/course-planner-friends/issues/new) here, which needs a free GitHub account.

The Feedback box fills in four details: the type, the planner screen, the planner's version, and your browser and window size. It shows them first, and you can leave them out. Nothing from your audit or plan is ever included, and the planner itself still sends nothing.

**Don't send your audit**, or a screenshot that shows your name, student ID or grades. Anyone can see issues here.

## Where the information comes from

- Classes, times and teachers: Ohio State's public class search
- Seats: the College of Arts and Sciences' public daily schedule
- Past grades: [Finder](https://github.com/EnesYilmazcode/Finder) by Enes Yilmaz, made from Ohio State public records and used with permission under its MIT license ([copy](LICENSE-Finder.txt))
- Teacher ratings: links to Rate My Professors only, with no scores copied. Finder's teacher list helped match each page.
- Fonts in `fonts/`: Nunito Sans and Zilla Slab, from Google Fonts, under the SIL Open Font License (license copies in that folder). They're stored here, so the page doesn't contact Google.
- Photos in `img/`: taken by this project's owner. Please don't reuse them without asking.

This project isn't run or approved by any of these sites.

## License

The code is open source under the [MIT License](LICENSE). It doesn't cover:

- The photos in `img/`, which keep all rights. Please ask before reusing them.
- The past grades in `data/grades.js`, which are under Finder's own MIT license ([copy](LICENSE-Finder.txt)).
- The fonts in `fonts/`, which are under the SIL Open Font License.
