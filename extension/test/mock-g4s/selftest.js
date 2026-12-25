/* Self-test: run the extractor against the mock GO 4 Schools and compare with the export it was built from.
   Open http://localhost:8790/selftest – the result appears on the page (and in the console). */
(function () {
  "use strict";
  var out = document.getElementById("out");
  function log(s) { out.textContent += s + "\n"; console.log("SELFTEST|" + s); }
  var s = document.createElement("script");
  s.src = "/extractor.js";
  s.onload = function () {
    var X = window.__g4sSPX;
    Promise.all([fetch("/mock/export.json").then(function (r) { return r.json(); }), X.loadPlanList()]).then(function (res) {
      var D = res[0], list = res[1];
      log("plan list: " + list.plans.length + " plans, " + Object.keys(list.layouts).length + " layouts");
      var t0 = Date.now();
      return X.run(list.plans, list.layouts, function () {}, function () {}).then(function (E) {
        log("extracted in " + Math.round((Date.now() - t0) / 1000) + "s");
        var fails = 0;
        function check(ok, what) { if (!ok) { fails++; if (fails <= 20) log("FAIL " + what); } }
        check(E.plans.length === D.plans.length, "plan count " + E.plans.length + " vs " + D.plans.length);
        D.plans.forEach(function (p) {
          var q = E.plans.filter(function (x) { return String(x.planId) === String(p.planId); })[0];
          if (!q) { check(false, "missing plan " + p.planId); return; }
          check(q.placements.length === p.placements.length, p.group + " student count");
          var seat = {}; q.placements.forEach(function (x) { seat[x.studentId] = x; });
          p.placements.forEach(function (x) {
            var y = seat[x.studentId];
            if (!y) { check(false, p.group + " missing student " + x.studentId); return; }
            check(String(y.seat) === String(x.seat), p.group + " seat of " + x.studentId + ": " + y.seat + " vs " + x.seat);
            check(y.seatX === x.seatX && y.seatY === x.seatY, p.group + " seat position of " + x.studentId);
            Object.keys(x.classData).forEach(function (k) {
              var a = x.classData[k], b = y.classData[k];
              check(String(a) === String(b), p.group + " " + k + " for " + x.studentId + ": " + b + " vs " + a);
            });
          });
          var L1 = D.layouts[p.layoutId], L2 = E.layouts[p.layoutId];
          check(L2 && JSON.stringify(L1.seats) === JSON.stringify(L2.seats) && JSON.stringify(L1.labels) === JSON.stringify(L2.labels), "layout " + p.layoutId);
        });
        var nStudents = 0;
        Object.keys(D.students).forEach(function (id) {
          var a = D.students[id], b = E.students[id];
          if (!b) { check(false, "missing student " + id); return; }
          nStudents++;
          Object.keys(a).forEach(function (k) {
            if (k === "studentId" || k === "upn") return;
            check(String(a[k]) === String(b[k]), "student " + id + " " + k + ": " + b[k] + " vs " + a[k]);
          });
        });
        log("checked " + D.plans.length + " plans and " + nStudents + " students");
        log(fails ? "RESULT: FAILED (" + fails + " differences)" : "RESULT: PASSED – the extractor reproduces the export exactly");
      });
    }).catch(function (e) { log("RESULT: ERROR " + (e && e.stack || e)); });
  };
  document.body.appendChild(s);
})();
