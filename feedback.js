// The Feedback box. It never sends anything: it only builds a link to GitHub, and the person clicks it.
// It must never read the audit, the plan, saved data or error messages.

window.FEEDBACK_SETTINGS = {
  issueUrl: "https://github.com/HareIsDare/course-planner-friends/issues/new",
};

(() => {
  const SET = window.FEEDBACK_SETTINGS;

  function issueLink(kind) {
    const url = new URL(SET.issueUrl);
    url.searchParams.set("title", kind === "bug" ? "Bug: " : "Idea: ");
    url.searchParams.set("body", kind === "bug" ? "What happened:\n\n\nWhat I expected:\n" : "My idea:\n");
    return url.href;
  }

  const box = document.getElementById("feedback");
  const part = (name) => box.querySelector(`[data-part="${name}"]`);
  const issue = part("issue");

  function update() {
    const kind = box.querySelector('input[name="feedback-kind"]:checked').value;
    issue.href = issueLink(kind);
  }

  document.getElementById("feedback-open").addEventListener("click", () => {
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
