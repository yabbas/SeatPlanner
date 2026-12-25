/* Mock GO 4 Schools register (Attendance.aspx), for testing Lesson start. (The timetable is made by server.py.)
   Builds window.s_attendanceManager in the shape described for the real page, for one teaching group
   from the export (?grpid=…), with made-up marks for the date range (?from=DD_MM_YYYY_00_00&to=…).
   This group's lessons are Mon P2, Wed P4 and Thu/Fri P3 (ttClassID 7001–7003, the same every week);
   other periods are other subjects in smaller sets. Marks are invented, seeded so every run is the same:
     • the 1st student is absent all of today (AM mark I),
     • the 2nd was present this morning (a "missing now" case if marked absent),
     • the 3rd missed this group's last lesson (N),
     • the 4th was late to this group's lessons twice (L, with minutes).
   Also a form to fill in (one select per student for this lesson) with a Save button that only says "saved". */
(function () {
  "use strict";
  function param(n) { var m = new RegExp("[?&]" + n + "=([^&#]*)").exec(location.search); return m ? decodeURIComponent(m[1]) : null; }
  function parseD(s) { var m = /^(\d\d)_(\d\d)_(\d{4})/.exec(s || ""); return m ? new Date(+m[3], +m[2] - 1, +m[1]) : null; }
  function dayNo(d) { return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5); }
  var rnd = (function (seed) { return function () { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }; })(42);
  var CODES = ["/", "\\", "L", "U", "N", "O", "I", "M", "R", "C", "E", "G", "B", "V", "P", "W", "X", "#"];
  var markId = {}; CODES.forEach(function (c, i) { markId[c] = 100 + i; });
  var PERIODS = [{ n: 1, s: "08:50", e: "09:50" }, { n: 2, s: "09:50", e: "10:50" }, { n: 3, s: "11:10", e: "12:10" }, { n: 4, s: "12:10", e: "13:10" }, { n: 5, s: "14:00", e: "15:00" }];
  var CLASS_SLOTS = { 1: { 2: 7001 }, 3: { 4: 7002 }, 4: { 3: 7003 }, 5: { 3: 7003 } }; // weekday -> period -> ttClassID

  fetch("/mock/export.json").then(function (r) { return r.json(); }).then(function (D) {
    var grpid = param("grpid"), ttclid = param("ttclid");
    var plans = D.plans.filter(function (p) { return String(p.groupId) === String(grpid); });
    if (!plans.length) { document.body.textContent = "No such group"; return; }
    var ids = []; plans.forEach(function (p) { p.placements.forEach(function (q) { if (ids.indexOf(String(q.studentId)) < 0) ids.push(String(q.studentId)); }); });
    ids.sort(function (a, b) { return +a - +b; }); // the same order as the register's student list
    var today = new Date(), from = parseD(param("from")) || today, to = parseD(param("to")) || today;
    var nowMin = today.getHours() * 60 + today.getMinutes();
    var lessons = [], sessions = [], dates = [];
    for (var d = new Date(from); d <= to; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
      var wd = d.getDay(); if (wd === 0 || wd === 6) continue;
      var did = dayNo(d), isToday = dayNo(d) === dayNo(today);
      var dayDate = new Date(d.getFullYear(), d.getMonth(), d.getDate());
      dates.push({ m_id: did, m_date: dayDate, m_attendanceRequired: true, m_attendanceDataIsReadOnly: !isToday,
        m_periodDataList: PERIODS.map(function (p) { var st = p.s.split(":"), en = p.e.split(":"); return { m_dateID: did, m_id: did * 10 + p.n, m_name: "P" + p.n, m_periodNumber: p.n,
          m_startTime: new Date(dayDate.getFullYear(), dayDate.getMonth(), dayDate.getDate(), +st[0], +st[1]), m_endTime: new Date(dayDate.getFullYear(), dayDate.getMonth(), dayDate.getDate(), +en[0], +en[1]) }; }) });
      ids.forEach(function (sid, si) {
        var allDayOff = isToday && si === 0;
        var sdict = {};
        ["AM", "PM"].forEach(function (x, k) {
          var past = !isToday || (k === 0 ? nowMin > 9 * 60 : nowMin > 13 * 60 + 40);
          sdict[k + 1] = { m_sessionNumber: k + 1, m_attendanceMarkID: past ? markId[allDayOff ? "I" : k ? "\\" : "/"] : undefined, m_attendanceMarkAliasID: undefined, m_minutesLate: undefined, m_comments: "" };
        });
        sessions.push({ m_dateID: did, m_studentID: +sid, m_studentNotOnRoll: false, m_sessionAttendanceDataDictionary: sdict });
        PERIODS.forEach(function (p) {
          var cls = CLASS_SLOTS[wd] && CLASS_SLOTS[wd][p.n];
          var tt = cls || 8000 + p.n * 10 + (si % 3); // other subjects: three smaller sets
          var start = +p.s.slice(0, 2) * 60 + +p.s.slice(3);
          var marked = !isToday || nowMin > start + 10;
          if (isToday && cls && String(cls) === String(ttclid)) marked = false; // this lesson: not taken yet
          var code = "/", late = null, r = rnd();
          if (allDayOff) code = "I";
          else if (cls && si === 2 && dayNo(today) - did <= 7 && !isToday && lastClassDay(today) === did) code = "N";
          else if (cls && si === 3 && r < 0.5) { code = "L"; late = 4 + Math.floor(r * 20); }
          else if (r < 0.03) code = "N"; else if (r < 0.06) { code = "L"; late = 3 + Math.floor(r * 100); }
          lessons.push({ m_studentID: +sid, m_dateID: did, m_periodID: did * 10 + p.n, m_ttClassID: tt, m_attendanceMarkID: marked ? markId[code] : null, m_attendanceMarkAliasID: null, m_minutesLate: marked ? late : null, m_comments: "", m_enteredByAO: false, m_enteredBySM: false, m_enteredByBM: false });
        });
      });
    }
    var students = {};
    ids.forEach(function (sid, i) {
      var s = D.students[sid] || {};
      students[sid] = { m_id: +sid, m_UPN: s.UPN || "", m_firstName: s["First name"] || "", m_lastName: s["Last name"] || "", m_yearGroup: s["Student year group"] || "", m_regGroup: s["Registration group"] || "",
        m_hasQuickNote: s["Student has a quick note"] === "Yes", m_hasMedicalNote: s["Student has a medical quick note"] === "Yes", m_hasManagedDetention: i === 5, m_isGuestStudent: false, m_photoUrlQueryString: "" };
    });
    var MTYPE = { "/": 1, "\\": 1, L: 1, U: 4, N: 4, O: 4, G: 4, I: 2, M: 2, R: 2, C: 2, E: 2, B: 3, V: 3, P: 3, W: 3, X: 0, "#": 0 };
    var marks = {}; CODES.forEach(function (c) { marks[markId[c]] = { m_id: markId[c], m_code: c, m_label: "Code " + c, m_requireMinutesLate: c === "L", m_requireNote: false, m_attendanceMarkType: MTYPE[c], m_canWriteMark: ["/", "\\", "L", "N", "I", "C", "E"].indexOf(c) >= 0, m_systemOnly: false }; });
    function Mgr() {}
    Mgr.prototype.SaveChanges = function () {};
    var mgr = new Mgr();
    mgr.m_studentLessonAttendanceDataList = lessons; mgr.m_studentSessionAttendanceDataList = sessions;
    mgr.m_studentDataDictionary = students;
    mgr.m_markIdDictionary = marks; mgr.m_markAliasIdDictionary = {}; mgr.m_dateDataList = dates;
    window.s_attendanceManager = mgr;
    try { sessionStorage.setItem("Attendance_Schema", JSON.stringify({ attendance_marks: CODES.map(function (c) { return { code: c, label: "Code " + c, type_code: "", aliases: [] }; }) })); } catch (e) { /* no storage */ }

    // the visible page: heading, staff timetable link, and this lesson's form
    var groupName = plans[0].group;
    var h = '<h2>Attendance – ' + esc(groupName) + '</h2><p><a href="/schools/Timetable.aspx?tt_t=1&uid=77&hptkn=true">My timetable</a></p>';
    if (ttclid) {
      h += '<table data-mock-register><thead><tr><th>Student</th><th>Mark</th><th>Late (mins)</th></tr></thead><tbody>' + ids.map(function (sid) {
        var s = students[sid];
        return '<tr data-sid="' + sid + '"><td>' + esc(s.m_lastName + ", " + s.m_firstName) + '</td><td><select class="mark"><option value=""></option>' + CODES.map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + "</option>"; }).join("") + '</select></td><td><input class="mins" type="number" min="0" style="width:60px"></td></tr>';
      }).join("") + '</tbody></table><p><button id="save">Save</button> <span id="status">There are no changes to save</span></p>';
    }
    document.body.innerHTML = h;
    document.addEventListener("change", function () { var st = document.getElementById("status"); if (st) st.textContent = "You have unsaved changes"; });
    var sv = document.getElementById("save"); if (sv) sv.onclick = function () { document.getElementById("status").textContent = "Saved (mock – nothing was stored)"; };
  });
  function lastClassDay(today) { // the most recent day before today with one of this group's lessons
    for (var k = 1; k < 10; k++) { var d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - k), wd = d.getDay(); if (CLASS_SLOTS[wd]) return dayNo(d); }
    return null;
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
})();
