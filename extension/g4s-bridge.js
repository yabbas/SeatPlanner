/* Seat Planner extension – bridge on the GO 4 Schools tab (isolated world).
   The extractor runs in the page's own world and can't reach the extension, so it posts
   { source: "seatplanner-extractor", type: "send" } to this window; we pass it to background.js
   and post the outcome back. Only messages from this same window are accepted. */
(function () {
  if (window.__seatPlannerBridge) return;
  window.__seatPlannerBridge = true;
  window.addEventListener("message", function (e) {
    if (e.source !== window || e.origin !== location.origin) return;
    var m = e.data;
    if (!m || m.source !== "seatplanner-extractor" || m.type !== "send") return;
    window.postMessage({ source: "seatplanner-bridge", id: m.id, type: "received" }, location.origin);
    chrome.runtime.sendMessage({ type: "handoff", data: m.data }, function (res) {
      var err = chrome.runtime.lastError;
      var ok = !err && res && res.ok;
      window.postMessage({ source: "seatplanner-bridge", id: m.id, type: ok ? "sent" : "error", message: err ? err.message : (res && res.error) || "unknown error." }, location.origin);
    });
  });
})();
