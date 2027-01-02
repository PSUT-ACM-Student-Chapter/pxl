const IDE_URL = "https://ide.psutacm.com/";

/** The IDE link that carries a problem and its samples. Read by packages/pxl-ide-protocol/src/problem.ts. */
function ideLink(pageUrl, title, tests) {
  const page = new URL(pageUrl);
  const [, index, name] = title.trim().match(/^([A-Z]\d*)\.\s*(.*)$/) ?? [];
  const contest = page.pathname.match(/\/(?:contest|gym|problemset\/problem)\/(\d+)/)?.[1];
  if (!index || !contest || !tests.length) return null;
  const path = page.pathname.replace(/\/problems\/?$/, `/problem/${index}`);
  const params = {
    "p-src": "codeforces",
    "p-key": contest + index,
    "p-label": name,
    "p-url": page.origin + path,
    "p-tests": JSON.stringify(tests),
  };
  return `${IDE_URL}#${Object.entries(params).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join("&")}`;
}

/** The Arena writes 1950C as "1950-C", and has no gym or group problems. */
function arenaKey(pathname, key) {
  return /\/(gym|group)\//.test(pathname) ? null : key.replace(/(?=[A-Z])/, "-");
}

// innerText keeps the line breaks in both of Codeforces' formats: <br> and one <div> per line.
const texts = (root, selector) => [...root.querySelectorAll(selector)].map((pre) => pre.innerText.trimEnd() + "\n");

function pxlIcon() {
  const icon = document.createElement("img");
  icon.src = chrome.runtime.getURL("icon.png");
  icon.alt = "";
  icon.style.cssText = "width:20px;height:20px;image-rendering:pixelated";
  return icon;
}

const problems = [];
// A contest's "Complete problemset" page holds many problems, so each one gets its own button.
for (const problem of document.querySelectorAll(".problem-statement")) {
  const title = problem.querySelector(".header .title");
  const outputs = texts(problem, ".sample-test .output pre");
  const tests = texts(problem, ".sample-test .input pre").map((input, i) => [input, outputs[i] ?? ""]);
  const href = title && ideLink(location.href, title.innerText, tests);
  if (!href) continue;
  const key = new URLSearchParams(new URL(href).hash.slice(1)).get("p-key");
  problems.push({ href, key, arenaKey: arenaKey(location.pathname, key), samples: tests.length });
  const link = document.createElement("a");
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.append(pxlIcon(), `PXL IDE · ${tests.length} ${tests.length === 1 ? "sample" : "samples"}`);
  link.title = "Open this problem in PXL IDE with all its samples";
  link.style.cssText =
    "display:inline-flex;align-items:center;gap:6px;margin:0 0 6px 12px;padding:3px 10px 3px 5px;vertical-align:middle;border:2px solid #13162b;background:#f5f0e3;color:#0b1f4b;box-shadow:3px 3px 0 #13162b;font:bold 13px/20px monospace;text-decoration:none";
  const heading = problem.querySelector(".sample-tests .section-title");
  if (heading) heading.append(link);
  else problem.querySelector(".sample-test").before(link);
}

// blur.css blurs every label until it is shown: by pressing it, or all at once from the toolbar menu.
const labels = document.querySelectorAll(".tag-box");
const showLabel = (label, shown) => {
  label.classList.toggle("pxl-shown", shown);
  if (shown) {
    if (label.dataset.pxlTitle) label.title = label.dataset.pxlTitle;
    for (const name of ["role", "tabindex", "aria-label"]) label.removeAttribute(name);
  } else {
    // The tooltip names the topic, so it stays hidden with it.
    if (label.title) label.dataset.pxlTitle = label.title;
    label.removeAttribute("title");
    label.setAttribute("role", "button");
    label.setAttribute("tabindex", "0");
    label.setAttribute("aria-label", "Hidden label, press to show");
  }
};
for (const label of labels) {
  const reveal = (event) => {
    if (label.classList.contains("pxl-shown") || (event.type === "keydown" && !["Enter", " "].includes(event.key))) return;
    event.preventDefault();
    showLabel(label, true);
  };
  label.addEventListener("click", reveal);
  label.addEventListener("keydown", reveal);
}
const applyBlur = (on) => labels.forEach((label) => showLabel(label, !on));

// The PXL icon beside "Problem tags" shows or hides them all on this page only, so the next problem starts blurred again.
const caption = labels[0]?.closest(".sidebox")?.querySelector(".caption");
if (caption) {
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.title = "Show or hide the rating and all topics";
  toggle.setAttribute("aria-label", toggle.title);
  toggle.style.cssText = "margin-left:8px;padding:0;border:0;background:none;vertical-align:middle;line-height:0;cursor:pointer";
  toggle.append(pxlIcon());
  toggle.addEventListener("click", () => applyBlur([...labels].every((label) => label.classList.contains("pxl-shown"))));
  caption.append(toggle);
}

globalThis.chrome?.storage.sync.get({ blurLabels: true }).then(({ blurLabels }) => applyBlur(blurLabels));
globalThis.chrome?.storage.onChanged.addListener(({ blurLabels }) => blurLabels && applyBlur(blurLabels.newValue));

// The toolbar menu asks which problem this is; a page with many problems has no single answer.
globalThis.chrome?.runtime.onMessage.addListener((_message, _sender, reply) => reply(problems.length === 1 ? problems[0] : null));
