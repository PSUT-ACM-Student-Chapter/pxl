const el = (id) => document.getElementById(id);

chrome.storage.sync.get({ blurLabels: true, hideSolved: false }).then((settings) => {
  for (const [name, on] of Object.entries(settings)) {
    el(name).checked = on;
    el(name).addEventListener("change", () => chrome.storage.sync.set({ [name]: el(name).checked }));
  }
});

// The Arena pages a member would open often. People pick from these, so a link can't lead anywhere else.
const ARENA_PAGES = {
  "/daily": "Daily Gud",
  "/gitgud": "Gitgud",
  "/duels": "Duels",
  "/leaderboard": "Leaderboard",
  "/contests": "Contests",
  "/minidiv": "Mini Div",
  "/tournaments": "Tournaments",
  "/teams": "Teams",
  "/training": "Training",
  "/coach": "Coaching",
  "/todo": "To-do list",
  "/shop": "Shop",
  "/u": "Find a player",
  "/forms": "Forms & events",
};

chrome.storage.sync.get({ shortcuts: ["", ""] }).then(({ shortcuts }) => {
  const slots = [...document.querySelectorAll(".slot")];
  let editing = false;
  const draw = () => {
    slots.forEach((slot, i) => {
      const page = Object.hasOwn(ARENA_PAGES, shortcuts[i]) ? shortcuts[i] : "";
      if (page && !editing) {
        slot.replaceChildren(
          Object.assign(document.createElement("a"), { href: `https://arena.psutacm.com${page}`, textContent: ARENA_PAGES[page], target: "_blank", rel: "noopener" }),
        );
        return;
      }
      const picker = Object.assign(document.createElement("select"), { ariaLabel: page ? `Shortcut ${i + 1}` : "Add an Arena shortcut" });
      picker.append(new Option(page ? "Remove" : "Pick a page", ""));
      // A page already in the other slot isn't offered twice.
      for (const [path, name] of Object.entries(ARENA_PAGES)) if (path === page || !shortcuts.includes(path)) picker.append(new Option(name, path));
      picker.value = page;
      picker.addEventListener("change", () => {
        shortcuts[i] = picker.value;
        chrome.storage.sync.set({ shortcuts });
        draw();
        slot.querySelector("a, select").focus();
      });
      const empty = Object.assign(document.createElement("span"), { className: "empty", textContent: "+ Add an Arena shortcut", ariaHidden: "true" });
      slot.replaceChildren(...(page ? [picker] : [empty, picker]));
    });
    if (!shortcuts.some(Boolean)) editing = false;
    el("edit").hidden = !shortcuts.some(Boolean);
    el("edit").textContent = editing ? "Done" : "Edit";
    el("edit").setAttribute("aria-pressed", String(editing));
  };
  el("edit").addEventListener("click", () => {
    editing = !editing;
    draw();
  });
  draw();
});

/** A stopwatch per problem. It is stored as a start time, so it keeps counting while the menu is closed. */
async function showTimer(key) {
  const name = `timer:${key}`;
  let { [name]: timer = { ms: 0, startedAt: null } } = await chrome.storage.local.get(name);
  const elapsed = () => timer.ms + (timer.startedAt ? Date.now() - timer.startedAt : 0);
  const draw = () => {
    const seconds = Math.floor(elapsed() / 1000);
    const pad = (n) => String(n % 60).padStart(2, "0");
    el("time").textContent = `${Math.floor(seconds / 3600)}:${pad(Math.floor(seconds / 60))}:${pad(seconds)}`;
    el("toggle").textContent = timer.startedAt ? "Pause" : "Start";
  };
  const save = (next) => {
    timer = next;
    draw();
    return chrome.storage.local.set({ [name]: timer });
  };
  el("toggle").addEventListener("click", () => save({ ms: elapsed(), startedAt: timer.startedAt ? null : Date.now() }));
  el("reset").addEventListener("click", () => save({ ms: 0, startedAt: null }));
  draw();
  setInterval(draw, 1000);
  el("timer").hidden = false;
}

// Only Codeforces problem pages answer; anywhere else the button simply opens the IDE.
chrome.tabs
  .query({ active: true, currentWindow: true })
  .then(([tab]) => chrome.tabs.sendMessage(tab.id, "problem"))
  .then((problem) => {
    if (!problem) return;
    el("open").href = problem.href;
    el("open").textContent = `▶ Open ${problem.key} · ${problem.samples} ${problem.samples === 1 ? "sample" : "samples"}`;
    if (problem.arenaKey) {
      el("gitgud").href = `https://arena.psutacm.com/gitgud?problem=${problem.arenaKey}`;
      el("gitgud").textContent = "Gitgud this problem";
      el("duelProblem").value = problem.arenaKey;
      el("duel").textContent = "Duel this problem";
      el("duel").setAttribute("role", "button");
      el("duel").setAttribute("aria-expanded", "false");
      el("duel").addEventListener("click", (event) => {
        event.preventDefault();
        el("duelForm").hidden = !el("duelForm").hidden;
        el("duel").setAttribute("aria-expanded", String(!el("duelForm").hidden));
        el("opponent").focus();
      });
    }
    return showTimer(problem.key);
  })
  .catch(() => {});
