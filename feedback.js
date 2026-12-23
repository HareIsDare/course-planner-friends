// The Feedback box. It never sends anything: it only builds a link to GitHub, and the person clicks it.
// It must never read the audit, the plan, saved data or error messages.

window.FEEDBACK_SETTINGS = {
  kinds: { bug: "Report a Bug", idea: "Suggest a Fix or Idea" },
  issueUrl: "https://github.com/HareIsDare/course-planner-friends/issues/new",
};

(() => {
  const SET = window.FEEDBACK_SETTINGS;
  // Only the number after ?v= is used, never the address, which could hold a folder name on someone's computer.
  const VERSION = /[?&]v=(\d+)/.exec(document.currentScript?.src ?? "")?.[1] ?? "Not known";
  const SCREENS = { start: "Start Page", left: "What I Need", schedule: "Schedule", plan: "Semester Plan", classes: "My Classes", audit: "Your Audit", privacy: "Privacy and Storage" };
  const LABELS = { kind: "Type", screen: "Planner Screen", version: "Planner Version", device: "Browser and Window Size" };

  function device() {
    const ua = navigator.userAgent;
    const [, name, number] = /(Edg|OPR|SamsungBrowser|Firefox|FxiOS|CriOS|Chrome)[A-Za-z]*\/(\d+)/.exec(ua.replace(/Chrome\/\S+(?=.*(Edg|OPR)\w*\/)/, "")) ?? /(Version)\/(\d+).*Safari/.exec(ua) ?? [];
    const browser = { Edg: "Edge", OPR: "Opera", SamsungBrowser: "Samsung Internet", Firefox: "Firefox", FxiOS: "Firefox", CriOS: "Chrome", Chrome: "Chrome", Version: "Safari" }[name];
    const system = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? "iPad" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /CrOS/.test(ua) ? "Chromebook" : /Macintosh/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "";
    return `${browser ? `${browser} ${number}` : "Another browser"}${system ? ` on ${system}` : ""}, ${innerWidth} by ${innerHeight} window`;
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
    issue.href = issueLink(include ? details : null, kind);
  }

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
  box.addEventListener("click", (e) => { if (outside && e.target === box) box.close(); });
  // Keep Tab inside the box. Radio buttons share one Tab stop, so the checked one is the first.
  box.addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    const stops = [...box.querySelectorAll("button, input, a[href]")].filter((el) => el.getClientRects().length && (el.type !== "radio" || el.checked));
    const [first, last] = [stops[0], stops[stops.length - 1]];
    if (e.shiftKey ? document.activeElement === first : document.activeElement === last) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
  });
})();
