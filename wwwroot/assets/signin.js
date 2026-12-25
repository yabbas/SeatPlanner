(function () {
  // Tabs inside the sign-in card
  var links = document.querySelectorAll("[data-pane]");
  function show(id) {
    document.querySelectorAll(".tabcard .pane").forEach(function (p) { p.hidden = p.id !== id; });
    document.querySelectorAll(".tabcard .head a").forEach(function (a) { a.classList.toggle("active", a.getAttribute("data-pane") === id); });
  }
  links.forEach(function (a) {
    a.addEventListener("click", function (e) { e.preventDefault(); show(a.getAttribute("data-pane")); });
  });

  document.querySelectorAll("[data-href]").forEach(function (b) {
    b.addEventListener("click", function () { window.location.href = b.getAttribute("data-href"); });
  });

  // Signing in never sends or keeps the password: it just opens the planner on this device.
  var form = document.getElementById("pSignin");
  if (form) {
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var pw = document.getElementById("pw");
      if (pw) pw.value = "";
      window.location.href = form.getAttribute("data-target") || "/planner/";
    });
  }

  // Help menu
  var hb = document.getElementById("helpBtn"), hm = document.getElementById("helpMenu");
  if (hb && hm) {
    hb.addEventListener("click", function (e) {
      e.stopPropagation();
      var open = !hm.classList.contains("open");
      hm.classList.toggle("open", open);
      hb.setAttribute("aria-expanded", open ? "true" : "false");
    });
    document.addEventListener("click", function (e) { if (!hm.contains(e.target)) { hm.classList.remove("open"); hb.setAttribute("aria-expanded", "false"); } });
  }

  // Cookie choices
  var box = document.getElementById("cookieBox");
  var KEY = "sp-cookie-choice";
  try { if (box && localStorage.getItem(KEY)) box.hidden = true; } catch (e) {}
  document.querySelectorAll("[data-cookie]").forEach(function (b) {
    b.addEventListener("click", function () {
      try { localStorage.setItem(KEY, b.getAttribute("data-cookie")); } catch (e) {}
      if (box) box.hidden = true;
    });
  });
  document.querySelectorAll("[data-cookie-settings]").forEach(function (a) {
    a.addEventListener("click", function (e) {
      e.preventDefault();
      try { localStorage.removeItem(KEY); } catch (err) {}
      if (box) { box.hidden = false; window.scrollTo(0, 0); }
    });
  });
})();
