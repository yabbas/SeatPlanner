/* Seat Planner extension – toolbar popup. */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var tab = null;

  // what page are we on?
  chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
    tab = tabs && tabs[0];
    var url = tab && (tab.url || tab.pendingUrl);
    chrome.runtime.sendMessage({ type: "is-g4s", url: url || "" }, function (ok) {
      if (ok) {
        $("getBtn").disabled = false; $("getHint").textContent = "Reads your seating plans here (read-only) and sends them to Seat Planner.";
        if (/\/schools\/Attendance\.aspx/i.test(url)) { $("lessonBox").hidden = false; $("descWrap").hidden = false; }
      }
      else $("getHint").textContent = "Open GO 4 Schools and log in, then click this button again.";
    });
  });

  $("getBtn").addEventListener("click", function () {
    $("getBtn").disabled = true;
    chrome.runtime.sendMessage({ type: "start-extractor", tabId: tab.id, url: tab.url }, function (res) {
      if (res && res.ok) window.close();
      else { $("getBtn").disabled = false; $("getHint").textContent = "Couldn't start: " + ((res && res.error) || "unknown error") + " Reload the GO 4 Schools page and try again."; }
    });
  });
  $("lessonBtn").addEventListener("click", function () {
    $("lessonBtn").disabled = true; $("lessonBtn").textContent = "Reading the register…";
    chrome.runtime.sendMessage({ type: "start-lesson", tabId: tab.id, url: tab.url }, function (res) {
      if (res && res.ok) { window.close(); return; }
      $("lessonBtn").disabled = false; $("lessonBtn").textContent = "Lesson start";
      $("lessonBox").querySelector(".hint").textContent = "Couldn't start: " + ((res && res.error) || "unknown error");
    });
  });
  $("descLink").addEventListener("click", function (e) {
    e.preventDefault();
    chrome.runtime.sendMessage({ type: "describe-register", tabId: tab.id }, function (res) {
      var text = res && res.ok ? res.result : "Couldn't describe the page: " + ((res && res.error) || "unknown error");
      navigator.clipboard.writeText(text).then(function () { $("descLink").textContent = "Copied – paste it to whoever is setting this up"; }, function () { $("descLink").textContent = "Couldn't copy"; });
    });
  });
  $("openBtn").addEventListener("click", function () {
    chrome.runtime.sendMessage({ type: "open-planner" }, function () { window.close(); });
  });
  $("optLink").addEventListener("click", function (e) { e.preventDefault(); chrome.runtime.openOptionsPage(); });

  // ---------------------------------------------------------------- seating codes
  var N = window.SeatNotes;
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  $("ref").innerHTML = N.referenceHtml();
  $("ref").addEventListener("click", function (e) {
    var ex = e.target.closest("code.ex");
    if (!ex) return;
    navigator.clipboard.writeText(ex.textContent).then(function () {
      var c = $("copied"); c.hidden = false; clearTimeout(c._t); c._t = setTimeout(function () { c.hidden = true; }, 1500);
    });
    $("try").value = ($("try").value ? $("try").value.replace(/\s*$/, "") + (/[.;]$/.test($("try").value.trim()) ? " " : ". ") : "") + ex.textContent;
    check();
  });
  function check() {
    var t = $("try").value, r = N.parse(t), out = $("out");
    if (!t.trim()) { out.innerHTML = ""; return; }
    out.innerHTML = (r.codes.length ? "<ul>" + r.codes.map(function (c) { return '<li class="ok">✓ ' + esc(N.describe(c)) + "</li>"; }).join("") + "</ul>" : '<p class="hint">No seating codes found – this would be kept as an ordinary note.</p>') +
      (r.unknown.length ? '<ul class="warn">' + r.unknown.map(function (u) { return "<li>Not understood: “" + esc(u) + "”</li>"; }).join("") + "</ul>" : "");
  }
  $("try").addEventListener("input", check);
})();
