/* Seat Planner extension – background service worker.
   • The toolbar popup (popup.js) asks us to start the extractor on a GO 4 Schools tab, or to open the planner.
   • "Send to Seat Planner" on GO 4 Schools reaches us through g4s-bridge.js. We then either
       – open the planner packaged in this extension (planner.html) and hand it the data when it asks, or
       – open a Seat Planner website (options: "hosted") and post the data into that page.
   The data only ever moves between tabs in this browser. */
importScripts("config.js");

const G4S_URL = /^https:\/\/([a-z0-9-]+\.)*go4schools\.com\//i;
const ROOT = chrome.runtime.getURL("");
const PLANNER = chrome.runtime.getURL("planner.html");
const LESSON = chrome.runtime.getURL("lesson/lesson.html");
const REGISTER_PATH = /\/schools\/Attendance\.aspx/i;

async function settings() {
  const s = await chrome.storage.sync.get(["target", "plannerUrl", "testMode"]);
  return { target: s.target || self.SP_CONFIG.target || "builtin", plannerUrl: s.plannerUrl || self.SP_CONFIG.plannerUrl, testMode: !!s.testMode };
}
async function isG4S(url) {
  if (!url) return false;
  if (G4S_URL.test(url)) return true;
  const s = await settings();
  return s.testMode && url.indexOf(self.SP_CONFIG.mockG4S) === 0;
}
// Host permission patterns ignore ports.
function patternFor(url) { const u = new URL(url); return u.protocol + "//" + u.hostname + "/*"; }
// the popup, options or planner page – not a content script in a web page
function fromExtensionPage(sender) { return !!(sender.url && sender.url.indexOf(ROOT) === 0); }

async function startExtractor(tabId, url) {
  if (!(await isG4S(url))) return { ok: false, error: "Open a GO 4 Schools page first." };
  try {
    await chrome.scripting.executeScript({ target: { tabId: tabId }, files: ["g4s-bridge.js"] });
    await chrome.scripting.executeScript({ target: { tabId: tabId }, files: ["extractor.js"], world: "MAIN" });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

// An open Seat Planner tab of this extension, if there is one.
async function plannerTab() {
  try {
    const ctx = await chrome.runtime.getContexts({ contextTypes: ["TAB"] });
    const hit = ctx.filter((c) => c.documentUrl && c.documentUrl.indexOf(PLANNER) === 0 && c.tabId >= 0)[0];
    if (hit) return { tabId: hit.tabId, windowId: hit.windowId };
  } catch (e) { /* older browser */ }
  return null;
}
async function openPlanner(hash) {
  const url = PLANNER + (hash || "");
  const open = await plannerTab();
  if (open) {
    try {
      await chrome.tabs.update(open.tabId, { url: url, active: true }); // only the #hash changes: the page isn't reloaded
      await chrome.windows.update(open.windowId, { focused: true });
      return;
    } catch (e) { /* the tab went away – open a new one */ }
  }
  await chrome.tabs.create({ url: url });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || sender.id !== chrome.runtime.id) return;
  if (msg.type === "is-g4s" && fromExtensionPage(sender)) { isG4S(msg.url).then(sendResponse); return true; }
  if (msg.type === "start-extractor" && fromExtensionPage(sender)) { startExtractor(msg.tabId, msg.url).then(sendResponse); return true; }
  if (msg.type === "open-planner" && fromExtensionPage(sender)) {
    settings().then(async (s) => {
      if (s.target === "hosted" && s.plannerUrl) await chrome.tabs.create({ url: s.plannerUrl });
      else await openPlanner("");
      sendResponse({ ok: true });
    });
    return true;
  }
  if (msg.type === "start-lesson" && fromExtensionPage(sender)) { startLesson(msg.tabId, msg.url).then(sendResponse); return true; }
  if (msg.type === "describe-register" && fromExtensionPage(sender)) { onRegister(msg.tabId, () => window.__spLesson.describe()).then(sendResponse); return true; }
  if (msg.type === "fill-register" && sender.url && sender.url.indexOf(LESSON) === 0) { fillRegister(msg.tabId, msg.marks, msg.lesson).then(sendResponse); return true; }
  if (msg.type === "load-behaviour" && sender.url && sender.url.indexOf(LESSON) === 0) {
    const ids = Array.isArray(msg.studentIds) ? msg.studentIds.map(String).filter((x) => /^\d+$/.test(x)) : [];
    onRegister(msg.tabId, (list) => window.__spLesson.behaviour(list), [ids]).then((r) => sendResponse(r.ok ? r.result || { ok: false, error: "no answer" } : { ok: false, error: r.error }));
    return true;
  }
  if (msg.type === "focus-tab" && sender.url && sender.url.indexOf(LESSON) === 0) {
    chrome.tabs.get(msg.tabId).then((t) => { chrome.tabs.update(t.id, { active: true }); chrome.windows.update(t.windowId, { focused: true }); }, () => {});
    return;
  }
  if (msg.type === "take-handoff" && sender.url && (sender.url.indexOf(PLANNER) === 0 || sender.url.indexOf(LESSON) === 0)) {
    const p = pending.get(msg.token);
    if (!p) { sendResponse({ error: "expired" }); return; }
    pending.delete(msg.token); clearTimeout(p.timer);
    sendResponse({ data: p.data });
    p.resolve({ ok: true });
    return;
  }
  if (msg.type === "handoff" && sender.tab && !fromExtensionPage(sender)) {
    isG4S(sender.url || sender.tab.url).then(async (ok) => {
      if (!ok) { sendResponse({ ok: false, error: "This page is not GO 4 Schools." }); return; }
      const s = await settings();
      const run = s.target === "hosted" ? handoffHosted(msg.data, s) : handoffBuiltin(msg.data);
      run.then(sendResponse, (e) => sendResponse({ ok: false, error: e.message }));
    });
    return true; // answer asynchronously
  }
});

