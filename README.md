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
- **Data** (`update-*.ps1`): PowerShell scripts pull classes and seat counts from Ohio State's public pages and past grades from Finder, and save them as plain files the page loads.
- **Privacy by design:** a strict Content Security Policy blocks every outside request, so the page can't send your audit anywhere even by mistake. Your plan lives only in your browser's local storage.

## Update the classes and seats

On Windows, double-click `Update classes.cmd`. It gets the latest classes from Ohio State's public pages and past grades and teacher matches from Finder.

## Report a problem

Open an issue and say what you expected and what you saw. **Don't post your audit**, or a screenshot that shows your name, student ID or grades. Anyone can see issues here.

## Where the information comes from

- Classes, times and teachers: Ohio State's public class search
- Seats: the College of Arts and Sciences' public daily schedule
- Past grades: [Finder](https://github.com/EnesYilmazcode/Finder) by Enes Yilmaz, made from Ohio State public records and used with permission under its MIT license ([copy](LICENSE-Finder.txt))
- Teacher ratings: links to Rate My Professors only, with no scores copied. Finder's teacher list helped match each page.
- Fonts in `fonts/`: Nunito Sans and Zilla Slab, from Google Fonts, under the SIL Open Font License (license copies in that folder). They're stored here, so the page doesn't contact Google.
- Photos in `img/`: taken by this project's owner. Please don't reuse them without asking.

This project isn't run or approved by any of these sites.
