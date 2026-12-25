(function () {
  function toggle(btn, panel, force) {
    if (!btn || !panel) return;
    var open = typeof force === "boolean" ? force : !panel.classList.contains("open");
    panel.classList.toggle("open", open);
    btn.setAttribute("aria-expanded", open ? "true" : "false");
  }
  var pairs = [
    [document.getElementById("modulesBtn"), document.getElementById("megaMenu")],
    [document.getElementById("loginBtn"), document.getElementById("loginMenu")],
    [document.getElementById("toggler"), document.getElementById("offcanvas")],
    [document.getElementById("mLoginBtn"), document.getElementById("mLoginSub")]
  ];
  pairs.forEach(function (p) {
    if (!p[0]) return;
    p[0].addEventListener("click", function (e) {
      e.preventDefault();
      e.stopPropagation();
      pairs.forEach(function (q) {
        if (q !== p && q[1] && q[1].classList.contains("open") && !(q[1].contains(p[0]))) toggle(q[0], q[1], false);
      });
      toggle(p[0], p[1]);
    });
  });
  document.addEventListener("click", function (e) {
    pairs.forEach(function (p) {
      if (p[1] && p[1].classList.contains("open") && !p[1].contains(e.target)) toggle(p[0], p[1], false);
    });
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") pairs.forEach(function (p) { toggle(p[0], p[1], false); });
  });

  // Cookie choices: remembered for this browser only.
  var box = document.getElementById("cookieBox");
  var KEY = "sp-cookie-choice";
  try { if (box && localStorage.getItem(KEY)) box.hidden = true; } catch (e) {}
  document.querySelectorAll("[data-cookie]").forEach(function (b) {
    b.addEventListener("click", function () {
      var all = b.getAttribute("data-cookie") === "all";
      try { localStorage.setItem(KEY, all ? "all" : "chosen"); } catch (e) {}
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
