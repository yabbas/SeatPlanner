/* Lesson start – check seats while calling the register, and see what to know at the start of a lesson.
   Data: this lesson's GO 4 Schools register (and the last two weeks for the group), read by
   register-reader.js and handed over by background.js; seating from Seat Planner's saved classes
   (same browser storage). Read-only: Seat Planner's data is never changed here, and marks only go
   into GO 4 Schools when the teacher asks – and then only into the form; the teacher presses Save. */
(function () {
  "use strict";
  var E = window.SeatEngine, Store = window.SeatStore;
  var TEST = window.__SP_LESSON_TEST || null;
  var IN_EXT = !TEST && !!(window.chrome && chrome.runtime && chrome.runtime.id);
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }

  // ---------------------------------------------------------------- attendance codes (England, DfE)
  var TYPE = { "/": "present", "\\": "present", L: "late", U: "late",
    I: "absent", M: "absent", R: "absent", S: "absent", T: "absent", C: "absent", C1: "absent", C2: "absent", E: "absent", H: "absent", J1: "absent", G: "absent", O: "absent", N: "absent", Q: "absent",
    B: "away", K: "away", P: "away", V: "away", W: "away", D: "away", J: "away", IC: "away",
    X: "none", Y: "none", Y1: "none", Y2: "none", Y3: "none", Y4: "none", Y5: "none", Y6: "none", Y7: "none", Z: "none", "#": "none", OT: "none", "-": "none" };
  var LABEL = { "/": "present", "\\": "present", L: "late (before the register closed)", U: "late (after the register closed)", N: "no reason yet", O: "unauthorised", G: "unauthorised holiday",
    I: "illness", M: "medical appointment", R: "religious observance", S: "study leave", T: "traveller absence", C: "authorised (other)", C1: "authorised – performance", C2: "authorised – part-time timetable", E: "suspended / excluded",
    H: "authorised holiday", J1: "interview", B: "off-site education", K: "other provision", P: "sporting activity", V: "educational visit", W: "work experience", D: "dual registered",
    X: "not required", Z: "not on roll", "#": "school closed", IC: "iClass", OT: "off timetable" };
  var SCHOOL_TYPE = {}, WRITABLE = null; // from the register: code -> type, and the codes a teacher may enter
  var TYPE_NO = { 0: "none", 1: "present", 2: "absent", 3: "away", 4: "absent", 5: "none" };
  function typeOf(code) {
    if (code == null) return null;
    if (code === "L" || code === "U") return "late";
    return SCHOOL_TYPE[code] || TYPE[code] || (/^Y\d$/.test(code) ? "none" : "other");
  }

  // ---------------------------------------------------------------- reading the hand-off (pure – tested separately)
  function analyse(d) {
    var T = d.today, R = d.range || null, ttclid = d.lesson.ttclid;
    var markCode = {};
    [R, T].forEach(function (x) { if (x) Object.keys(x.marks).forEach(function (k) {
      var mk = x.marks[k]; markCode[k] = mk.code;
      if (mk.type != null && TYPE_NO[mk.type] && !(mk.code in TYPE)) SCHOOL_TYPE[mk.code] = TYPE_NO[mk.type];
      if (mk.canWrite != null) { WRITABLE = WRITABLE || {}; if (mk.canWrite) WRITABLE[mk.code] = 1; }
      if (mk.label && !LABEL[mk.code]) LABEL[mk.code] = mk.label.toLowerCase();
    }); });
    function codeOf(id) { return id == null ? null : markCode[id] != null ? markCode[id] : "?"; }
    var cnt = {};
    T.lessons.concat(T.sessions).forEach(function (r) { cnt[r.d] = (cnt[r.d] || 0) + 1; });
    var todayD = Object.keys(cnt).sort(function (a, b) { return cnt[b] - cnt[a]; })[0];
    todayD = todayD == null ? null : +todayD;
    // periods in order
    // period ids can be different for every date, so periods are put in order by their number (or start time)
    var per = {}, all = T.periods.concat(R ? R.periods : []);
    var key = function (p) { return p.number != null ? p.number : p.start != null ? p.start / 1000 : 99; };
    all.forEach(function (p) { if (!per[p.id]) per[p.id] = { id: p.id, name: p.name, start: p.start, end: p.end, ord: key(p), d: p.d }; });
    var plist = T.periods.slice().sort(function (a, b) { return key(a) - key(b); });
    if (!plist.length && R) plist = R.periods.slice().sort(function (a, b) { return key(a) - key(b); });
    function ord(pid) { return per[pid] ? per[pid].ord : 99; }
    var lessons = (R ? R.lessons.filter(function (r) { return r.d !== todayD; }) : []).concat(T.lessons);
    var sessions = (R ? R.sessions.filter(function (r) { return r.d !== todayD; }) : []).concat(T.sessions);
    var dates = {}; [R, T].forEach(function (x) { if (x && x.dates) Object.keys(x.dates).forEach(function (k) { dates[k] = x.dates[k]; }); });
    // this lesson's period
    var cur = ttclid ? T.lessons.filter(function (r) { return r.c === ttclid && r.d === todayD; })[0] : null, curP = cur ? cur.p : null;
    if (!curP && plist.length) {
      var now = d.lesson.nowMinutes, best = plist.filter(function (p) { return p.start != null && p.start <= now + 15 && (p.end == null || now < p.end); })[0] ||
        plist.filter(function (p) { return p.start != null && p.start > now; })[0] || plist[plist.length - 1];
      curP = best.id;
    }
    // which lessons are this class's: by lesson id (this one, and those on the teacher's timetable), or – if the ids
    // don't repeat from week to week – any lesson where nearly the whole group was together
    var students = T.students, size = students.filter(function (s) { return !s.guest; }).length || students.length || 1;
    var ids = {}; if (ttclid) ids[ttclid] = 1; (d.timetableIds || []).forEach(function (x) { ids[String(x)] = 1; });
    var keyCount = {}; lessons.forEach(function (r) { var k = r.d + "|" + r.p + "|" + r.c; keyCount[k] = (keyCount[k] || 0) + 1; });
    var idsRepeat = lessons.some(function (r) { return r.d !== todayD && ids[r.c]; });
    function isClass(r) { return ids[r.c] ? true : !idsRepeat && keyCount[r.d + "|" + r.p + "|" + r.c] >= 0.75 * size; }
    var byS = {};
    students.forEach(function (s) { byS[s.id] = { s: s, today: [], am: null, pm: null, cls: [] }; });
    sessions.forEach(function (r) {
      var x = byS[r.s]; if (!x || r.d !== todayD) return;
      var c = codeOf(r.m), o = { code: c, type: typeOf(c), late: r.late };
      if (r.n === 1) x.am = o; else if (r.n === 2) x.pm = o;
    });
    var classKeys = {};
    lessons.forEach(function (r) {
      var x = byS[r.s]; if (!x) return;
      var c = codeOf(r.m), o = { d: r.d, p: r.p, code: c, type: typeOf(c), late: r.late, period: per[r.p] ? per[r.p].name : "" };
      var later = r.d === todayD && ord(r.p) >= ord(curP);
      if (r.d === todayD && !later) x.today.push(o);
      if (!later && isClass(r)) { x.cls.push(o); classKeys[r.d + "|" + r.p] = 1; }
    });
    var list = students.slice().sort(function (a, b) { return (a.last || "").localeCompare(b.last || "") || (a.first || "").localeCompare(b.first || ""); });
    list.forEach(function (s) {
      var x = byS[s.id];
      x.today.sort(function (a, b) { return ord(a.p) - ord(b.p); });
      x.cls.sort(function (a, b) { return b.d - a.d || ord(b.p) - ord(a.p); });
      x.last = x.cls.filter(function (o) { return o.code != null; })[0] || null;
      x.missedLast = !!(x.last && (x.last.type === "absent" || x.last.type === "away"));
      x.lates = x.cls.filter(function (o) { return o.type === "late"; });
      x.lateMins = x.lates.reduce(function (a, o) { return a + (o.late || 0); }, 0);
      x.lateToday = x.today.filter(function (o) { return o.type === "late"; });
      x.presentEarlier = x.today.some(function (o) { return o.type === "present" || o.type === "late"; }) || !!(x.am && (x.am.type === "present" || x.am.type === "late"));
      x.awayToday = !x.presentEarlier && !!(x.am && (x.am.type === "absent" || x.am.type === "away"));
    });
    function dateLabel(dId) {
      var s = dates[dId]; if (!s) return "";
      var p = s.split("-"), dt = new Date(+p[0], +p[1] - 1, +p[2]);
      return dt.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
    }
    return { students: list, byS: byS, periods: plist, curP: curP, curPeriod: per[curP] || null, todayD: todayD, dateLabel: dateLabel,
      classLessons: Object.keys(classKeys).length, method: idsRepeat ? "lesson ids" : "whole-group lessons", group: d.group, lesson: d.lesson, readAt: d.readAt,
      codes: Object.keys(markCode).map(function (k) { return markCode[k]; }).filter(function (c, i, a) { return c && a.indexOf(c) === i; }) };
  }
  window.LessonCore = { analyse: analyse, typeOf: typeOf };

  // ---------------------------------------------------------------- state
  var M = null, HAND = null, PL = null; // model, hand-off envelope, Seat Planner match
  var S = { marks: {}, moves: [] };     // this lesson's marks and "sitting elsewhere" moves
  var ui = { plan: null, moving: null, sensUntil: 0, proj: false, menuFor: null, restArm: 0, fillArm: false };
  var VIEW = loadJSON(localStorage, "sp-lesson-view") || { today: true, lates: true, missed: true };
  var CATCHUP = loadJSON(localStorage, "sp-lesson-catchup") || {};
  function loadJSON(st, k) { try { return JSON.parse(st.getItem(k) || "null"); } catch (e) { return null; } }
  function saveJSON(st, k, v) { try { st.setItem(k, JSON.stringify(v)); } catch (e) { /* storage full or off */ } }
  function lessonKey() { return "sp-lesson:" + M.group.id + ":" + (M.lesson.ttclid || M.curP) + ":" + M.lesson.date; }
  function saveSession() { saveJSON(sessionStorage, lessonKey(), S); }

  function shortName(s) { return s.first + (s.last ? " " + s.last.charAt(0) + "." : ""); }
  function fullName(s) { return s.first + " " + s.last; }
  function fmtTime(m) { return m == null ? "" : Math.floor(m / 60) + ":" + ("0" + (m % 60)).slice(-2); }

  // ---------------------------------------------------------------- start
  function start() {
    getHandoff().then(function (env) {
      if (!env || env.error) return fail(env && env.error);
      HAND = env;
      if (env.lesson.error) return fail(env.lesson.error);
      M = analyse(env.lesson);
      var saved = loadJSON(sessionStorage, lessonKey()); if (saved && saved.marks) S = saved;
      var savedBH = loadJSON(sessionStorage, bhKey()); if (savedBH && savedBH.ok) setBH(savedBH);
      return loadPlanner().then(function (state) {
        PL = matchClass(state);
        var opts = planOptions(), remembered = localStorage.getItem(planMemKey());
        ui.plan = (opts.filter(function (o) { return o.key === remembered; })[0] || opts[0]).key;
        setUp(); renderAll();
        document.body.classList.remove("loading");
      });
    }).catch(function (e) { console.error(e); fail("Something went wrong: " + e.message); });
  }
  function getHandoff() {
    if (TEST) return Promise.resolve({ lesson: TEST.data, tabId: 1 });
    var m = /lesson=([\w-]+)/.exec(location.hash), token = m && m[1];
    if (!token) return Promise.resolve({ error: "Open Lesson start from the Seat Planner button on a GO 4 Schools register." });
    var cached = loadJSON(sessionStorage, "sp-lesson-data:" + token);
    if (cached) return Promise.resolve(cached);
    return new Promise(function (resolve) {
      chrome.runtime.sendMessage({ type: "take-handoff", token: token }, function (res) {
        if (chrome.runtime.lastError || !res || !res.data) { resolve({ error: "This lesson has expired. Click the Seat Planner button on the register again." }); return; }
        saveJSON(sessionStorage, "sp-lesson-data:" + token, res.data);
        resolve(res.data);
      });
    });
  }
  function loadPlanner() {
    if (TEST) return Promise.resolve(TEST.state || null);
    return Store ? Store.load().catch(function () { return null; }) : Promise.resolve(null);
  }
  function fail(msg) {
    document.body.classList.remove("loading");
    document.querySelector("main").innerHTML = '<div class="errorbox"><h2>Lesson start</h2><p>' + esc(msg || "Couldn't open this lesson.") + "</p></div>";
    document.querySelector("header .hdtools").style.display = "none";
  }

  // ---------------------------------------------------------------- Seat Planner classes and plans
  // A group can have more than one Seat Planner class – one per room when it's taught in two rooms (e.g. shared with
  // a colleague). The one in this lesson's room (read from the teacher's timetable) comes first.
  var CANDS = [];
  function normRoom(r) { return String(r || "").toLowerCase().replace(/^room\s*/, "").replace(/[\s\-_.]/g, ""); }
  function classRoom(c) { return c && c.source ? c.source.room || "" : ""; }
  function matchClass(state) {
    CANDS = [];
    if (!state || !state.classes) return null;
    var reg = M.students.map(function (s) { return "g" + s.id; }), room = normRoom(M.lesson.room);
    Object.keys(state.classes).forEach(function (id) {
      var c = state.classes[id], have = {};
      (c.students || []).forEach(function (s) { have[s.id] = s; });
      var n = reg.filter(function (x) { return have[x]; }).length;
      var inRoom = !!room && normRoom(classRoom(c)) === room;
      var score = n + (c.source && M.group.name && c.source.group === M.group.name ? 0.5 : 0) + (inRoom ? reg.length : 0);
      if (n >= Math.max(2, reg.length * 0.5)) CANDS.push({ id: id, c: c, by: have, score: score, inRoom: inRoom });
    });
    CANDS.sort(function (a, b) { return b.score - a.score; });
    return CANDS[0] || null;
  }
  function planOptions() {
    var o = [], multi = CANDS.length > 1;
    CANDS.forEach(function (cand) {
      var c = cand.c, pre = multi ? cand.id + ":" : "", room = classRoom(c) || c.name, lab = function (t) { return multi ? room + " – " + t : t; };
      var cur = {}, any = false;
      c.students.forEach(function (s) { if (s.seatRow != null && s.seatCol != null) { cur[s.id] = "r" + (s.seatRow - 1) + "c" + (s.seatCol - 1); any = true; } });
      if (any && c.layout) o.push({ key: pre + "g4s", label: lab("Current seats (GO 4 Schools)"), layout: c.layout, plan: cur });
      if (c.plan && c.layout) o.push({ key: pre + "plan", label: lab("Seat Planner's plan"), layout: c.layout, plan: c.plan });
      (c.saved || []).forEach(function (s, i) { if (s.plan) o.push({ key: pre + "saved" + i, label: lab("Saved: " + s.name), layout: s.layout || c.layout, plan: s.plan }); });
    });
    o.push({ key: "list", label: "No plan – register order", layout: null, plan: null });
    return o;
  }
  // the seating chosen is remembered for this lesson slot (lesson ids repeat each week), else for the group
  function planMemKey() { return "sp-lesson-plan:" + M.group.id + ":" + (M.lesson.ttclid || ""); }
  function curOpt() { var o = planOptions(); return o.filter(function (x) { return x.key === ui.plan; })[0] || o[0]; }
  function seatIds(L) { var ok = {}; if (L) for (var r = 0; r < L.rows; r++) for (var c = 0; c < L.cols; c++) if (L.cells[r * L.cols + c] === "seat") ok["r" + r + "c" + c] = 1; return ok; }
  function occupancy(opt) {
    var occ = {}, seatOf = {}, ok = seatIds(opt.layout);
    if (opt.plan) M.students.forEach(function (s) { var seat = opt.plan["g" + s.id]; if (seat && ok[seat] && occ[seat] == null) { occ[seat] = s.id; seatOf[s.id] = seat; } });
    if (opt.layout) S.moves.forEach(function (mv) {
      var sid = mv[0], to = mv[1]; if (!ok[to] || !M.byS[sid]) return;
      var from = seatOf[sid], other = occ[to]; if (other === sid) return;
      if (from) delete occ[from];
      if (other != null) { if (from) { occ[from] = other; seatOf[other] = from; } else delete seatOf[other]; }
      occ[to] = sid; seatOf[sid] = to;
    });
    return { occ: occ, seatOf: seatOf };
  }
  function plannerStudent(sid) { return PL && PL.by["g" + sid] || null; }

  // ---------------------------------------------------------------- rendering
  function setUp() {
    var p = M.curPeriod, date = new Date(), cname = M.group.name || (PL && PL.c.source && PL.c.source.group) || (PL && PL.c.name) || "This class";
    $("lessonTitle").textContent = cname;
    $("lessonSub").textContent = [p ? p.name + (p.start != null ? " · " + fmtTime(p.start) + (p.end != null ? "–" + fmtTime(p.end) : "") : "") : "",
      M.lesson.room ? "Room " + M.lesson.room.replace(/^room\s*/i, "") : "", date.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }), M.students.length + " on the register"].filter(Boolean).join(" · ");
    document.title = cname + " – Lesson start";
    $("planSel").innerHTML = planOptions().map(function (o) { return '<option value="' + esc(o.key) + '"' + (o.key === ui.plan ? " selected" : "") + ">" + esc(o.label) + "</option>"; }).join("");
    Array.prototype.forEach.call(document.querySelectorAll("[data-view]"), function (cb) { cb.checked = VIEW[cb.getAttribute("data-view")] !== false; });
    $("sourceNote").textContent = "Register read at " + new Date(M.readAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) +
      ". This class's lessons in the last 2 weeks: " + M.classLessons + " (found by " + M.method + ")." + (PL ? "" : " No matching class in Seat Planner – get your classes from GO 4 Schools first to see seats.");
    applyView();
  }
  function applyView() {
    ["today", "lates", "missed", "behaviour"].forEach(function (k) { document.body.classList.toggle("noview-" + k, VIEW[k] === false); });
  }
  function renderAll() { renderRoom(); renderProgress(); renderAlerts(); }

  function markText(mk) {
    if (!mk) return "";
    var t = typeOf(mk.code);
    return t === "present" ? "✓" : t === "late" ? mk.code + (mk.mins ? " " + mk.mins + "′" : "") : t === "absent" ? "✗ " + mk.code : mk.code;
  }
  function card(sid, seatId, joinCls, alertIds) {
    var x = M.byS[sid], s = x.s, mk = S.marks[sid], t = mk ? typeOf(mk.code) : null;
    var cls = "seat" + (joinCls || "") + (t ? " m-" + (t === "none" ? "other" : t) : "") + (ui.moving === sid ? " moving" : "") + (alertIds[sid] ? " alert" : "") + (ui.moving && ui.moving !== sid ? " target" : "");
    var dots = (x.am ? [{ period: "AM", type: x.am.type }] : []).concat(x.today).map(function (o) {
      return '<span class="dot ' + (o.type || "none") + '" title="' + esc((o.period || "") + ": " + (o.type ? (o.type === "none" ? "no mark needed" : o.type) : "no mark")) + '"></span>';
    }).join("");
    var tags = [];
    if (x.lates.length) tags.push('<span class="tag lt" title="Late to this class ' + x.lates.length + " time" + (x.lates.length > 1 ? "s" : "") + ' in the last 2 weeks">L×' + x.lates.length + "</span>");
    if (x.missedLast && !CATCHUP[catchKey(sid)]) tags.push('<span class="tag mi" title="Missed this class\'s last lesson">catch-up</span>');
    var bh = bhFor(sid);
    if (bh && (bh.todayPos || bh.todayNeg)) tags.push('<span class="tag bh' + (bh.todayNeg ? " neg" : "") + '" title="Behaviour today: ' + esc(bh.today.map(bhText).join("; ")) + '">' +
      [bh.todayPos ? "+" + bh.todayPos : "", bh.todayNeg ? "−" + bh.todayNeg : ""].filter(Boolean).join(" ") + "</span>");
    tags = tags.concat(sensTags(sid));
    return '<button class="' + cls + '" data-sid="' + esc(sid) + '"' + (seatId ? ' data-seat="' + seatId + '"' : "") + ' title="' + esc(ui.proj ? shortName(s) : fullName(s)) + '">' +
      '<span class="row1"><span class="nm">' + esc(shortName(s)) + '</span><span class="mk">' + esc(markText(mk)) + "</span></span>" +
      '<span class="dots">' + dots + '</span><span class="tags">' + tags.join("") + "</span></button>";
  }
  function sensTags(sid) {
    var x = M.byS[sid], s = x.s, p = plannerStudent(sid), t = [];
    if (p) {
      if (p.cla) t.push('<span class="tag s" title="Looked-after child">CLA</span>'); else if (p.pp) t.push('<span class="tag s" title="Pupil premium">PP</span>');
      if (p.sen) t.push('<span class="tag s" title="' + (p.sen === "E" ? "EHCP" : "SEN support") + '">' + (p.sen === "E" ? "EHCP" : "SEN") + "</span>");
      if (p.eal) t.push('<span class="tag s" title="English as an additional language">EAL</span>');
      if (p.neg) t.push('<span class="tag s" title="Behaviour points: positive / negative (from Seat Planner)">+' + (p.pos || 0) + "/−" + p.neg + "</span>");
    }
    if (s.medical) t.push('<span class="tag sr" title="Medical note in GO 4 Schools – check it">Med</span>');
    if (s.quickNote) t.push('<span class="tag s" title="Quick note in GO 4 Schools">Note</span>');
    if (s.detention) t.push('<span class="tag sr" title="Managed detention">Det</span>');
    return t;
  }

  function renderRoom() {
    var opt = curOpt(), room = $("room"), alertIds = {};
    buildAlerts().forEach(function (a) { if (a.level === "red") alertIds[a.sid] = 1; });
    var O = occupancy(opt), h = "";
    if (!opt.layout) {
      room.style.gridTemplateColumns = "repeat(6, var(--cw))"; room.style.gridTemplateRows = "";
      room.style.gridAutoRows = "var(--ch)"; room.style.gap = "7px";
      h = M.students.map(function (s) { return '<div class="cell">' + card(s.id, null, "", alertIds) + "</div>"; }).join("");
      room.innerHTML = h; $("unplaced").innerHTML = ""; fitRoom(); return;
    }
    var L = opt.layout, D = E.deriveLayout(L), seatAt = {};
    D.seats.forEach(function (st, k) { seatAt[st.r + "," + st.c] = st; });
    var colW = [], rowH = [];
    for (var cc = 0; cc < L.cols; cc++) { var used = false; for (var rr = 0; rr < L.rows; rr++) if (L.cells[rr * L.cols + cc] !== "empty") used = true; colW.push(used ? "var(--cw)" : "22px"); }
    for (var r2 = 0; r2 < L.rows; r2++) { var usedR = false; for (var c2 = 0; c2 < L.cols; c2++) if (L.cells[r2 * L.cols + c2] !== "empty") usedR = true; rowH.push(usedR ? "var(--ch)" : "12px"); }
    room.style.gridTemplateColumns = colW.join(" "); room.style.gridTemplateRows = rowH.join(" "); room.style.gridAutoRows = ""; room.style.gap = "";
    for (var r = 0; r < L.rows; r++) for (var c = 0; c < L.cols; c++) {
      var t = L.cells[r * L.cols + c];
      if (t === "teacher") { h += '<div class="cell"><div class="tdesk">Teacher\'s desk</div></div>'; continue; }
      if (t === "door") { h += '<div class="cell"><div class="tdoor">Door</div></div>'; continue; }
      if (t === "blocked") { h += '<div class="cell"><div class="seat notused">Not used</div></div>'; continue; }
      if (t !== "seat") { h += '<div class="cell"></div>'; continue; }
      var st = seatAt[r + "," + c], id = "r" + r + "c" + c, sid = O.occ[id];
      var join = (st && st.rightSame >= 0 ? " joinR" : "") + (st && st.leftSame >= 0 ? " joinL" : "");
      h += '<div class="cell">' + (sid != null ? card(sid, id, join, alertIds) : '<button class="seat empty' + join + (ui.moving ? " target" : "") + '" data-seat="' + id + '" title="Empty seat"' + (ui.moving ? "" : " tabindex=\"-1\"") + "></button>") + "</div>";
    }
    room.innerHTML = h; fitRoom();
    var un = M.students.filter(function (s) { return !O.seatOf[s.id]; });
    $("unplaced").innerHTML = un.length ? "<h3>Not in this seating plan (" + un.length + ")</h3>" + un.map(function (s) { return card(s.id, null, "", alertIds); }).join("") : "";
    $("moveBanner").hidden = !ui.moving;
    if (ui.moving) $("moveBanner").textContent = "Click the seat where " + fullName(M.byS[ui.moving].s) + " is sitting (Esc to cancel).";
  }

  function renderProgress() {
    var n = M.students.length, done = M.students.filter(function (s) { return S.marks[s.id]; }).length;
    $("progBar").style.width = (n ? 100 * done / n : 0) + "%";
    var here = M.students.filter(function (s) { var m = S.marks[s.id]; return m && (typeOf(m.code) === "present" || typeOf(m.code) === "late"); }).length;
    $("progText").textContent = done + " of " + n + " marked" + (done ? " · " + here + " here" : "") + (done < n ? " · " + (n - done) + " to go" : " – ready to fill in");
    $("restAbsent").disabled = done === n;
    $("restAbsent").textContent = ui.restArm > Date.now() ? "Click again: mark " + (n - done) + " absent" : "Mark everyone else absent";
  }

  // ---------------------------------------------------------------- "know this lesson"
  function catchKey(sid) { var x = M.byS[sid]; return x.last ? sid + "|" + x.last.d + "|" + x.last.p : sid; }
  function buildAlerts() {
    var out = [];
    M.students.forEach(function (s) {
      var x = M.byS[s.id], mk = S.marks[s.id], t = mk ? typeOf(mk.code) : null, nm = fullName(s);
      var lastHere = x.today.filter(function (o) { return o.type === "present" || o.type === "late"; }).pop();
      if ((t === "absent") && x.presentEarlier)
        out.push({ level: "red", sid: s.id, view: null, html: "<b>" + esc(nm) + "</b> was in " + esc(lastHere ? lastHere.period : "school this morning") + " but isn't here. Check with the office." });
      if (x.awayToday && VIEW.today !== false)
        out.push({ level: "info", sid: s.id, view: "today", html: "<b>" + esc(nm) + "</b> is absent today" + '<span class="sensonly"> (AM: ' + esc(x.am.code + " – " + (LABEL[x.am.code] || "")) + ")</span>." });
      if (x.missedLast && VIEW.missed !== false) {
        var done = !!CATCHUP[catchKey(s.id)];
        out.push({ level: "amber", sid: s.id, view: "missed", done: done, html: "<b>" + esc(nm) + "</b> missed the last lesson (" + esc([M.dateLabel(x.last.d), x.last.period].filter(Boolean).join(" ")) + ") – catch-up." +
          '<label><input type="checkbox" data-catchup="' + esc(s.id) + '"' + (done ? " checked" : "") + "> given</label>" });
      }
      if (x.lates.length >= 2 && VIEW.lates !== false)
        out.push({ level: "amber", sid: s.id, view: "lates", html: "<b>" + esc(nm) + "</b> late to this class " + x.lates.length + " times in 2 weeks" + (x.lateMins ? " (" + x.lateMins + " min)" : "") + "." });
      if (x.lateToday.length && VIEW.today !== false)
        out.push({ level: "info", sid: s.id, view: "today", html: "<b>" + esc(nm) + "</b> was late to " + esc(x.lateToday.map(function (o) { return o.period; }).join(", ")) + " today." });
      var bh = bhFor(s.id);
      if (bh && VIEW.behaviour !== false) {
        var notes = function (list) { var n = list.filter(function (e) { return e.note; }).map(function (e) { return e.note; }); return n.length ? '<span class="sensonly"> Notes: ' + esc(n.join(" | ")) + "</span>" : ""; };
        var neg = bh.today.filter(function (e) { return e.score < 0; }), pos = bh.today.filter(function (e) { return e.score > 0; });
        if (neg.length) out.push({ level: "amber", sid: s.id, view: "behaviour", html: "<b>" + esc(nm) + "</b>: " + neg.length + " negative behaviour event" + (neg.length > 1 ? "s" : "") + " today – " + esc(neg.map(bhText).join("; ")) + "." + notes(neg) });
        if (pos.length) out.push({ level: "info", sid: s.id, view: "behaviour", html: "<b>" + esc(nm) + "</b>: " + pos.length + " positive today – " + esc(pos.map(bhText).join("; ")) + "." });
        var cneg = bh.cls.filter(function (e) { return e.score < 0 && e.day !== M.lesson.date; });
        if (cneg.length >= 2) out.push({ level: "amber", sid: s.id, view: "behaviour", html: "<b>" + esc(nm) + "</b>: " + cneg.length + " negative events in this class in the last 2 weeks (" + esc(cneg.map(function (e) { return e.type; }).filter(function (t, i, a) { return t && a.indexOf(t) === i; }).join(", ")) + ")." + notes(cneg) });
      }
      if (s.detention) out.push({ level: "info", sid: s.id, sens: true, html: "<b>" + esc(nm) + "</b> has a managed detention." });
      if (s.medical) out.push({ level: "info", sid: s.id, sens: true, html: "<b>" + esc(nm) + "</b> has a medical note in GO 4 Schools." });
    });
    var rank = { red: 0, amber: 1, info: 2 };
    return out.sort(function (a, b) { return rank[a.level] - rank[b.level] || (a.done ? 1 : 0) - (b.done ? 1 : 0); });
  }
  function renderAlerts() {
    var a = buildAlerts();
    $("alerts").innerHTML = a.length ? a.map(function (x) {
      return '<li class="' + x.level + (x.done ? " done" : "") + (x.sens ? " sensonly" : "") + '" data-hl="' + esc(x.sid) + '">' + x.html + "</li>";
    }).join("") : '<li class="empty">Nothing to flag for this lesson.</li>';
  }

  // ---------------------------------------------------------------- behaviour (loaded from GO 4 Schools when asked)
  var BH = null, bhCache = {};
  function bhKey() { return lessonKey() + ":behaviour"; }
  function minutesOf(at) { var m = /T(\d\d):(\d\d)/.exec(at || ""); return m ? +m[1] * 60 + +m[2] : null; }
  function periodAt(min) {
    if (min == null || min === 0) return "";
    var p = M.periods.filter(function (p) { return p.start != null && min >= p.start - 5 && (p.end == null || min < p.end); })[0];
    return p ? p.name : fmtTime(min);
  }
  // this class's events: the same teaching group, or (when the group's subject is known) the same subject
  function bhSubject() {
    if (!BH) return null;
    var g = (M.group.name || "").toLowerCase(), cnt = {};
    if (!g) return null;
    Object.keys(BH.students).forEach(function (sid) { BH.students[sid].forEach(function (e) { if (e.group.toLowerCase() === g && e.subjectCode) cnt[e.subjectCode] = (cnt[e.subjectCode] || 0) + 1; }); });
    return Object.keys(cnt).sort(function (a, b) { return cnt[b] - cnt[a]; })[0] || null;
  }
  function bhFor(sid) {
    if (!BH || !BH.students[sid]) return null;
    if (bhCache[sid]) return bhCache[sid];
    var g = (M.group.name || "").toLowerCase(), subj = bhCache._subj !== undefined ? bhCache._subj : (bhCache._subj = bhSubject());
    var since = new Date(Date.now() - 14 * 864e5), sinceS = since.getFullYear() + "-" + ("0" + (since.getMonth() + 1)).slice(-2) + "-" + ("0" + since.getDate()).slice(-2);
    var all = BH.students[sid].map(function (e) { return { day: e.at.slice(0, 10), min: minutesOf(e.at), type: e.type || e.category, score: e.score, subject: e.subject, subjectCode: e.subjectCode, group: e.group, note: e.note }; });
    var today = all.filter(function (e) { return e.day === M.lesson.date; }).sort(function (a, b) { return (a.min || 0) - (b.min || 0); });
    var cls = all.filter(function (e) { return e.day >= sinceS && ((g && e.group.toLowerCase() === g) || (subj && e.subjectCode === subj)); });
    var r = { today: today, cls: cls, todayPos: today.filter(function (e) { return e.score > 0; }).length, todayNeg: today.filter(function (e) { return e.score < 0; }).length };
    bhCache[sid] = r; return r;
  }
  function bhText(e) { return [e.type, e.subject, periodAt(e.min)].filter(Boolean).join(", "); }
  function setBH(res) {
    BH = res; bhCache = {};
    var n = Object.keys(res.students).length, failed = (res.failed || []).length;
    $("bhNote").textContent = "Loaded at " + new Date(res.readAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) + (failed ? " – " + failed + " student" + (failed > 1 ? "s" : "") + " couldn't be read" : "") + ".";
    $("bhBtn").textContent = "Reload behaviour";
    if (!res.typesKnown) $("bhNote").textContent += " GO 4 Schools didn't list its behaviour types, so positive and negative can't be told apart.";
    return n;
  }
  function loadBehaviour() {
    var btn = $("bhBtn"); btn.disabled = true; $("bhNote").textContent = "Loading " + M.students.length + " students…";
    var ids = M.students.map(function (s) { return s.id; });
    var send = TEST ? function (msg, cb) { setTimeout(function () { cb(TEST.behaviour ? TEST.behaviour(msg.studentIds) : { ok: false, error: "not available" }); }, 10); } : function (msg, cb) { chrome.runtime.sendMessage(msg, cb); };
    send({ type: "load-behaviour", tabId: HAND.tabId, studentIds: ids }, function (res) {
      btn.disabled = false;
      if (!TEST && chrome.runtime.lastError) res = { ok: false, error: chrome.runtime.lastError.message };
      if (!res || !res.ok) { $("bhNote").textContent = (res && res.error) || "Couldn't load behaviour."; return; }
      setBH(res); saveJSON(sessionStorage, bhKey(), res);
      if (VIEW.behaviour === false) { VIEW.behaviour = true; saveJSON(localStorage, "sp-lesson-view", VIEW); document.querySelector('[data-view="behaviour"]').checked = true; applyView(); }
      renderAll();
    });
  }

  // ---------------------------------------------------------------- marking
  function lateMinutes() {
    var p = M.curPeriod; if (!p || p.start == null) return "";
    var d = new Date(), m = d.getHours() * 60 + d.getMinutes() - p.start;
    return m > 0 && m <= 90 ? m : "";
  }
  function setMark(sid, code, mins) {
    if (code == null) delete S.marks[sid]; else S.marks[sid] = { code: code, mins: mins === "" || mins == null ? null : +mins };
    ui.fillArm = false; saveSession(); renderAll();
  }
  function openMenu(sid, anchor) {
    var x = M.byS[sid], s = x.s, mk = S.marks[sid], others = M.codes.filter(function (c) { return ["/", "\\", "L", "N", "-"].indexOf(c) < 0 && (!WRITABLE || WRITABLE[c]); });
    var earlier = (x.am ? ["AM " + (x.am.type || "no mark")] : []).concat(x.today.map(function (o) { return o.period + " " + (o.type || "no mark"); }));
    var h = "<h3>" + esc(fullName(s)) + "</h3>" +
      '<p class="info">' + (earlier.length ? "Today: " + esc(earlier.join(", ")) : "No earlier marks today.") + (x.lates.length ? " · Late to this class " + x.lates.length + "× in 2 weeks." : "") + "</p>" +
      '<div class="mrow"><button class="btn" data-act="here">✓ Here</button><button class="btn" data-act="absent">✗ Absent (N)</button></div>' +
      '<div class="mrow"><button class="btn" data-act="late">Late</button><input type="number" id="lateMins" min="0" max="120" value="' + esc(mk && mk.mins != null ? mk.mins : lateMinutes()) + '" aria-label="Minutes late"> min</div>' +
      (others.length ? '<div class="mrow"><select id="otherCode" aria-label="Other mark">' + others.map(function (c) { return '<option value="' + esc(c) + '">' + esc(c + (LABEL[c] ? " – " + LABEL[c] : "")) + "</option>"; }).join("") + '</select><button class="btn" data-act="other">Set</button></div>' : "") +
      (curOpt().layout ? '<div class="mrow"><button class="btn" data-act="move">Sitting elsewhere…</button></div>' : "") +
      (mk ? '<div class="mrow"><button class="btn" data-act="clear">Clear mark</button></div>' : "");
    var m = $("menu"); m.innerHTML = h; m.hidden = false; ui.menuFor = sid;
    var r = anchor.getBoundingClientRect(), w = m.offsetWidth, hh = m.offsetHeight;
    m.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left)) + "px";
    m.style.top = (r.bottom + hh + 8 < window.innerHeight ? r.bottom + 4 : Math.max(8, r.top - hh - 4)) + "px";
    var first = m.querySelector("button"); if (first) first.focus();
  }
  function closeMenu() { $("menu").hidden = true; ui.menuFor = null; }

  // ---------------------------------------------------------------- filling in GO 4 Schools
  function marksList() {
    return M.students.filter(function (s) { return S.marks[s.id]; }).map(function (s) { var m = S.marks[s.id]; return { studentId: s.id, code: m.code, minutesLate: m.mins }; });
  }
  function manualListHtml(intro) {
    var odd = M.students.filter(function (s) { var m = S.marks[s.id]; return m && typeOf(m.code) !== "present"; });
    var present = M.students.filter(function (s) { var m = S.marks[s.id]; return m && typeOf(m.code) === "present"; }).length;
    var unmarked = M.students.filter(function (s) { return !S.marks[s.id]; });
    return "<p>" + intro + "</p><ul>" + odd.map(function (s) { var m = S.marks[s.id]; return "<li>" + esc(s.last + ", " + s.first) + " – <b>" + esc(m.code) + "</b>" + (m.mins ? " (" + m.mins + " min)" : "") + "</li>"; }).join("") +
      "<li>Everyone else marked: <b>present</b> (" + present + ")</li>" + (unmarked.length ? "<li>Not marked: " + esc(unmarked.map(fullName).join(", ")) + "</li>" : "") + '</ul><button class="btn" id="copyList">Copy this list</button>';
  }
  function manualText() {
    return M.students.filter(function (s) { var m = S.marks[s.id]; return m && typeOf(m.code) !== "present"; }).map(function (s) { var m = S.marks[s.id]; return s.last + ", " + s.first + "\t" + m.code + (m.mins ? "\t" + m.mins + " min" : ""); }).join("\n") + "\nEveryone else marked: present";
  }
  function fill() {
    var n = M.students.length, done = Object.keys(S.marks).filter(function (k) { return M.byS[k]; }).length, out = $("fillOut");
    if (!done) { out.innerHTML = '<p class="bad">Mark the class first.</p>'; return; }
    if (!M.lesson.ttclid) { // opened by date: the register shows every period, maybe other teachers' lessons – don't guess
      out.innerHTML = manualListHtml("This register was opened by date, not from your lesson, so Lesson start won't fill it in (it could be someone else's lesson). Next time, open the register from the lesson in your timetable. Enter these marks:");
      return;
    }
    if (done < n && !ui.fillArm) { ui.fillArm = true; out.innerHTML = "<p>" + (n - done) + " student" + (n - done > 1 ? "s aren't" : " isn't") + " marked yet – they'll be left blank in GO 4 Schools. Press <b>Fill in</b> again to go ahead.</p>"; return; }
    ui.fillArm = false;
    $("fillBtn").disabled = true; out.innerHTML = "<p>Filling in…</p>";
    var send = TEST ? function (msg, cb) { setTimeout(function () { cb(TEST.fill ? TEST.fill(msg.marks) : { ok: false, reason: "unverified" }); }, 10); } : function (msg, cb) { chrome.runtime.sendMessage(msg, cb); };
    send({ type: "fill-register", tabId: HAND.tabId, marks: marksList(), lesson: { d: M.todayD, p: M.curP, c: M.lesson.ttclid } }, function (res) {
      $("fillBtn").disabled = false;
      if (!TEST && chrome.runtime.lastError) res = { ok: false, reason: "error", error: chrome.runtime.lastError.message };
      res = res || { ok: false, reason: "error", error: "no answer" };
      if (res.ok) {
        var miss = (res.missing || []).map(function (id) { return M.byS[id] ? fullName(M.byS[id].s) : id; });
        out.innerHTML = '<p class="ok">✓ Filled in ' + res.filled + " mark" + (res.filled === 1 ? "" : "s") + " in the GO 4 Schools register.</p><p><b>Check it there and press Save</b> – nothing is saved until you do.</p>" +
          (miss.length ? '<p class="bad">Not filled in: ' + esc(miss.join(", ")) + " – enter these yourself.</p>" : "") + '<button class="btn" id="goReg">Go to the register</button>';
      } else if (res.reason === "unverified") {
        out.innerHTML = manualListHtml("Filling in isn't set up for your school's GO 4 Schools register yet. Enter these marks there:");
      } else {
        out.innerHTML = manualListHtml('<span class="bad">Couldn\'t fill in the register' + (res.error ? " (" + esc(res.error) + ")" : "") + ".</span> Enter these marks yourself:");
      }
    });
  }

  // ---------------------------------------------------------------- sensitive information and projector view
  var sensTimer = null;
  function setSens(on) {
    ui.sensUntil = on ? Date.now() + 30000 : 0;
    if (on && ui.proj) setProj(false);
    document.body.classList.toggle("sens", on);
    $("sensBanner").hidden = !on; $("sensBtn").setAttribute("aria-pressed", String(on));
    clearInterval(sensTimer);
    if (on) sensTimer = setInterval(tickSens, 1000);
    tickSens();
  }
  function tickSens() {
    var left = Math.ceil((ui.sensUntil - Date.now()) / 1000);
    if (ui.sensUntil && left <= 0) { setSens(false); return; }
    $("sensBtn").textContent = ui.sensUntil ? "Hide sensitive info (" + left + ")" : "Show sensitive info";
  }
  function setProj(on) {
    ui.proj = on; if (on && ui.sensUntil) setSens(false);
    document.body.classList.toggle("proj", on); $("projBtn").setAttribute("aria-pressed", String(on));
    $("projBtn").textContent = on ? "Projector-safe: on" : "Projector-safe";
    if (on) { closeMenu(); ui.moving = null; }
    if (M) renderRoom();
  }
  // projector view: the whole plan shrunk (or grown) to fit the screen
  function fitRoom() {
    var room = $("room"); room.style.zoom = "";
    if (!ui.proj) return;
    var wrap = room.parentNode, availW = wrap.clientWidth - 24, availH = window.innerHeight - wrap.getBoundingClientRect().top - 24;
    var z = Math.min(1.6, availW / room.scrollWidth, Math.max(availH, 200) / room.scrollHeight);
    if (z > 0 && isFinite(z)) room.style.zoom = String(Math.round(z * 100) / 100);
  }
  window.addEventListener("resize", function () { if (ui.proj) fitRoom(); });
  window.addEventListener("blur", function () { if (ui.sensUntil) setSens(false); });
  document.addEventListener("visibilitychange", function () { if (document.hidden && ui.sensUntil) setSens(false); });

  // ---------------------------------------------------------------- events
  var press = null, suppressClick = false;
  document.addEventListener("pointerdown", function (e) {
    var el = e.target.closest && e.target.closest(".seat[data-sid]");
    if (!el || e.button !== 0 || ui.moving || ui.proj) return;
    press = setTimeout(function () { press = null; suppressClick = true; openMenu(el.getAttribute("data-sid"), el); }, 550);
  });
  ["pointerup", "pointercancel", "pointerleave"].forEach(function (t) { document.addEventListener(t, function () { if (press) { clearTimeout(press); press = null; } }, true); });
  document.addEventListener("contextmenu", function (e) {
    var el = e.target.closest && e.target.closest(".seat[data-sid]");
    if (!el || ui.proj) return; e.preventDefault(); openMenu(el.getAttribute("data-sid"), el);
  });
  document.addEventListener("click", function (e) {
    var t = e.target, el;
    if (suppressClick) { suppressClick = false; if (t.closest(".seat")) return; }
    if (!M) return;
    if ((el = t.closest("#menu [data-act]"))) {
      var sid = ui.menuFor, act = el.getAttribute("data-act");
      closeMenu();
      if (act === "here") setMark(sid, "/");
      else if (act === "absent") setMark(sid, "N");
      else if (act === "late") setMark(sid, "L", $("lateMins") ? $("lateMins").value : lateMinutes());
      else if (act === "other") setMark(sid, $("otherCode").value);
      else if (act === "clear") setMark(sid, null);
      else if (act === "move") { ui.moving = sid; renderRoom(); }
      return;
    }
    if (!t.closest("#menu") && !$("menu").hidden) { closeMenu(); if (!t.closest(".seat")) return; }
    if (ui.proj && t.closest(".seat")) { toast("Projector view – press P (or the button) to go back to marking"); return; }
    if ((el = t.closest(".seat[data-seat], .seat[data-sid]")) && ui.moving) {
      var to = el.getAttribute("data-seat"), mover = ui.moving;
      ui.moving = null;
      if (to && el.getAttribute("data-sid") !== mover) { S.moves.push([mover, to]); if (!S.marks[mover]) S.marks[mover] = { code: "/", mins: null }; saveSession(); }
      renderAll(); return;
    }
    if ((el = t.closest(".seat[data-sid]"))) {
      var id = el.getAttribute("data-sid");
      if (!S.marks[id]) setMark(id, "/"); else openMenu(id, el);
      return;
    }
    if ((el = t.closest("[data-hl]")) && !t.closest("label")) {
      var seat = document.querySelector('.seat[data-sid="' + el.getAttribute("data-hl") + '"]');
      if (seat) { seat.classList.add("hl"); seat.scrollIntoView({ block: "nearest", inline: "nearest" }); setTimeout(function () { seat.classList.remove("hl"); }, 1600); }
      return;
    }
    if (t.closest("#restAbsent")) {
      if (ui.restArm > Date.now()) { ui.restArm = 0; M.students.forEach(function (s) { if (!S.marks[s.id]) S.marks[s.id] = { code: "N", mins: null }; }); saveSession(); renderAll(); }
      else { ui.restArm = Date.now() + 4000; renderProgress(); setTimeout(renderProgress, 4100); }
      return;
    }
    if (t.closest("#fillBtn")) { fill(); return; }
    if (t.closest("#bhBtn")) { loadBehaviour(); return; }
    if (t.closest("#copyList")) { navigator.clipboard.writeText(manualText()).then(function () { toast("Copied"); }, function () { toast("Couldn't copy – select the list instead."); }); return; }
    if (t.closest("#goReg")) { if (!TEST) chrome.runtime.sendMessage({ type: "focus-tab", tabId: HAND.tabId }); return; }
    if (t.closest("#sensBtn") || t.closest("#sensHide")) { setSens(!ui.sensUntil); return; }
    if (t.closest("#projBtn")) { setProj(!ui.proj); return; }
  });
  document.addEventListener("change", function (e) {
    var t = e.target;
    if (t.id === "planSel") { ui.plan = t.value; localStorage.setItem(planMemKey(), t.value); renderRoom(); return; }
    if (t.hasAttribute("data-view")) { VIEW[t.getAttribute("data-view")] = t.checked; saveJSON(localStorage, "sp-lesson-view", VIEW); applyView(); renderAlerts(); return; }
    if (t.hasAttribute("data-catchup")) { var k = catchKey(t.getAttribute("data-catchup")); if (t.checked) CATCHUP[k] = Date.now(); else delete CATCHUP[k]; saveJSON(localStorage, "sp-lesson-catchup", CATCHUP); renderAll(); }
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") { if (!$("menu").hidden) closeMenu(); else if (ui.moving) { ui.moving = null; renderRoom(); } return; }
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "s" || e.key === "S") setSens(!ui.sensUntil);
    if (e.key === "p" || e.key === "P") setProj(!ui.proj);
  });
  function toast(t) { var el = $("toast"); el.textContent = t; el.hidden = false; clearTimeout(el._t); el._t = setTimeout(function () { el.hidden = true; }, 1800); }

  window.LessonDebug = { get M() { return M; }, get S() { return S; }, ui: ui, get PL() { return PL; } };
  start();
})();
