/* Seat Planner extension – options page. */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  function pattern(url) { var u = new URL(url); return u.protocol + "//" + u.hostname + "/*"; }
  function say(t, bad) { $("msg").textContent = t; $("msg").className = "hint" + (bad ? " bad" : " ok"); }
  function target() { var r = document.querySelector("input[name=target]:checked"); return r ? r.value : "builtin"; }
  function sync() { $("url").disabled = target() !== "hosted"; }

  // Store builds leave out the optional permissions these need, so hide what can't work.
  var optional = chrome.runtime.getManifest().optional_host_permissions || [];
  var anySite = optional.indexOf("https://*/*") >= 0, fixedSite = self.SP_CONFIG.plannerUrl;
  if (!anySite && !fixedSite) $("where").hidden = true;
  if (!anySite && fixedSite) $("url").readOnly = true;
  if (optional.indexOf("http://localhost/*") < 0) $("testing").hidden = true;

  $("mock").textContent = self.SP_CONFIG.mockG4S;
  chrome.storage.sync.get(["target", "plannerUrl", "testMode"], function (s) {
    var t = s.target || self.SP_CONFIG.target || "builtin";
    document.querySelector("input[name=target][value=" + t + "]").checked = true;
    $("url").value = (anySite && s.plannerUrl) || self.SP_CONFIG.plannerUrl || "";
    $("test").checked = !!s.testMode;
    sync();
  });
  document.querySelectorAll("input[name=target]").forEach(function (r) { r.addEventListener("change", sync); });

  $("save").addEventListener("click", function () {
    if (target() === "builtin") {
      chrome.storage.sync.set({ target: "builtin" }, function () { say("Saved. Classes will open in the Seat Planner inside this extension."); });
      return;
    }
    var v = $("url").value.trim(), u;
    try { u = new URL(v); } catch (e) { say("That isn't a web address.", true); return; }
    if (u.protocol !== "https:" && !/^(localhost|127\.0\.0\.1)$/.test(u.hostname)) { say("Use an https:// address (http is only allowed for localhost).", true); return; }
    // must be requested straight from the click
    chrome.permissions.request({ origins: [pattern(u.href)] }, function (granted) {
      if (!granted) { say("Permission to open " + u.origin + " was not given, so Send to Seat Planner can't use the website.", true); return; }
      chrome.storage.sync.set({ target: "hosted", plannerUrl: u.href }, function () { say("Saved. Send to Seat Planner will open " + u.href); });
    });
  });

  $("test").addEventListener("change", function () {
    var on = $("test").checked;
    if (!on) { chrome.storage.sync.set({ testMode: false }); return; }
    chrome.permissions.request({ origins: [pattern(self.SP_CONFIG.mockG4S)] }, function (granted) {
      $("test").checked = granted;
      chrome.storage.sync.set({ testMode: granted });
    });
  });
})();
