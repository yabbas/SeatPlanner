/* Lesson start – runs in the page's own world on a GO 4 Schools register page (Attendance.aspx).
   Defines window.__spLesson with:
     read()      -> Promise of this lesson's register data, plus the last two weeks for this group
     describe()  -> the page's data structure only (names, types, counts – never values), for setting up
     fill(marks) -> puts the teacher's marks into the register form. The teacher then presses Save.
   It never saves anything itself.

   Built from a description of the page (the s_attendanceManager object and its m_… fields). Names that
   might differ are found by the shape of the data, not by exact name, and describe() shows what was
   found, so differences can be fixed. */
(function () {
  "use strict";
  if (window.__spLesson && window.__spLesson.version === 4) return;

  var DAY = 864e5;

  // ---------------------------------------------------------------- finding collections by shape
  function isObj(x) { return x !== null && typeof x === "object"; }
  // (objects from the hidden frame come from another window, so instanceof Date / Node would fail there)
  function isNode(x) { return isObj(x) && typeof x.nodeType === "number" && typeof x.nodeName === "string"; }
  function isDate(x) { return Object.prototype.toString.call(x) === "[object Date]"; }
  function itemsOf(v) { // an array of objects, or a dictionary of objects -> [{ key, item }]
    if (Array.isArray(v)) return v.length && isObj(v[0]) ? v.map(function (it, i) { return { key: i, item: it }; }) : null;
    if (isObj(v) && !isNode(v) && v !== window && !isDate(v)) {
      var ks = Object.keys(v);
      if (ks.length && ks.length < 200000 && isObj(v[ks[0]]) && !Array.isArray(v[ks[0]])) return ks.map(function (k) { return { key: k, item: v[k] }; });
    }
    return null;
  }
  // breadth-first over the manager's own properties (a few levels), returning every collection
  function collections(root) {
    var out = [], seen = [], queue = [{ v: root, path: "", depth: 0 }];
    while (queue.length) {
      var q = queue.shift();
      if (!isObj(q.v) || seen.indexOf(q.v) >= 0 || q.depth > 3) continue;
      seen.push(q.v);
      var its = q.depth ? itemsOf(q.v) : null;
      if (its) { out.push({ path: q.path, items: its }); continue; }
      var keys; try { keys = Object.keys(q.v); } catch (e) { continue; }
      if (keys.length > 500) continue;
      keys.forEach(function (k) {
        var v; try { v = q.v[k]; } catch (e) { return; }
        if (isObj(v) && !isNode(v) && !isDate(v) && v !== window) queue.push({ v: v, path: q.path ? q.path + "." + k : k, depth: q.depth + 1 });
      });
    }
    return out;
  }
  function find(cols, keys) {
    return cols.filter(function (c) { var f = c.items[0].item; return keys.every(function (k) { return k in f; }); })
      .sort(function (a, b) { return b.items.length - a.items.length; })[0] || null;
  }

  // ---------------------------------------------------------------- values
  function num(v) { if (v == null || v === "") return null; var n = Number(v); return isNaN(n) ? null : n; }
  function toDate(v) {
    if (v == null) return null;
    if (isDate(v)) return isNaN(v.getTime()) ? null : new Date(v.getTime());
    var s = String(v), m;
    if ((m = /\/Date\((-?\d+)/.exec(s))) return new Date(+m[1]);
    if ((m = /^(\d{4})-(\d\d)-(\d\d)/.exec(s))) return new Date(+m[1], +m[2] - 1, +m[3]);
    if ((m = /^(\d\d)[\/_](\d\d)[\/_](\d{4})/.exec(s))) return new Date(+m[3], +m[2] - 1, +m[1]);
    return null;
  }
  function ymd(d) { return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2); }
  function g4sDate(d) { return ("0" + d.getDate()).slice(-2) + "_" + ("0" + (d.getMonth() + 1)).slice(-2) + "_" + d.getFullYear() + "_00_00"; }
  function minutesOfDay(v) { // "08:50", "8:50:00", a /Date()/ or a number of minutes
    if (v == null) return null;
    if (typeof v === "number") return v > 24 * 60 ? null : v;
    var s = String(v), m;
    if ((m = /^(\d{1,2}):(\d\d)/.exec(s))) return +m[1] * 60 + +m[2];
    if ((m = /T(\d\d):(\d\d)/.exec(s))) return +m[1] * 60 + +m[2];
    var d = toDate(v); return d ? d.getHours() * 60 + d.getMinutes() : null;
  }
  function param(name, search) { var m = new RegExp("[?&]" + name + "=([^&#]*)", "i").exec(search || location.search); return m ? decodeURIComponent(m[1]) : null; }

  // ---------------------------------------------------------------- reading one register page's manager
  function readManager(mgr) {
    var cols = collections(mgr), r = { found: {} };
    var L = find(cols, ["m_studentID", "m_periodID", "m_ttClassID"]);
    var S = find(cols, ["m_studentID", "m_sessionNumber"]) || find(cols, ["m_studentID", "m_sessionAttendanceDataDictionary"]);
    var P = find(cols, ["m_periodNumber"]);
    var M = find(cols, ["m_code"]);
    var ST = find(cols, ["m_firstName", "m_lastName"]);
    // dates: a collection whose items have an id and a date
    var DT = cols.filter(function (c) {
      var f = c.items[0].item;
      return c !== L && c !== S && Object.keys(f).some(function (k) { return /date/i.test(k) && !/id$/i.test(k) && toDate(f[k]); });
    })[0] || null;
    [["lessons", L], ["sessions", S], ["periods", P], ["marks", M], ["students", ST], ["dates", DT]].forEach(function (x) { r.found[x[0]] = x[1] ? x[1].path + " (" + x[1].items.length + ")" : null; });

    // marks: GO 4 Schools keeps marks and their aliases (a school's own codes) in two dictionaries with separate ids.
    // m_attendanceMarkType: 0 not required, 1 present/late, 2 authorised absence, 3 approved off-site, 4 unauthorised, 5 missing
    r.marks = {};
    function addMark(id, it, parent) {
      r.marks[id] = { code: String(it.m_code == null ? "" : it.m_code), label: String(it.m_label || ""), needsMinutes: !!(parent || it).m_requireMinutesLate,
        type: (parent || it).m_attendanceMarkType != null ? num((parent || it).m_attendanceMarkType) : null,
        canWrite: it.m_canWriteMark != null ? !!it.m_canWriteMark && !it.m_systemOnly : it.m_aliasCanWriteMark != null ? !!it.m_aliasCanWriteMark && it.m_isAvailableForUse !== false && it.m_canUseForLessonAttendance !== false : null };
    }
    var MD = isObj(mgr.m_markIdDictionary) ? mgr.m_markIdDictionary : null, AD = isObj(mgr.m_markAliasIdDictionary) ? mgr.m_markAliasIdDictionary : null;
    if (MD) {
      Object.keys(MD).forEach(function (k) { var it = MD[k]; if (isObj(it)) addMark(String(it.m_id != null ? it.m_id : k), it); });
      if (AD) Object.keys(AD).forEach(function (k) { var it = AD[k]; if (!isObj(it)) return; var par = isObj(it.m_parent) ? it.m_parent : MD[it.m_parent]; addMark("a" + (it.m_id != null ? it.m_id : k), it, par || null); });
      r.found.marks = "m_markIdDictionary" + (AD ? " + m_markAliasIdDictionary" : "");
    } else if (M) M.items.forEach(function (e) { var it = e.item; addMark(String(it.m_id != null ? it.m_id : e.key), it); });
    // periods: a list of their own, or inside each date
    var plist = P ? P.items.map(function (e) { return e.item; }) : [];
    if (!plist.length && DT) DT.items.forEach(function (e) { var pl = e.item.m_periodDataList; if (Array.isArray(pl)) plist = plist.concat(pl); });
    if (!P && plist.length) r.found.periods = (DT ? DT.path : "") + "[].m_periodDataList (" + plist.length + ")";
    r.periods = plist.map(function (it) {
      return { id: String(it.m_id != null ? it.m_id : it.m_periodID), name: String(it.m_name || ("P" + it.m_periodNumber)), number: num(it.m_periodNumber), start: minutesOfDay(it.m_startTime), end: minutesOfDay(it.m_endTime), d: num(it.m_dateID) };
    });
    r.students = ST ? ST.items.map(function (e) {
      var it = e.item;
      return { id: String(it.m_id != null ? it.m_id : e.key), upn: it.m_UPN || "", first: it.m_firstName || "", last: it.m_lastName || "", year: it.m_yearGroup || "", reg: it.m_regGroup || "",
        quickNote: !!it.m_hasQuickNote, medical: !!it.m_hasMedicalNote, detention: !!it.m_hasManagedDetention, guest: !!it.m_isGuestStudent };
    }) : [];
    function rec(it, isSession) {
      var mk = it.m_attendanceMarkAliasID != null && r.marks["a" + it.m_attendanceMarkAliasID] ? "a" + it.m_attendanceMarkAliasID :
        it.m_attendanceMarkAliasID != null && !MD && r.marks[it.m_attendanceMarkAliasID] ? it.m_attendanceMarkAliasID : it.m_attendanceMarkID;
      var o = { s: String(it.m_studentID), d: num(it.m_dateID), m: mk == null ? null : String(mk), late: num(it.m_minutesLate) };
      if (isSession) o.n = num(it.m_sessionNumber); else { o.p = String(it.m_periodID); o.c = String(it.m_ttClassID); }
      return o;
    }
    r.lessons = L ? L.items.map(function (e) { return rec(e.item, false); }) : [];
    r.sessions = [];
    if (S) S.items.forEach(function (e) {
      var it = e.item, inner = it.m_sessionAttendanceDataDictionary;
      if (!isObj(inner)) { r.sessions.push(rec(it, true)); return; }
      Object.keys(inner).forEach(function (k) {
        var x = inner[k]; if (!isObj(x)) return;
        r.sessions.push(rec({ m_studentID: it.m_studentID, m_dateID: it.m_dateID, m_sessionNumber: x.m_sessionNumber != null ? x.m_sessionNumber : k,
          m_attendanceMarkID: x.m_attendanceMarkID, m_attendanceMarkAliasID: x.m_attendanceMarkAliasID, m_minutesLate: x.m_minutesLate }, true));
      });
    });
    r.dates = {};
    if (DT) DT.items.forEach(function (e) {
      var it = e.item, id = it.m_id != null ? it.m_id : it.m_dateID != null ? it.m_dateID : e.key;
      var k = Object.keys(it).filter(function (x) { return /date/i.test(x) && !/id$/i.test(x) && toDate(it[x]); })[0];
      if (k) r.dates[String(id)] = ymd(toDate(it[k]));
    });
    return r;
  }

  // the school's own list of codes, if the page has cached it
  function schema() {
    try {
      var raw = sessionStorage.getItem("Attendance_Schema");
      if (!raw) return null;
      var j = JSON.parse(raw), s = j && (j.data || j.value || j);
      var marks = s && s.attendance_marks;
      if (!Array.isArray(marks)) return null;
      return { marks: marks.map(function (m) { return { code: String(m.code), label: m.label || "", type: m.type_code || "" }; }),
        late: s.attendance_late && s.attendance_late.attendance_mark_codes || null };
    } catch (e) { return null; }
  }

  function dataSize(m) {
    var a = m.m_studentLessonAttendanceDataList, d = m.m_dateDataList;
    return (Array.isArray(a) ? a.length : 0) + (Array.isArray(d) ? d.length * 1000 : 0);
  }
  // the same register page for a date range, read in a hidden frame
  function readRange(grpid, from, to) {
    return new Promise(function (resolve) {
      var f = document.createElement("iframe"), done = false, t0 = Date.now();
      f.style.cssText = "position:absolute;left:-9999px;width:800px;height:600px;visibility:hidden";
      f.setAttribute("aria-hidden", "true");
      f.src = location.pathname + "?grpid=" + encodeURIComponent(grpid) + "&from=" + g4sDate(from) + "&to=" + g4sDate(to);
      function finish(v) { if (done) return; done = true; try { f.remove(); } catch (e) { /* gone */ } resolve(v); }
      // the page loads its data after it opens (LoadData): wait until the records stop arriving
      var lastSize = -1, steady = 0;
      (function poll() {
        if (done) return;
        var w = null; try { w = f.contentWindow; } catch (e) { /* not ready */ }
        var m = w && w.s_attendanceManager, size = m ? dataSize(m) : 0;
        if (size > 0) { steady = size === lastSize ? steady + 1 : 0; lastSize = size; }
        if (steady >= 2) { try { finish(readManager(m)); } catch (e) { finish(null); } return; }
        if (Date.now() - t0 > 40000) { try { finish(m && size ? readManager(m) : null); } catch (e) { finish(null); } return; }
        setTimeout(poll, 400);
      })();
      document.body.appendChild(f);
    });
  }

  // this teacher's lessons with this group this week, and the room of each, from their timetable (if a link to it
  // is on the page). GO 4 Schools draws the timetable after the page opens, so it's read in a hidden frame.
  // Each lesson is a box (div.tt_margin) holding the time, links to the subject and group, and the room as plain text.
  function roomOf(x) {
    var box = x.closest(".tt_margin"), el = x;
    if (!box) { for (var k = 0; k < 4 && el.parentElement && (el.textContent || "").trim().length < 15; k++) el = el.parentElement; box = el; }
    var texts = Array.prototype.filter.call(box.querySelectorAll(".tt_text"), function (t) { return !t.querySelector("a") && (t.textContent || "").trim(); });
    return texts.length ? texts[texts.length - 1].textContent.trim() : null;
  }
  function timetableLessons(grpid) {
    var a = document.querySelector('a[href*="Timetable.aspx"][href*="uid="]');
    if (!a) return Promise.resolve(null);
    return new Promise(function (resolve) {
      var f = document.createElement("iframe"), t0 = Date.now(), done = false;
      f.style.cssText = "position:absolute;left:-9999px;width:1400px;height:900px;visibility:hidden";
      f.setAttribute("aria-hidden", "true");
      f.src = a.href;
      function finish(v) { if (done) return; done = true; try { f.remove(); } catch (e) { /* gone */ } resolve(v); }
      var last = -1, steady = 0;
      (function poll() {
        if (done) return;
        var links = []; try { links = f.contentDocument ? f.contentDocument.querySelectorAll('a[href*="ttclid="]') : []; } catch (e) { /* not ready */ }
        if (links.length) { steady = links.length === last ? steady + 1 : 0; last = links.length; }
        if (steady >= 1 || (Date.now() - t0 > 15000)) {
          if (!links.length) { finish(null); return; }
          var ids = {}, rooms = {};
          Array.prototype.forEach.call(links, function (x) {
            var q = "?" + (x.getAttribute("href") || "").split("?")[1];
            if (param("grpid", q) !== String(grpid)) return;
            var id = param("ttclid", q); if (!id) return;
            ids[id] = 1;
            if (!rooms[id]) { var r = roomOf(x); if (r) rooms[id] = r; }
          });
          finish({ ids: Object.keys(ids), rooms: rooms });
          return;
        }
        setTimeout(poll, 400);
      })();
      document.body.appendChild(f);
    });
  }

  function groupName() {
    var cands = Array.prototype.map.call(document.querySelectorAll("h1, h2, h3, .pageTitle, .title, title"), function (e) { return (e.textContent || "").trim(); });
    for (var i = 0; i < cands.length; i++) { var m = /\b([A-Za-z]{0,2}\d{1,2}[A-Za-z0-9]*\/[A-Za-z0-9]+)\b/.exec(cands[i]); if (m) return m[1]; }
    return "";
  }

  function read() {
    var mgr = window.s_attendanceManager;
    if (!mgr) return Promise.resolve({ error: "This page doesn't look like a GO 4 Schools register. Open your lesson from your timetable and click its attendance (register) icon, then try again." });
    var grpid = param("grpid"), ttclid = param("ttclid");
    if (!grpid) return Promise.resolve({ error: "This register isn't for a teaching group. Open it from the lesson in your timetable (the attendance icon), then try again." });
    var now = new Date(), today;
    try { today = readManager(mgr); } catch (e) { return Promise.resolve({ error: "Couldn't read this register: " + e.message }); }
    var from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 14);
    return Promise.all([readRange(grpid, from, now), timetableLessons(grpid)]).then(function (res) {
      var range = res[0], tt = res[1];
      return {
        kind: "g4s-lesson", version: 1, readAt: now.toISOString(), host: location.host,
        group: { id: String(grpid), name: groupName() },
        lesson: { ttclid: ttclid ? String(ttclid) : null, date: ymd(now), nowMinutes: now.getHours() * 60 + now.getMinutes(), room: ttclid && tt && tt.rooms[ttclid] || null },
        today: today, range: range, timetableIds: tt ? tt.ids : null, timetableRooms: tt ? tt.rooms : null, schema: schema(),
        rangeFrom: ymd(from)
      };
    });
  }

  // ---------------------------------------------------------------- structure only, for setting up
  function shape(v) {
    if (v === null) return "null";
    if (Array.isArray(v)) return "array(" + v.length + ")";
    if (isDate(v)) return "Date";
    return typeof v;
  }
  function describe() {
    var out = [], mgr = window.s_attendanceManager;
    out.push("Page: " + location.pathname + "  query keys: " + (location.search.replace(/^\?/, "").split("&").map(function (p) { return p.split("=")[0]; }).join(", ") || "none"));
    if (!mgr) { out.push("No s_attendanceManager on this page."); return out.join("\n"); }
    var r = readManager(mgr);
    out.push("Found: " + Object.keys(r.found).map(function (k) { return k + " = " + (r.found[k] || "NOT FOUND"); }).join("; "));
    out.push("Lesson records with a mark: " + r.lessons.filter(function (x) { return x.m != null; }).length + " of " + r.lessons.length +
      "; distinct ttClassIDs: " + Object.keys(r.lessons.reduce(function (a, x) { a[x.c] = 1; return a; }, {})).length +
      "; this lesson's ttclid in them: " + (param("ttclid") ? r.lessons.some(function (x) { return x.c === String(param("ttclid")); }) : "no ttclid in the address"));
    out.push("Periods: " + r.periods.map(function (p) { return p.name + "(" + (p.start != null ? "start ok" : "no start") + ")"; }).join(", "));
    out.push("Mark codes: " + Object.keys(r.marks).map(function (k) { return r.marks[k].code; }).join(" "));
    out.push("Dates map entries: " + Object.keys(r.dates).length);
    out.push("Schema in sessionStorage: " + (schema() ? "yes" : "no"));
    out.push("", "s_attendanceManager (names and types only):");
    Object.keys(mgr).forEach(function (k) {
      var v; try { v = mgr[k]; } catch (e) { return; }
      var line = "  " + k + ": " + shape(v), its = itemsOf(v);
      if (its && its.length) line += "  item keys: " + Object.keys(its[0].item).map(function (x) { return x + ":" + shape(its[0].item[x]); }).join(", ");
      out.push(line);
    });
    var proto = Object.getPrototypeOf(mgr), methods = [];
    for (var p = proto; p && p !== Object.prototype; p = Object.getPrototypeOf(p)) Object.getOwnPropertyNames(p).forEach(function (n) { if (n !== "constructor" && typeof mgr[n] === "function") methods.push(n); });
    Object.keys(mgr).forEach(function (n) { if (typeof mgr[n] === "function") methods.push(n); });
    out.push("", "Manager methods: " + (methods.join(", ") || "none"));
    // the form: how a mark is entered (element names and classes only – no text)
    var sel = document.querySelectorAll("select").length, inp = document.querySelectorAll("input").length;
    out.push("", "Form: " + sel + " selects, " + inp + " inputs, " + document.querySelectorAll("table").length + " tables");
    var tables = Array.prototype.slice.call(document.querySelectorAll("table")).sort(function (a, b) { return b.rows.length - a.rows.length; });
    if (tables[0]) {
      var t = tables[0], row = Array.prototype.filter.call(t.rows, function (x) { return x.cells.length > 3; })[2] || t.rows[1];
      out.push("Biggest table: id=" + (t.id || "-") + " class=" + (t.className || "-") + " rows=" + t.rows.length);
      if (row) {
        out.push("A data row: <" + row.tagName.toLowerCase() + " " + attrNames(row) + ">  cells=" + row.cells.length);
        Array.prototype.slice.call(row.cells, 0, 10).forEach(function (td, i) { out.push("   cell " + i + ": " + skeleton(td, 0)); });
      }
    }
    var save = Array.prototype.filter.call(document.querySelectorAll("button, input[type=button], input[type=submit], a"), function (b) { return /save/i.test(b.textContent || b.value || ""); });
    out.push("Save controls: " + save.map(function (b) { return "<" + b.tagName.toLowerCase() + " " + attrNames(b) + ">"; }).join(" ") || "none found");
    return out.join("\n");
  }
  function attrNames(el) { // attribute names, plus id/class values (they're markup, not student data)
    return Array.prototype.map.call(el.attributes, function (a) {
      return /^(id|class|type|role|data-[\w-]*(type|kind|col|period))$/i.test(a.name) ? a.name + '="' + String(a.value).replace(/\d{3,}/g, "#").slice(0, 60) + '"' : a.name;
    }).join(" ");
  }
  function skeleton(el, depth) {
    var kids = Array.prototype.slice.call(el.children, 0, 4).map(function (c) { return depth < 3 ? skeleton(c, depth + 1) : "…"; });
    return "<" + el.tagName.toLowerCase() + (el.attributes.length ? " " + attrNames(el) : "") + ">" + (kids.length ? "[" + kids.join(" ") + "]" : "");
  }

  // ---------------------------------------------------------------- filling in the register (teacher presses Save)
  // Each adapter knows one register page: the test mock, and GO 4 Schools itself.
  var ADAPTERS = [{
    name: "mock",
    detect: function () { return !!document.querySelector("[data-mock-register]"); },
    fill: function (marks) {
      var res = { filled: 0, missing: [] };
      marks.forEach(function (m) {
        var row = document.querySelector('[data-mock-register] tr[data-sid="' + m.studentId + '"]');
        var s = row && row.querySelector("select.mark");
        if (!s || !Array.prototype.some.call(s.options, function (o) { return o.value === m.code; })) { res.missing.push(m.studentId); return; }
        s.value = m.code; s.dispatchEvent(new Event("change", { bubbles: true }));
        var mins = row.querySelector("input.mins");
        if (mins) { mins.value = m.minutesLate != null ? m.minutesLate : ""; mins.dispatchEvent(new Event("change", { bubbles: true })); }
        res.filled++;
      });
      return res;
    }
  }];
  // GO 4 Schools: every lesson record has SetMarkByCode / SetMinutesLate, which check the code is valid and allowed
  // for this user, update the cell and flag the change for the page's own Save button. Nothing is saved here.
  ADAPTERS.push({
    name: "go4schools",
    detect: function () {
      var m = window.s_attendanceManager, l = m && m.m_studentLessonAttendanceDataList;
      return !!(Array.isArray(l) && l.length && typeof l[0].SetMarkByCode === "function");
    },
    fill: function (marks, where) {
      var m = window.s_attendanceManager, res = { filled: 0, missing: [], readOnly: [] };
      if (!where || where.d == null || where.p == null) throw new Error("which lesson to fill in wasn't given");
      var recs = m.m_studentLessonAttendanceDataList.filter(function (r) { return String(r.m_dateID) === String(where.d) && String(r.m_periodID) === String(where.p); });
      if (where.c) { var same = recs.filter(function (r) { return String(r.m_ttClassID) === String(where.c); }); if (same.length) recs = same; }
      var by = {}; recs.forEach(function (r) { by[String(r.m_studentID)] = r; });
      function codeNow(r) {
        var al = r.m_attendanceMarkAliasID != null && m.m_markAliasIdDictionary ? m.m_markAliasIdDictionary[r.m_attendanceMarkAliasID] : null;
        var mk = al || (m.m_markIdDictionary ? m.m_markIdDictionary[r.m_attendanceMarkID] : null);
        return mk ? String(mk.m_code).toUpperCase() : null;
      }
      marks.forEach(function (mk) {
        var r = by[String(mk.studentId)];
        if (!r) { res.missing.push(mk.studentId); return; }
        try { if (typeof r.IsReadOnly === "function" && r.IsReadOnly()) { res.readOnly.push(mk.studentId); return; } } catch (e) { /* carry on */ }
        try { r.SetMarkByCode(String(mk.code)); } catch (e) { res.missing.push(mk.studentId); return; }
        if (codeNow(r) !== String(mk.code).toUpperCase()) { res.missing.push(mk.studentId); return; }
        if (mk.minutesLate != null && typeof r.SetMinutesLate === "function") { try { r.SetMinutesLate(mk.minutesLate); } catch (e) { /* the mark is in; minutes can be typed */ } }
        res.filled++;
      });
      return res;
    }
  });
  function fill(marks, where) {
    var a = ADAPTERS.filter(function (x) { try { return x.detect(); } catch (e) { return false; } })[0];
    if (!a) return { ok: false, reason: "unverified" };
    try { var r = a.fill(marks || [], where); return { ok: true, adapter: a.name, filled: r.filled, missing: r.missing.concat(r.readOnly || []) }; }
    catch (e) { return { ok: false, reason: "error", error: e.message }; }
  }

  // ---------------------------------------------------------------- behaviour (on request)
  // GO 4 Schools keeps behaviour on its web service, one student at a time. A student's page carries the service's
  // addresses (apiUrlLookup) and the signed-in teacher's access token, so one student's page is opened in a hidden
  // frame to pick them up; then each student's events are read. Read-only: GET requests to GO 4 Schools only.
  function signIn(sid) {
    if (window.apiUrlLookup && window.accessToken) return Promise.resolve({ lookup: window.apiUrlLookup, token: String(window.accessToken) });
    return new Promise(function (resolve) {
      var f = document.createElement("iframe"), t0 = Date.now(), done = false;
      f.style.cssText = "position:absolute;left:-9999px;width:800px;height:600px;visibility:hidden";
      f.setAttribute("aria-hidden", "true");
      f.src = "/schools/Student.aspx?sid=" + encodeURIComponent(sid);
      function finish(v) { if (done) return; done = true; try { f.remove(); } catch (e) { /* gone */ } resolve(v); }
      (function poll() {
        try { var w = f.contentWindow; if (w && w.apiUrlLookup && w.accessToken) { finish({ lookup: w.apiUrlLookup, token: String(w.accessToken) }); return; } } catch (e) { /* not ready */ }
        if (Date.now() - t0 > 20000) { finish(null); return; }
        setTimeout(poll, 300);
      })();
      document.body.appendChild(f);
    });
  }
  function behaviour(ids, opts) {
    opts = opts || {};
    var days = opts.days || 28;
    ids = (ids || []).map(String);
    if (!ids.length) return Promise.resolve({ ok: false, error: "No students to look up." });
    return signIn(ids[0]).then(function (s) {
      if (!s) return { ok: false, error: "Couldn't reach GO 4 Schools' behaviour data. Check you're still signed in to GO 4 Schools, then try again." };
      function url(key, sid) {
        var u = s.lookup[key]; if (typeof u !== "string") return null;
        if (sid == null) return u;
        var v = u.replace(/(\/student-id\/)\d+/i, "$1" + encodeURIComponent(sid));
        return v === u && u.indexOf("/" + sid) < 0 ? null : v;
      }
      function get(u) {
        if (!u) return Promise.reject(new Error("address not found"));
        return fetch(u, { headers: { Authorization: "Bearer " + s.token }, credentials: "omit" }).then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); });
      }
      return get(url("Behaviour_Classification")).then(function (cl) {
        var types = {}, groups = (cl && cl.behaviour_classification && cl.behaviour_classification.behaviour_classification_groups) || [];
        groups.forEach(function (g) {
          (g.event_types || []).forEach(function (t) { var id = isObj(t) ? t.id : t; types[id] = { name: String(isObj(t) && t.name || g.name || ""), category: String(g.name || ""), score: num(g.score) || 0 }; });
        });
        var since = Date.now() - days * DAY, out = {}, failed = [], settings = null, queue = ids.slice();
        function worker() {
          if (!queue.length) return Promise.resolve();
          var sid = queue.shift();
          return get(url("Behaviour_Student", sid)).then(function (j) {
            var cs = j && j.client_behaviour_settings;
            if (!settings && cs) settings = { detentions: !!cs.enable_managed_detentions };
            var ev = (j && j.student_behaviour_events && j.student_behaviour_events.events) || [];
            out[sid] = ev.filter(function (e) { var t = e.event_date && Date.parse(e.event_date); return !e.cancelled && t && t >= since; }).map(function (e) {
              var t = types[e.event_type_id] || { name: "", category: "", score: 0 };
              // only what's needed at the start of a lesson: no home notes, no other students' names
              return { at: String(e.event_date), type: t.name, category: t.category, score: t.score, subject: String(e.subject_name || ""), subjectCode: String(e.subject_code || ""),
                group: String(e.group_name || ""), by: String(e.created_by_name || ""), note: String(e.school_notes || "").slice(0, 300) };
            });
          }, function () { failed.push(sid); }).then(worker);
        }
        return Promise.all([worker(), worker(), worker(), worker()]).then(function () {
          return { ok: true, readAt: new Date().toISOString(), days: days, typesKnown: Object.keys(types).length, students: out, failed: failed, settings: settings };
        });
      }).catch(function (e) { return { ok: false, error: "GO 4 Schools didn't return behaviour data (" + e.message + ")." }; });
    });
  }

  window.__spLesson = { version: 4, read: read, describe: describe, fill: fill, behaviour: behaviour };
})();
