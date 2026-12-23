// The Feedback box. It never sends anything: it only builds links to other sites, and the person clicks one.
// It must never read the audit, the plan, saved data or error messages.

// ---------- Settings: the Google Form ----------
// Leave formUrl empty until the form exists. While anything here is missing, the box only offers GitHub.
// To fill it in: open the form, choose "Get pre-filled link", answer the four questions named below and copy the link.
//   formUrl: everything before the "?", ending in /viewform
//   fields:  the entry.123456 name of each question
//   kinds:   the two choices in the form's first question, spelled exactly the same
window.FEEDBACK_SETTINGS = {
  formUrl: "https://docs.google.com/forms/d/e/1FAIpQLSe2s9LmstUTjdJV1bzGG6UF26EKURX7i3cKNwG_3i4YX-M7tg/viewform",
  fields: { kind: "entry.75723981", screen: "entry.404350281", version: "entry.593500709", device: "entry.1543684453" },
  kinds: { bug: "Report a Bug", idea: "Suggest a Fix or Idea" },
  issueUrl: "https://github.com/HareIsDare/course-planner-friends/issues/new",
};

(() => {
  const SET = window.FEEDBACK_SETTINGS;
  // Only the number after ?v= is used, never the address, which could hold a folder name on someone's computer.
  const VERSION = /[?&]v=(\d+)/.exec(document.currentScript?.src ?? "")?.[1] ?? "Not known";
  const SCREENS = { start: "Start Page", left: "What I Need", schedule: "Schedule", plan: "Semester Plan", classes: "My Classes", audit: "Your Audit", privacy: "Privacy and Storage" };
  const LABELS = { kind: "Type", screen: "Planner Screen", version: "Planner Version", device: "Browser and Window Size" };
  const formReady = /^https:\/\/docs\.google\.com\/forms\/d\/e\/[\w-]+\/viewform$/.test(SET.formUrl) && Object.keys(LABELS).every((k) => /^entry\.\d+$/.test(SET.fields[k]));

  function device() {
    const ua = navigator.userAgent;
    const [, name, number] = /(Edg|OPR|SamsungBrowser|Firefox|FxiOS|CriOS|Chrome)[A-Za-z]*\/(\d+)/.exec(ua.replace(/Chrome\/\S+(?=.*(Edg|OPR)\w*\/)/, "")) ?? /(Version)\/(\d+).*Safari/.exec(ua) ?? [];
    const browser = { Edg: "Edge", OPR: "Opera", SamsungBrowser: "Samsung Internet", Firefox: "Firefox", FxiOS: "Firefox", CriOS: "Chrome", Chrome: "Chrome", Version: "Safari" }[name];
    const system = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? "iPad" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /CrOS/.test(ua) ? "Chromebook" : /Macintosh/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "";
    return `${browser ? `${browser} ${number}` : "Another browser"}${system ? ` on ${system}` : ""}, ${innerWidth} by ${innerHeight} window`;
  }

  function formLink(details) {
    const url = new URL(SET.formUrl);
    if (details) {
      url.searchParams.set("usp", "pp_url");
      for (const k of Object.keys(LABELS)) url.searchParams.set(SET.fields[k], details[k]);
    }
    return url.href;
  }
  function issueLink(details, kind) {
    const url = new URL(SET.issueUrl);
    if (details) {
      url.searchParams.set("title", kind === "bug" ? "Bug: " : "Idea: ");
      url.searchParams.set("body", `${kind === "bug" ? "What happened:\n\n\nWhat I expected:" : "My idea:"}\n\n\n${Object.keys(LABELS).map((k) => `${LABELS[k]}: ${details[k]}`).join("\n")}\n`);
    }
    return url.href;
  }

  const box = document.getElementById("feedback");
  const part = (name) => box.querySelector(`[data-part="${name}"]`);
  const form = part("form");
  const issue = part("issue");
  let screen = "start";
  let size = "";

  function update() {
    const kind = box.querySelector('input[name="feedback-kind"]:checked').value;
    const include = part("include").checked;
    const details = { kind: SET.kinds[kind], screen: SCREENS[screen], version: VERSION, device: size };
    part("details").replaceChildren(...Object.keys(LABELS).map((k) => {
      const row = document.createElement("div");
      row.append(Object.assign(document.createElement("dt"), { textContent: LABELS[k] }), Object.assign(document.createElement("dd"), { textContent: details[k] }));
      return row;
    }));
    part("details").hidden = !include;
    part("nothing").hidden = include;
    if (formReady) form.href = formLink(include ? details : null);
    issue.href = issueLink(include ? details : null, kind);
  }

  form.hidden = !formReady;
  part("form-note").hidden = !formReady;
  issue.className = formReady ? "linkbtn" : "btn main";
  part("issue-name").textContent = formReady ? "Use GitHub Instead (Public)" : "Continue on GitHub (Public)";

  document.getElementById("feedback-open").addEventListener("click", () => {
    const now = document.body.dataset.screen;
    screen = Object.hasOwn(SCREENS, now) ? now : "start";
    size = device();
    update();
    box.showModal();
    box.scrollTop = 0;
  });
  box.addEventListener("change", update);
  part("close").addEventListener("click", () => box.close());
  // A press that starts and ends on the backdrop closes the box. Dragging out of it doesn't.
  let outside = false;
  box.addEventListener("pointerdown", (e) => { outside = e.target === box; });
  box.addEventListener("click", (e) => { if (outside && e.detail < 2 && e.target === box) box.close(); });
  // Keep Tab inside the box. Radio buttons share one Tab stop, so the checked one is the first.
  box.addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    const stops = [...box.querySelectorAll("button, input, a[href]")].filter((el) => el.getClientRects().length && (el.type !== "radio" || el.checked));
    const [first, last] = [stops[0], stops[stops.length - 1]];
    if (e.shiftKey ? document.activeElement === first : document.activeElement === last) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
  });

  window.FEEDBACK = { formReady };
})();
