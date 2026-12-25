/* Seat Planner – import seating plans exported from GO 4 Schools by the "Seating Plan Extractor".
   Understands three files from that tool, alone or together:
     • seating-plans-*.json  – everything: rooms, layouts (seats + labels), plans, students
     • seating-plans-*.csv   – one row per student per plan (seat number and X/Y, student and class data)
     • room-layouts-*.csv    – the room layouts (seats and labels with X/Y, width and height)
   Each plan becomes a planner class with its room turned into a grid and the students' current seats.
   Everything happens in this browser. */
(function (global) {
  "use strict";
  var E = global.SeatEngine;

  var TEACHER_RE = /teacher|\bdesk\b|board|\bfront\b|screen|projector/i;
  var DOOR_RE = /door|exit|entrance/i;
  var BACK_RE = /\bback\b|\brear\b/i;
  var OPPOSITE = { top: "bottom", bottom: "top", left: "right", right: "left" };

  function blank(v) { return v == null || String(v).trim() === ""; }
  function str(v) { return blank(v) ? "" : String(v).trim(); }
  function first(rec, keys) { for (var i = 0; i < keys.length; i++) if (!blank(rec[keys[i]])) return rec[keys[i]]; return null; }
  function assign(t) { for (var i = 1; i < arguments.length; i++) { var s = arguments[i]; if (s) for (var k in s) if (Object.prototype.hasOwnProperty.call(s, k)) t[k] = s[k]; } return t; }

  // ---------------------------------------------------------------- recognise a file
  function kindOf(text) {
    var t = String(text || "").replace(/^﻿/, "").trim();
    if (!t) return null;
    if (t.charAt(0) === "{") {
      try {
        var o = JSON.parse(t);
        if (o && Array.isArray(o.plans) && o.layouts) return { kind: "json", data: o };
      } catch (e) { /* not JSON */ }
      return null;
    }
    var head = t.split(/\r?\n/)[0];
    if (/Layout ID/i.test(head) && /Seat \/ label/i.test(head)) return { kind: "layouts", rows: E.parseTable(t) };
    if (/Plan ID/i.test(head) && /Seat X/i.test(head) && /Student ID/i.test(head)) return { kind: "plans", rows: E.parseTable(t) };
    return null;
  }

  function rowObjects(rows) {
    var h = rows[0] || [];
    return rows.slice(1).map(function (r) { var o = {}; h.forEach(function (k, i) { o[k] = r[i] != null ? r[i] : ""; }); return o; });
  }

  // ---------------------------------------------------------------- build one bundle from any mix of files
  // files: [{ name, text }]. Returns { layouts: {key: L}, plans: [P], warnings: [], files: [] } or null.
  function build(files) {
    var found = [];
    files.forEach(function (f) {
      var k = f.data ? (f.data && Array.isArray(f.data.plans) && f.data.layouts ? { kind: "json", data: f.data } : null) : kindOf(f.text);
      if (k) { k.name = f.name; found.push(k); }
    });
    if (!found.length) return null;
    var B = { layouts: {}, plans: [], warnings: [], files: found.map(function (k) { return k.name; }), school: "" };
    var seenPlan = {};
    // JSON first (it is the most complete), then layout CSVs, then plan CSVs
    found.sort(function (a, b) { var o = { json: 0, layouts: 1, plans: 2 }; return o[a.kind] - o[b.kind]; });
    found.forEach(function (k) {
      if (k.kind === "json") fromJson(k.data, B, seenPlan);
      else if (k.kind === "layouts") fromLayoutCsv(k.rows, B);
      else fromPlanCsv(k.rows, B, seenPlan);
    });
    resolveLayouts(B);
    B.plans.sort(function (a, b) { return (a.group || "").localeCompare(b.group || "", undefined, { numeric: true }) || (a.room || "").localeCompare(b.room || ""); });
    return B;
  }

  function fromJson(o, B, seenPlan) {
    if (o.meta && o.meta.school) B.school = o.meta.school;
    Object.keys(o.layouts || {}).forEach(function (k) {
      var l = o.layouts[k], key = String(l.layoutId != null ? l.layoutId : k);
      B.layouts[key] = {
        key: key, name: l.layoutName || "Room " + key, room: l.room || "",
        seatW: +l.seatWidth || 80, seatH: +l.seatHeight || 80,
        seats: (l.seats || []).map(function (s) { return { number: String(s.number), x: +s.x, y: +s.y }; }),
        labels: (l.labels || []).map(function (b) { return { text: b.text || "", x: +b.x, y: +b.y, w: +b.width || 0, h: +b.height || 0 }; })
      };
    });
    var students = o.students || {};
    (o.plans || []).forEach(function (p) {
      var id = String(p.planId);
      if (seenPlan[id]) return;
      seenPlan[id] = true;
      B.plans.push({
        planId: id, name: p.planName || p.planNameOnPage || "", group: p.group || "", subject: p.department || p.subject || "",
        room: p.room || "", layoutKey: p.layoutId != null ? String(p.layoutId) : null, layoutName: "",
        placements: (p.placements || []).map(function (q) {
          var rec = assign({}, students[q.studentId] || students[String(q.studentId)], q.classData);
          rec.__id = String(q.studentId);
          return { seat: q.seat == null ? null : String(q.seat), x: q.seatX, y: q.seatY, rec: rec };
        })
      });
    });
  }

  function fromLayoutCsv(rows, B) {
    rowObjects(rows).forEach(function (r) {
      var key = str(r["Layout ID"]) || ("csv:" + str(r.Room) + "|" + str(r.Layout));
      var L = B.layouts[key];
      if (!L) L = B.layouts[key] = { key: key, name: str(r.Layout) || "Room", room: str(r.Room), seatW: 0, seatH: 0, seats: [], labels: [], fromCsv: true };
      else if (!L.fromCsv) return; // the JSON already gave us this one
      var x = +r.X, y = +r.Y, w = +r.Width || 0, h = +r.Height || 0;
      if (/^seat$/i.test(str(r.Type))) {
        L.seats.push({ number: str(r["Seat / label"]), x: x, y: y });
        if (!L.seatW && w) { L.seatW = w; L.seatH = h || w; }
      } else L.labels.push({ text: str(r["Seat / label"]), x: x, y: y, w: w, h: h });
    });
    Object.keys(B.layouts).forEach(function (k) { var L = B.layouts[k]; if (!L.seatW) { L.seatW = 80; L.seatH = 80; } });
  }

  function fromPlanCsv(rows, B, seenPlan) {
    var byPlan = {}, order = [];
    rowObjects(rows).forEach(function (r) {
      var id = str(r["Plan ID"]);
      if (!id || seenPlan[id]) return;
      if (!byPlan[id]) {
        byPlan[id] = { planId: id, name: str(r.Plan), group: str(r.Group), subject: str(r.Subject), room: str(r.Room), layoutKey: null, layoutName: str(r.Layout), placements: [] };
        order.push(id);
      }
      var rec = assign({}, r);
      rec.__id = str(r["Student ID"]) || (str(r["First name"]) + " " + str(r["Last name"]));
      byPlan[id].placements.push({ seat: str(r.Seat) || null, x: blank(r["Seat X"]) ? null : +r["Seat X"], y: blank(r["Seat Y"]) ? null : +r["Seat Y"], rec: rec });
    });
    order.forEach(function (id) { seenPlan[id] = true; B.plans.push(byPlan[id]); });
  }

  // A plan from the CSV names its layout but not its ID: match it, or rebuild it from the seats the plans use.
  function resolveLayouts(B) {
    B.plans.forEach(function (p) {
      if (p.layoutKey && B.layouts[p.layoutKey]) return;
      var hit = Object.keys(B.layouts).filter(function (k) { var L = B.layouts[k]; return !L.partial && L.name === p.layoutName && (!p.room || !L.room || L.room === p.room); })[0];
      if (hit) { p.layoutKey = hit; return; }
      var key = "seats:" + p.room + "|" + (p.layoutName || p.planId);
      var L = B.layouts[key];
      if (!L) {
        L = B.layouts[key] = { key: key, name: p.layoutName || p.room || "Room", room: p.room, seatW: 80, seatH: 80, seats: [], labels: [], partial: true };
        B.warnings.push("No room layout was loaded for “" + L.name + "”, so it was rebuilt from the occupied seats only (no empty desks, teacher's desk or door). Load room-layouts-….csv as well to get the full room.");
      }
      var have = {}; L.seats.forEach(function (s) { have[s.number] = true; });
      p.placements.forEach(function (q) { if (q.seat && q.x != null && !have[q.seat]) { have[q.seat] = true; L.seats.push({ number: q.seat, x: +q.x, y: +q.y }); } });
      p.layoutKey = key;
    });
  }

  // ---------------------------------------------------------------- room layout → planner grid
  function bbox(L) {
    var b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    L.seats.forEach(function (s) { b.minX = Math.min(b.minX, s.x); b.minY = Math.min(b.minY, s.y); b.maxX = Math.max(b.maxX, s.x + L.seatW); b.maxY = Math.max(b.maxY, s.y + L.seatH); });
    return b;
  }
  function labelFor(L, re) { return L.labels.filter(function (b) { return re.test(b.text); })[0] || null; }

  // Which edge of the drawing is the front of the room? Taken from the teacher's desk label (or opposite a "Back" label).
  function detectFront(L) {
    if (!L.seats.length) return { front: "top", why: "no seats" };
    var b = bbox(L), lab = labelFor(L, TEACHER_RE), flip = false;
    if (!lab) { lab = labelFor(L, BACK_RE); flip = !!lab; }
    if (!lab) return { front: "top", why: "no teacher's desk label – assumed the top" };
    var cx = lab.x + lab.w / 2, cy = lab.y + lab.h / 2, W = Math.max(1, b.maxX - b.minX), H = Math.max(1, b.maxY - b.minY);
    var d = { top: (cy - b.minY) / H, bottom: (b.maxY - cy) / H, left: (cx - b.minX) / W, right: (b.maxX - cx) / W };
    var edge = Object.keys(d).sort(function (p, q) { return d[p] - d[q]; })[0];
    return flip ? { front: OPPOSITE[edge], why: "opposite the “" + lab.text + "” label" } : { front: edge, why: "from the “" + lab.text + "” label" };
  }

  // Returns { layout, cellOf(seatNumber, x, y) → {r,c} | null, front }
  function toGrid(L, front) {
    if (!front || front === "auto") front = detectFront(L).front;
    var W = L.seatW || 80, H = L.seatH || 80;
    var b = bbox(L);
    function raw(x, y) { return { r: Math.round((y - b.minY) / H), c: Math.round((x - b.minX) / W) }; }
    var pts = [], taken = {}, byNum = {};
    L.seats.forEach(function (s) { var p = raw(s.x, s.y); p.t = "seat"; p.num = s.number; pts.push(p); });
    var tl = labelFor(L, TEACHER_RE), dl = labelFor(L, DOOR_RE);
    if (tl) { var tp = raw(tl.x + tl.w / 2 - W / 2, tl.y + tl.h / 2 - H / 2); tp.t = "teacher"; pts.push(tp); }
    if (dl) { var dp = raw(dl.x + dl.w / 2 - W / 2, dl.y + dl.h / 2 - H / 2); dp.t = "door"; pts.push(dp); }
    if (!pts.length) return { layout: E.blankLayout(3, 3), cellOf: function () { return null; }, front: front };
    var minR = Math.min.apply(null, pts.map(function (p) { return p.r; })), minC = Math.min.apply(null, pts.map(function (p) { return p.c; }));
    pts.forEach(function (p) { p.r -= minR; p.c -= minC; });
    var R = Math.max.apply(null, pts.map(function (p) { return p.r; })) + 1, C = Math.max.apply(null, pts.map(function (p) { return p.c; })) + 1;
    var side = front === "left" || front === "right";
    var rows = side ? C : R, cols = side ? R : C;
    function rot(r, c) {
      if (front === "bottom") return { r: R - 1 - r, c: C - 1 - c };
      if (front === "left") return { r: c, c: R - 1 - r };      // turn clockwise: left edge → top
      if (front === "right") return { r: C - 1 - c, c: r };     // turn anticlockwise: right edge → top
      return { r: r, c: c };
    }
    var layout = E.blankLayout(rows, cols);
    layout.grouping = "blocks"; // in GO 4 Schools every touching desk is a neighbour, whichever way it faces
    layout.name = L.name;
    function free(r, c) { return r >= 0 && c >= 0 && r < rows && c < cols && !taken[r + "," + c]; }
    function place(p) {
      var q = rot(p.r, p.c);
      if (!free(q.r, q.c)) { // two desks rounded into one square: use the nearest empty one
        var best = null;
        for (var d = 1; d <= 3 && !best; d++) for (var dr = -d; dr <= d && !best; dr++) for (var dc = -d; dc <= d && !best; dc++) if (free(q.r + dr, q.c + dc)) best = { r: q.r + dr, c: q.c + dc };
        if (!best) return null;
        q = best;
      }
      taken[q.r + "," + q.c] = true;
      layout.cells[q.r * cols + q.c] = p.t;
      return q;
    }
    layout.nums = {}; // GO 4 Schools seat number of each desk, keyed "row,col", so plans can be typed back into G4S
    pts.filter(function (p) { return p.t === "seat"; }).forEach(function (p) { var q = place(p); if (q) { byNum[p.num] = q; layout.nums[q.r + "," + q.c] = p.num; } });
    pts.filter(function (p) { return p.t !== "seat"; }).forEach(place);
    function cellOf(num, x, y) {
      if (num != null && byNum[String(num)]) return byNum[String(num)];
      if (x == null || y == null || isNaN(x) || isNaN(y)) return null;
      var p = raw(+x, +y), q = rot(p.r - minR, p.c - minC);
      return q.r >= 0 && q.c >= 0 && q.r < rows && q.c < cols && layout.cells[q.r * cols + q.c] === "seat" ? q : null;
    }
    return { layout: layout, cellOf: cellOf, front: front };
  }

  // ---------------------------------------------------------------- student data
  var WORD_GRADES = { "working towards": 1, emerging: 1, beginning: 1, foundation: 1, developing: 2, "working at": 2, expected: 2, secure: 3, securing: 3, mastering: 4, mastery: 4, exceeding: 4, extending: 4, "greater depth": 4, excelling: 4 };
  function grade(v) {
    if (blank(v)) return null;
    var s = String(v).trim().toLowerCase();
    if (WORD_GRADES[s] != null) return WORD_GRADES[s];
    return E.parseGrade(v);
  }
  function prior(v) {
    if (blank(v)) return null;
    var s = String(v).trim().toUpperCase();
    var bands = { LPA: 95, LOW: 95, L: 95, MPA: 103, MIDDLE: 103, MID: 103, M: 103, HPA: 111, HIGH: 111, H: 111 };
    if (bands[s] != null) return bands[s];
    return E.parseNum(v);
  }
  function num(v) { return blank(v) ? null : E.parseNum(v); }

  // Pick, for this class, the field that tells students apart best (most students with a value, at least two different values).
  function pickField(recs, keys, parse) {
    var best = null, bestN = 0;
    keys.forEach(function (k) {
      var vals = recs.map(function (r) { return parse(r[k]); }).filter(function (v) { return v != null; });
      var distinct = {}; vals.forEach(function (v) { distinct[v] = true; });
      if (Object.keys(distinct).length >= 2 && vals.length > bestN) { best = k; bestN = vals.length; }
    });
    return best;
  }
  function keysLike(recs, re, not) {
    var seen = {}, out = [];
    recs.forEach(function (r) { Object.keys(r).forEach(function (k) { if (!seen[k] && re.test(k) && !(not && not.test(k))) { seen[k] = true; out.push(k); } }); });
    return out;
  }

  var BEHAVIOUR_SOURCES = [
    { pos: "Overall behaviour: Positive behaviour score", neg: "Overall behaviour: Negative behaviour score", net: "Overall behaviour: Net Behaviour score", label: "whole-school behaviour points" },
    { pos: "Overall positive score", neg: "Overall negative score", net: null, label: "whole-school behaviour points" },
    { pos: "All classes: Positive score", neg: "All classes: Negative score", net: null, label: "behaviour points across your classes" },
    { pos: "Class behaviour: Positive behaviour score", neg: "Class behaviour: Negative Behaviour score", net: "Class behaviour: Net score", label: "behaviour points in this class" },
    { pos: "Class behaviour: Positive score", neg: "Class behaviour: Negative score", net: null, label: "behaviour points in this class" }
  ];
  function pickBehaviour(recs) {
    var best = null, bestN = 0;
    BEHAVIOUR_SOURCES.forEach(function (src) {
      var n = recs.filter(function (r) { return !blank(r[src.pos]) || !blank(r[src.neg]); }).length;
      if (n > bestN) { best = src; bestN = n; }
    });
    return best;
  }

  function cleanNeed(t) {
    return String(t).split(";").map(function (x) {
      return x.trim().replace(/^"+|"+$/g, "").replace(/\s*\bRank\s*\d+.*$/i, "").replace(/\s+-\s+(Imported from|From CTF).*$/i, "").trim();
    }).filter(Boolean).join("; ");
  }

  function toStudent(rec, pick) {
    var firstName = str(first(rec, ["First name", "firstName", "Forename"])), lastName = str(first(rec, ["Last name", "lastName", "Surname"]));
    var name = (firstName + " " + lastName).trim() || str(rec.Name) || "Student " + rec.__id;
    var notes = [];
    var need = first(rec, ["Educational needs", "SEN need", "Primary need"]);
    if (need) { var cn = cleanNeed(need); if (cn) notes.push("SEND need: " + cn); }
    // free-text note fields found by the extension ("Note: <field name>"); they may hold seating codes
    var noteText = Object.keys(rec).filter(function (k) { return /^Note: /.test(k) && !blank(rec[k]); }).map(function (k) { return str(rec[k]); });
    noteText.forEach(function (t) { notes.push(t); });
    if (/^y/i.test(str(rec["Student has a medical quick note"]))) notes.push("Has a health quick note in GO 4 Schools – check it");
    else if (/^y/i.test(str(rec["Student has a quick note"]))) notes.push("Has a quick note in GO 4 Schools");
    var senCode = str(rec["SEN code"]).toUpperCase(), senStatus = str(rec["SEN status"]);
    var sen = senCode === "E" || /ehc|statement/i.test(senStatus) ? "E" : senCode === "K" || /sen support/i.test(senStatus) ? "K" : "";
    var language = str(rec["First language"]);
    var ealRaw = rec.EAL;
    var eal = !blank(ealRaw) ? E.yes(ealRaw) : (language ? !/english/i.test(language) : false);
    var prof = str(rec["Proficiency in English"]);
    var ealStage = eal && /^(a|b)\b|new to english|early acquisition/i.test(prof) ? "early" : "";
    var ppRaw = first(rec, ["Pupil Premium", "FSMEver6", "FSM"]);
    var pos = pick.beh ? num(rec[pick.beh.pos]) : null, neg = pick.beh ? num(rec[pick.beh.neg]) : null;
    var sev = pick.sev ? num(rec[pick.sev]) : null;
    return {
      id: "g" + String(rec.__id).replace(/\W+/g, ""),
      name: name,
      gender: E.parseGender(rec.Sex || rec.Gender),
      pp: ppRaw != null ? E.yes(ppRaw) : false,
      cla: E.yes(rec["Looked after"]),
      sen: sen,
      eal: eal,
      ealStage: ealStage,
      language: eal && !/english/i.test(language) ? language : "",
      pos: pos == null ? null : Math.abs(pos),
      neg: neg == null ? null : Math.abs(neg),
      behaviour: pick.beh && pick.beh.net ? num(rec[pick.beh.net]) : null,
      severity: sev == null ? null : Math.abs(sev),
      attendance: blank(rec["Percentage attendance"]) ? null : E.parsePct(rec["Percentage attendance"]),
      homework: null,
      prior: pick.prior ? prior(rec[pick.prior]) : null,
      aptitude: pick.apt ? num(rec[pick.apt]) : null,
      current: pick.current ? grade(rec[pick.current]) : null,
      target: pick.target ? grade(rec[pick.target]) : null,
      readingAge: str(rec["Reading Age"]),
      notes: notes.join("; "),
      // text that may contain seating codes (notes-codes.js): the note fields plus the SEND need
      noteText: noteText.concat(need ? [str(need)] : []).join("\n"),
      leftHanded: !!(window.SeatNotes && window.SeatNotes.isLefty(noteText.join("\n"))),
      seat: "",
      seatRow: null,
      seatCol: null,
      medical: /^y/i.test(str(rec["Student has a medical quick note"])),
      upn: str(rec.UPN || rec.upn),
      regGroup: str(rec["Registration group"])
    };
  }

  // ---------------------------------------------------------------- one plan → one planner class
  function planToClass(B, p, front) {
    var L = B.layouts[p.layoutKey];
    var grid = toGrid(L, front);
    var recs = p.placements.map(function (q) { return q.rec; });
    var beh = pickBehaviour(recs);
    // severity from the same scope as the points: this class's, or across classes for whole-school points
    var sevKeys = beh && /this class/.test(beh.label)
      ? ["Class behaviour: Negative severity (score per event)", "Class behaviour: Average Negative Behaviour score", "All classes: Negative severity (score per event)"]
      : ["All classes: Negative severity (score per event)", "Class behaviour: Negative severity (score per event)", "Class behaviour: Average Negative Behaviour score"];
    var pick = {
      beh: beh,
      sev: beh ? sevKeys.filter(function (k) { return pickField(recs, [k], num); })[0] || null : null,
      prior: pickField(recs, ["KS2 Scaled Score (PA)", "Prior Attainment"].concat(keysLike(recs, /KS2/i)), prior),
      apt: pickField(recs, ["CAT4 Mean SAS"].concat(keysLike(recs, /CAT4? .*Mean SAS/i)), num),
      current: pickField(recs, keysLike(recs, /^Subject: (Current|Actual|Working at|.*predict|Pred\.)/i, /Levels|Progress|Target/i), grade),
      target: pickField(recs, keysLike(recs, /^Subject: .*Target/i, /Levels|Progress|Current/i), grade)
    };
    var students = [], seen = {}, cellOfId = {};
    p.placements.forEach(function (q) {
      var s = toStudent(q.rec, pick);
      if (seen[s.id]) return;
      seen[s.id] = true;
      var cell = q.seat != null || q.x != null ? grid.cellOf(q.seat, q.x, q.y) : null;
      if (cell) { s.seatRow = cell.r + 1; s.seatCol = cell.c + 1; s.seat = q.seat || ""; cellOfId[s.id] = cell; }
      students.push(s);
    });
    // today's neighbours (touching desks), so "avoid current partnerships" knows who sits together now
    students.forEach(function (s) {
      var a = cellOfId[s.id];
      s.curNb = a ? students.filter(function (o) { var b = cellOfId[o.id]; return o !== s && b && Math.abs(a.r - b.r) + Math.abs(a.c - b.c) === 1; }).map(function (o) { return o.id; }) : [];
    });
    var untitled = !p.name || /^untitled/i.test(p.name);
    var name = (p.group || "Class") + (untitled ? "" : " – " + p.name) + (p.room ? " · " + p.room : "");
    return {
      name: name, students: students, layout: grid.layout,
      source: { kind: "g4s", planId: p.planId, planName: p.name, group: p.group, room: p.room, layoutKey: p.layoutKey, layoutName: L.name, front: grid.front, behaviourFrom: pick.beh ? pick.beh.label : "" },
      seated: students.filter(function (s) { return s.seatRow != null; }).length
    };
  }

  global.G4SImport = { kindOf: kindOf, build: build, detectFront: detectFront, toGrid: toGrid, planToClass: planToClass };
})(window);