// ---------------------------------------------------------------- hand-off to the planner in this extension
// The data waits here under a one-off token until planner.html#from-extension=<token> asks for it.
const pending = new Map();
function handoffBuiltin(data) {
  return new Promise((resolve) => {
    const token = crypto.randomUUID();
    const timer = setTimeout(() => { pending.delete(token); resolve({ ok: false, error: "Seat Planner did not collect the classes in time." }); }, 60000);
    pending.set(token, { data: data, resolve: resolve, timer: timer });
    openPlanner("#from-extension=" + token).catch((e) => { clearTimeout(timer); pending.delete(token); resolve({ ok: false, error: e.message }); });
  });
}

// ---------------------------------------------------------------- hand-off to a Seat Planner website
async function handoffHosted(data, s) {
  let target;
  try { target = new URL(s.plannerUrl); } catch (e) { return { ok: false, error: "The Seat Planner website address in the extension options is not valid." }; }
  if (!(await chrome.permissions.contains({ origins: [patternFor(target.href)] }))) {
    return { ok: false, error: "The extension isn't allowed to open " + target.origin + ". Open the extension's options and press Save." };
  }
  target.hash = "from-extension";
  const tab = await chrome.tabs.create({ url: target.href });
  return new Promise((resolve) => {
    const timer = setTimeout(() => { done(); resolve({ ok: false, error: "Seat Planner did not load within a minute." }); }, 60000);
    function done() { clearTimeout(timer); chrome.tabs.onUpdated.removeListener(onUpdated); chrome.tabs.onRemoved.removeListener(onRemoved); }
    function onRemoved(id) { if (id === tab.id) { done(); resolve({ ok: false, error: "The Seat Planner tab was closed." }); } }
    async function onUpdated(id, info, t) {
      if (id !== tab.id || info.status !== "complete") return;
      done();
      if (!t.url || new URL(t.url).origin !== target.origin) { resolve({ ok: false, error: "Seat Planner opened at an unexpected address." }); return; }
      try {
        const [res] = await chrome.scripting.executeScript({ target: { tabId: id }, func: deliver, args: [data] });
        resolve(res && res.result === "delivered" ? { ok: true } : { ok: false, error: "Seat Planner did not get ready." });
      } catch (e) { resolve({ ok: false, error: e.message }); }
    }
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
  });
}

// Runs inside the Seat Planner website tab (isolated world): wait for the page to say it's ready, then post the data to it.
function deliver(payload) {
  return new Promise((resolve) => {
    let tries = 0;
    (function attempt() {
      if (document.documentElement.getAttribute("data-seatplanner-ready") === "1") {
        window.postMessage({ source: "seatplanner-extension", type: "g4s-seating-plans", data: payload }, location.origin);
        resolve("delivered");
      } else if (++tries > 150) resolve("not ready");
      else setTimeout(attempt, 100);
    })();
  });
}

// ---------------------------------------------------------------- Lesson start
// The register page is read in its own world (register-reader.js); the data then waits here under a
// one-off token until lesson/lesson.html#lesson=<token> asks for it, like the planner hand-off.
async function onRegister(tabId, func, args) {
  let tab;
  try { tab = await chrome.tabs.get(tabId); } catch (e) { return { ok: false, error: "The GO 4 Schools tab has been closed." }; }
  if (!(await isG4S(tab.url)) || !REGISTER_PATH.test(new URL(tab.url).pathname)) return { ok: false, error: "That tab isn't showing a GO 4 Schools register any more." };
  try {
    await chrome.scripting.executeScript({ target: { tabId: tabId }, files: ["lesson/register-reader.js"], world: "MAIN" });
    const [res] = await chrome.scripting.executeScript({ target: { tabId: tabId }, func: func, args: args || [], world: "MAIN" });
    return { ok: true, result: res && res.result };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}
async function startLesson(tabId, url) {
  const r = await onRegister(tabId, () => window.__spLesson.read());
  if (!r.ok) return r;
  if (!r.result || r.result.error) return { ok: false, error: (r.result && r.result.error) || "Couldn't read the register." };
  const token = crypto.randomUUID();
  const timer = setTimeout(() => pending.delete(token), 120000);
  pending.set(token, { data: { lesson: r.result, tabId: tabId }, resolve: () => {}, timer: timer });
  await chrome.tabs.create({ url: LESSON + "#lesson=" + token });
  return { ok: true };
}
async function fillRegister(tabId, marks, lesson) {
  if (!Array.isArray(marks)) return { ok: false, reason: "error", error: "no marks" };
  const clean = marks.map((m) => ({ studentId: String(m.studentId), code: String(m.code), minutesLate: m.minutesLate == null ? null : Number(m.minutesLate) }));
  const where = lesson ? { d: lesson.d, p: lesson.p, c: lesson.c } : null;
  const r = await onRegister(tabId, (list, w) => window.__spLesson.fill(list, w), [clean, where]);
  if (!r.ok) return { ok: false, reason: "error", error: r.error };
  return r.result || { ok: false, reason: "error", error: "no answer from the register page" };
}