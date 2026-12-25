/* Seat Planner engine: reads class data, models the room, scores seating plans against rules
   and teacher constraints, searches for the best plan, and explains it in plain English. */
(function (global) {
  "use strict";

  // ---------------------------------------------------------------- utilities
  function rngFrom(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function norm(s) { return String(s == null ? "" : s).toLowerCase().replace(/[^a-z0-9%+*\/ ]+/g, " ").replace(/\s+/g, " ").trim(); }
  function listNames(arr, max) {
    max = max || 4;
    if (!arr.length) return "";
    var shown = arr.slice(0, max);
    var rest = arr.length - shown.length;
    if (rest > 0) return shown.join(", ") + " and " + rest + " other" + (rest > 1 ? "s" : "");
    if (shown.length === 1) return shown[0];
    return shown.slice(0, -1).join(", ") + " and " + shown[shown.length - 1];
  }
  function plural(n, one, many) { return n + " " + (n === 1 ? one : (many || one + "s")); }
  function percentiles(values) {
    // values: array of number|null -> percentile 0..1 (ties averaged), null stays null
    var idx = [];
    values.forEach(function (v, i) { if (v != null && !isNaN(v)) idx.push(i); });
    var out = values.map(function () { return null; });
    if (idx.length === 0) return out;
    if (idx.length === 1) { out[idx[0]] = 0.5; return out; }
    idx.sort(function (a, b) { return values[a] - values[b]; });
    var i = 0;
    while (i < idx.length) {
      var j = i;
      while (j + 1 < idx.length && values[idx[j + 1]] === values[idx[i]]) j++;
      var p = ((i + j) / 2) / (idx.length - 1);
      for (var k = i; k <= j; k++) out[idx[k]] = p;
      i = j + 1;
    }
    return out;
  }
  function zscores(values) {
    var xs = values.filter(function (v) { return v != null && !isNaN(v); });
    if (xs.length < 2) return values.map(function (v) { return v == null ? null : 0; });
    var m = xs.reduce(function (a, b) { return a + b; }, 0) / xs.length;
    var sd = Math.sqrt(xs.reduce(function (a, b) { return a + (b - m) * (b - m); }, 0) / xs.length) || 1;
    return values.map(function (v) { return v == null || isNaN(v) ? null : (v - m) / sd; });
  }

  // ---------------------------------------------------------------- CSV / paste
  function parseTable(text) {
    text = String(text || "").replace(/^﻿/, "");
    var firstLine = text.split(/\r?\n/)[0] || "";
    var delim = ",";
    var tabs = (firstLine.match(/\t/g) || []).length, semis = (firstLine.match(/;/g) || []).length, commas = (firstLine.match(/,/g) || []).length;
    if (tabs >= 1 && tabs >= commas) delim = "\t"; else if (semis > commas) delim = ";";
    var rows = [], row = [], field = "", q = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
        else field += ch;
      } else if (ch === '"' && field === "") q = true;
      else if (ch === delim) { row.push(field); field = ""; }
      else if (ch === "\n" || ch === "\r") {
        if (ch === "\r" && text[i + 1] === "\n") i++;
        row.push(field); field = "";
        if (row.some(function (c) { return c.trim() !== ""; })) rows.push(row);
        row = [];
      } else field += ch;
    }
    row.push(field);
    if (row.some(function (c) { return c.trim() !== ""; })) rows.push(row);
    return rows.map(function (r) { return r.map(function (c) { return c.trim(); }); });
  }

  var FIELDS = [
    { key: "name", label: "Full name", syn: ["name", "student", "pupil", "student name", "pupil name", "full name", "legal name", "preferred name", "learner", "student full name"] },
    { key: "first", label: "First name", syn: ["forename", "first name", "firstname", "given name", "preferred forename", "legal forename", "forenames"] },
    { key: "last", label: "Surname", syn: ["surname", "last name", "lastname", "family name", "legal surname", "preferred surname"] },
    { key: "upn", label: "UPN / student ID", syn: ["upn", "unique pupil number", "student id", "pupil id", "admission number", "adno", "adm no", "mis id", "student number", "pupil number"] },
    { key: "gender", label: "Gender", syn: ["gender", "sex", "m f", "boy girl"] },
    { key: "pp", label: "Pupil premium", syn: ["pp", "pupil premium", "disadvantaged", "pp eligible", "pp status", "pupil premium indicator", "pp y n", "dis"] },
    { key: "fsm", label: "Free school meals", syn: ["fsm", "free school meals", "fsm6", "fsm ever 6", "ever 6", "fsm eligible"] },
    { key: "sen", label: "SEND status", syn: ["sen", "send", "sen status", "sen code", "sen provision", "sen stage", "send status", "sen support", "ehcp"] },
    { key: "senNeed", label: "SEND need", syn: ["sen need", "primary need", "send need", "sen type", "need type", "sen primary need"] },
    { key: "eal", label: "EAL", syn: ["eal", "english as an additional language", "english additional language", "eal status", "eal stage", "eal y n"] },
    { key: "language", label: "First language", syn: ["first language", "home language", "language", "main language"] },
    { key: "cla", label: "Looked after (CLA)", syn: ["cla", "lac", "looked after", "pla", "cic", "child looked after", "looked after child", "cla pla"] },
    { key: "pos", label: "Positive behaviour points", syn: ["positive", "positive points", "achievement points", "rewards", "reward points", "positive behaviour", "positive behavior", "pos", "merits", "house points", "praise", "positive behaviour points", "achievements", "positive events"] },
    { key: "neg", label: "Negative behaviour points", syn: ["negative", "negative points", "behaviour points", "behavior points", "sanctions", "negative behaviour", "negative behavior", "neg", "demerits", "conduct points", "incidents", "negative behaviour points", "behaviour incidents", "negative events", "detentions"] },
    { key: "severity", label: "Behaviour severity (score per event)", syn: ["severity", "negative severity", "behaviour severity", "severity score", "score per event", "negative severity score per event", "average severity", "average negative behaviour score"] },
    { key: "behaviour", label: "Behaviour (net score)", syn: ["behaviour", "behavior", "behaviour score", "net behaviour", "behaviour net", "net points"] },
    { key: "attendance", label: "Attendance %", syn: ["attendance", "attendance %", "att", "att %", "attendance percentage", "% attendance", "attendance pct", "attendance (%)", "overall attendance"] },
    { key: "homework", label: "Homework completion %", syn: ["homework", "homework %", "homework completion", "hw", "hw %", "homework completion %", "homework submitted", "homework rate"] },
    { key: "prior", label: "Prior attainment", syn: ["ks2", "prior attainment", "ks2 average", "ks2 scaled score", "ks2 ss", "ks2 average scaled score", "prior", "pa", "ks2 maths", "ks2 reading", "ks2 band", "ks4 prior", "gcse average", "ks3", "ks2 score", "prior attainment band", "ks2 fine level"] },
    { key: "aptitude", label: "Aptitude test score", syn: ["cat", "cat4", "cat 4", "mean sas", "sas", "aptitude", "cat mean", "cat score", "midyis", "yellis", "standardised score", "nfer", "cat4 mean sas", "cat mean sas", "test score", "aptitude score"] },
    { key: "current", label: "Current grade", syn: ["current", "current grade", "working at", "working at grade", "wag", "current attainment", "latest grade", "predicted", "predicted grade", "forecast", "most likely", "current working at", "latest assessment", "teacher assessment"] },
    { key: "target", label: "Target grade", syn: ["target", "target grade", "mtg", "minimum target grade", "fft target", "aspirational target", "tg", "fft20", "fft 20", "aspirational grade"] },
    { key: "readingAge", label: "Reading age", syn: ["reading age", "ra"] },
    { key: "notes", label: "Notes / needs", syn: ["notes", "note", "needs", "medical", "access arrangements", "comments", "comment", "additional needs", "support notes", "strategies", "medical notes", "pupil passport", "info"] },
    { key: "hand", label: "Handedness", syn: ["handed", "handedness", "left handed", "left-handed", "hand", "lh"] },
    { key: "seat", label: "Current seat", syn: ["seat", "current seat", "seat number", "desk", "seat no", "seat position"] },
    { key: "row", label: "Current seat row", syn: ["row", "seat row", "current seat row", "current row"] },
    { key: "col", label: "Current seat column", syn: ["column", "col", "seat column", "current seat column", "current column"] }
  ];

  function guessMapping(headers) {
    var map = headers.map(function () { return ""; });
    var used = {};
    var nh = headers.map(norm);
    // exact synonym matches first
    nh.forEach(function (h, i) {
      FIELDS.forEach(function (f) {
        if (!map[i] && !used[f.key] && f.syn.indexOf(h) >= 0) { map[i] = f.key; used[f.key] = true; }
      });
    });
    // then "contains" matches for longer synonyms
    nh.forEach(function (h, i) {
      if (map[i]) return;
      for (var k = 0; k < FIELDS.length; k++) {
        var f = FIELDS[k];
        if (used[f.key]) continue;
        var hit = f.syn.some(function (s) { return s.length >= 3 && (h.indexOf(s) >= 0 && (" " + h + " ").indexOf(" " + s.split(" ")[0]) >= 0); });
        if (hit) { map[i] = f.key; used[f.key] = true; break; }
      }
    });
    return map;
  }

  function yes(v) {
    var s = norm(v);
    if (!s) return false;
    if (/^(n|no|false|0|none|not|-|x no|nil|na|n a)$/.test(s)) return false;
    return true;
  }
  function parseGrade(v) {
    if (v == null) return null;
    var s = String(v).trim().toUpperCase();
    if (!s) return null;
    var letters = { "A**": 9, "A*": 8.5, "A": 7, "B": 6, "C": 4.5, "D": 3, "E": 2, "F": 1.5, "G": 1, "U": 0, "D*": 8.5, "DIST*": 8.5, "DIST": 7, "D+": 6.5, "MERIT": 5, "M": 5, "PASS": 4, "P": 4 };
    if (letters[s] != null) return letters[s];
    var m = s.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
    if (m) return (parseFloat(m[1]) + parseFloat(m[2])) / 2;
    m = s.match(/^(-?\d+(?:\.\d+)?)\s*([+\-]|[ABC]|[WSD]|[ESM])?/);
    if (m) {
      var n = parseFloat(m[1]);
      var suf = m[2] || "";
      if (suf === "+" || suf === "A" || suf === "S" && false) n += 0.33;
      else if (suf === "-" || suf === "C") n -= 0.33;
      return n;
    }
    return null;
  }
  function parsePct(v) {
    if (v == null || String(v).trim() === "") return null;
    var n = parseFloat(String(v).replace(/[^0-9.\-]/g, ""));
    if (isNaN(n)) return null;
    if (n > 0 && n <= 1 && String(v).indexOf("%") < 0) n = n * 100;
    return clamp(n, 0, 100);
  }
  function parseNum(v) {
    if (v == null || String(v).trim() === "") return null;
    var n = parseFloat(String(v).replace(/[^0-9.\-]/g, ""));
    return isNaN(n) ? null : n;
  }
  function parseSen(v) {
    var s = norm(v);
    if (!s || /^(n|no|none|nil|false|0|-)$/.test(s)) return "";
    if (/^e$|ehc|statement|^s$/.test(s)) return "E";
    return "K";
  }
  function parseGender(v) {
    var s = norm(v);
    if (/^(m|male|boy|b)$/.test(s)) return "M";
    if (/^(f|female|girl|g)$/.test(s)) return "F";
    return s ? "X" : "";
  }

  function rowsToStudents(rows, mapping) {
    var students = [];
    var headerRow = rows[0] || [];
    for (var r = 1; r < rows.length; r++) {
      var row = rows[r];
      var o = {};
      mapping.forEach(function (k, i) { if (k) o[k] = row[i] != null ? row[i] : ""; });
      var name = (o.name || "").trim();
      if (!name && (o.first || o.last)) name = ((o.first || "") + " " + (o.last || "")).trim();
      if (!name) continue;
      if (/,/.test(name) && !o.first) { // "Surname, Forename"
        var parts = name.split(",");
        name = (parts[1] || "").trim() + " " + parts[0].trim();
      }
      var notes = o.notes || "";
      if (o.senNeed) notes = (notes ? notes + "; " : "") + "SEND need: " + o.senNeed;
      var language = (o.language || "").trim();
      var ealRaw = o.eal != null ? o.eal : "";
      var eal = o.eal != null ? yes(ealRaw) : (language ? !/^english/i.test(language) : false);
      var ealStage = "";
      if (eal) {
        var es = norm(ealRaw);
        if (/^(a|b|1|2|new|early|beginner)/.test(es) || /new to english|early stage|beginner|stage a|stage b/i.test(notes)) ealStage = "early";
      }
      students.push({
        id: "s" + r + "-" + name.replace(/\W+/g, "").slice(0, 12),
        name: name,
        gender: parseGender(o.gender),
        pp: o.pp != null ? yes(o.pp) : (o.fsm != null ? yes(o.fsm) : false),
        cla: o.cla != null ? yes(o.cla) : false,
        sen: o.sen != null ? parseSen(o.sen) : "",
        eal: eal,
        ealStage: ealStage,
        language: eal ? language : "",
        pos: parseNum(o.pos),
        neg: parseNum(o.neg),
        behaviour: parseNum(o.behaviour),
        severity: o.severity != null && parseNum(o.severity) != null ? Math.abs(parseNum(o.severity)) : null,
        attendance: parsePct(o.attendance),
        homework: parsePct(o.homework),
        prior: parseGrade(o.prior),
        aptitude: parseNum(o.aptitude),
        current: parseGrade(o.current),
        target: parseGrade(o.target),
        readingAge: o.readingAge || "",
        notes: notes,
        leftHanded: o.hand != null ? /^(l|left|lh|yes|y)/i.test(String(o.hand).trim()) : /left[\s-]?hand/i.test(notes),
        seat: o.seat || "",
        seatRow: parseNum(o.row),
        seatCol: parseNum(o.col),
        upn: o.upn ? String(o.upn).trim() : ""
      });
    }
    var present = {};
    mapping.forEach(function (k) { if (k) present[k] = true; });
    return { students: students, present: present, headers: headerRow };
  }

  // ---------------------------------------------------------------- room layouts
  function blankLayout(rows, cols) {
    var cells = [];
    for (var i = 0; i < rows * cols; i++) cells.push("empty");
    return { rows: rows, cols: cols, cells: cells, grouping: "rows", name: "Custom" };
  }
  function setCell(L, r, c, t) { if (r >= 0 && c >= 0 && r < L.rows && c < L.cols) L.cells[r * L.cols + c] = t; }
  var PRESETS = {
    pairs: { label: "Pairs in rows", make: function (n) {
      var pairsPerRow = 3, rowsNeeded = Math.max(3, Math.ceil(n / (pairsPerRow * 2)));
      var L = blankLayout(rowsNeeded + 1, 8); L.name = "Pairs in rows";
      setCell(L, 0, 0, "teacher"); setCell(L, 0, 7, "door");
      for (var r = 1; r <= rowsNeeded; r++) [0, 1, 3, 4, 6, 7].forEach(function (c) { setCell(L, r, c, "seat"); });
      return L; } },
    rows: { label: "Rows of four", make: function (n) {
      var per = 8, rowsNeeded = Math.max(3, Math.ceil(n / per));
      var L = blankLayout(rowsNeeded + 1, 9); L.name = "Rows of four";
      setCell(L, 0, 4, "teacher"); setCell(L, 0, 0, "door");
      for (var r = 1; r <= rowsNeeded; r++) [0, 1, 2, 3, 5, 6, 7, 8].forEach(function (c) { setCell(L, r, c, "seat"); });
      return L; } },
    groups4: { label: "Groups of four", make: function (n) {
      var tables = Math.max(4, Math.ceil(n / 4)), across = 3, down = Math.ceil(tables / across);
      var L = blankLayout(down * 3, 8); L.name = "Groups of four"; L.grouping = "blocks";
      setCell(L, 0, 0, "teacher"); setCell(L, 0, 7, "door");
      var made = 0;
      for (var d = 0; d < down; d++) for (var a = 0; a < across && made < tables; a++, made++) {
        var r0 = d * 3 + 1, c0 = a * 3;
        setCell(L, r0, c0, "seat"); setCell(L, r0, c0 + 1, "seat"); setCell(L, r0 + 1, c0, "seat"); setCell(L, r0 + 1, c0 + 1, "seat");
      }
      return L; } },
    groups6: { label: "Groups of six", make: function (n) {
      var tables = Math.max(3, Math.ceil(n / 6)), across = 2, down = Math.ceil(tables / across);
      var L = blankLayout(down * 3, 7); L.name = "Groups of six"; L.grouping = "blocks";
      setCell(L, 0, 3, "teacher"); setCell(L, 0, 6, "door");
      var made = 0;
      for (var d = 0; d < down; d++) for (var a = 0; a < across && made < tables; a++, made++) {
        var r0 = d * 3 + 1, c0 = a * 4;
        for (var k = 0; k < 3; k++) { setCell(L, r0, c0 + k, "seat"); setCell(L, r0 + 1, c0 + k, "seat"); }
      }
      return L; } },
    horseshoe: { label: "Horseshoe", make: function (n) {
      var side = Math.max(4, Math.ceil((n - 6) / 2)), width = Math.max(6, n - 2 * side + 2);
      var L = blankLayout(side + 2, width); L.name = "Horseshoe"; L.grouping = "blocks";
      setCell(L, 0, Math.floor(width / 2), "teacher"); setCell(L, 0, 0, "door");
      for (var r = 1; r <= side + 1; r++) { setCell(L, r, 0, "seat"); setCell(L, r, width - 1, "seat"); }
      for (var c = 1; c < width - 1; c++) setCell(L, side + 1, c, "seat");
      return L; } },
    computer: { label: "Computer room", make: function (n) {
      var L = blankLayout(7, 10); L.name = "Computer room"; L.grouping = "rows";
      setCell(L, 0, 4, "teacher"); setCell(L, 0, 9, "door");
      for (var r = 1; r <= 6; r++) { setCell(L, r, 0, "seat"); setCell(L, r, 9, "seat"); }
      for (var c = 1; c <= 8; c++) setCell(L, 6, c, "seat");
      [3, 4, 5, 6].forEach(function (c) { setCell(L, 3, c, "seat"); });
      return L; } }
  };

  function deriveLayout(L) {
    var seats = [], at = {};
    var teacher = null, door = null;
    for (var r = 0; r < L.rows; r++) for (var c = 0; c < L.cols; c++) {
      var t = L.cells[r * L.cols + c];
      if (t === "seat") { at[r + "," + c] = seats.length; seats.push({ r: r, c: c, id: "r" + r + "c" + c }); }
      else if (t === "teacher" && !teacher) teacher = { r: r, c: c };
      else if (t === "door" && !door) door = { r: r, c: c };
    }
    // tables: connected seats (horizontal only for rows, 4-way for blocks)
    var table = seats.map(function () { return -1; }), tcount = 0;
    seats.forEach(function (s, i) {
      if (table[i] >= 0) return;
      var stack = [i]; table[i] = tcount;
      while (stack.length) {
        var k = stack.pop(), sk = seats[k];
        var dirs = L.grouping === "blocks" ? [[0, 1], [0, -1], [1, 0], [-1, 0]] : [[0, 1], [0, -1]];
        dirs.forEach(function (d) {
          var j = at[(sk.r + d[0]) + "," + (sk.c + d[1])];
          if (j != null && table[j] < 0) { table[j] = tcount; stack.push(j); }
        });
      }
      tcount++;
    });
    var tsize = []; table.forEach(function (t) { tsize[t] = (tsize[t] || 0) + 1; });
    var rowsUsed = []; seats.forEach(function (s) { if (rowsUsed.indexOf(s.r) < 0) rowsUsed.push(s.r); });
    rowsUsed.sort(function (a, b) { return a - b; });
    var maxRank = Math.max(1, rowsUsed.length - 1);
    var tpos = teacher || { r: -1, c: (L.cols - 1) / 2 };
    var maxT = 0, maxD = 0, maxAll = 1;
    seats.forEach(function (s) {
      s.rank = rowsUsed.indexOf(s.r);
      s.front = s.rank / maxRank;
      s.tdist = Math.hypot(s.r - tpos.r, s.c - tpos.c); maxT = Math.max(maxT, s.tdist);
      s.ddist = door ? Math.hypot(s.r - door.r, s.c - door.c) : 0; maxD = Math.max(maxD, s.ddist);
    });
    seats.forEach(function (s, i) {
      s.teach = maxT ? s.tdist / maxT : 0;
      s.door = door ? (maxD ? s.ddist / maxD : 0) : 0.5;
      s.table = table[i];
      var left = at[s.r + "," + (s.c - 1)], right = at[s.r + "," + (s.c + 1)];
      s.leftSame = left != null && table[left] === table[i] ? left : -1;
      s.rightSame = right != null && table[right] === table[i] ? right : -1;
      s.edge = s.leftSame < 0 || s.rightSame < 0;
      if (L.grouping === "blocks") {
        var up = at[(s.r - 1) + "," + s.c], down = at[(s.r + 1) + "," + s.c];
        s.edge = s.edge || up == null || down == null;
      }
      s.nb = [];
      s.partners = [];
    });
    for (var i = 0; i < seats.length; i++) for (var j = i + 1; j < seats.length; j++) {
      var a = seats[i], b = seats[j];
      var dr = Math.abs(a.r - b.r), dc = Math.abs(a.c - b.c);
      var w = 0, partner = false;
      if (a.table === b.table && dr + dc === 1) { w = 1; partner = true; }
      else if (a.table === b.table && tsize[a.table] <= 6) w = 0.5;
      else if (Math.max(dr, dc) <= 1) w = 0.35;
      if (w > 0) {
        a.nb.push({ j: j, w: w, p: partner }); b.nb.push({ j: i, w: w, p: partner });
        if (partner) { a.partners.push(j); b.partners.push(i); }
      }
    }
    seats.forEach(function (s) { maxAll = Math.max(maxAll, Math.hypot(s.r, s.c)); });
    return { L: L, seats: seats, teacher: teacher, door: door, rowsUsed: rowsUsed, tables: tcount, diag: Math.hypot(L.rows, L.cols) };
  }

  // ---------------------------------------------------------------- student features
  var NOTE_RULES = [
    { key: "vision", re: /\b(glasses|sight|vision|visual|visually|eyesight|short[\s-]?sighted|see the board|large print|\bvi\b)/i, place: "front", label: "eyesight" },
    { key: "hearing", re: /\b(hearing|deaf|ear\b|hearing aid|\bhi\b)/i, place: "front", label: "hearing" },
    { key: "door", re: /\b(diabet|toilet|medical|epilep|asthma|inhaler|leave the room|wheelchair|mobility|crutch|near the door)/i, place: "door", label: "medical / exit" },
    { key: "edge", re: /\b(aisle|end of (a |the )?row|broken arm|cast|movement break|space)/i, place: "edge", label: "aisle / end of row" },
    { key: "ask", re: /\b(adhd|anxiety|anxious|autism|autistic|asc\b|asd\b|sensory|selective mutism|trauma)/i, place: "ask", label: "needs a decision" }
  ];

  function features(students) {
    var neg = students.map(function (s) { return s.neg; });
    var pos = students.map(function (s) { return s.pos; });
    var net = students.map(function (s) { return s.behaviour; });
    var hasNeg = neg.some(function (v) { return v != null; });
    var hasPos = pos.some(function (v) { return v != null; });
    var hasNet = net.some(function (v) { return v != null; });
    var zn = zscores(neg), zp = zscores(pos), znet = zscores(net);
    // severity (negative score per event): a few serious incidents count for more than many minor ones.
    // Only students with negative events have a severity; it adds to (never replaces) the points.
    var sevVals = students.map(function (s) { return s.severity != null && s.severity > 0 && (s.neg == null || s.neg > 0) ? s.severity : null; });
    var hasSev = sevVals.filter(function (v) { return v != null; }).length >= 3;
    var zs = hasSev ? zscores(sevVals) : students.map(function () { return null; });
    var riskRaw = students.map(function (s, i) {
      var sv = zs[i] != null ? 0.45 * zs[i] : 0;
      if (zn[i] != null || zp[i] != null) return (zn[i] || 0) - 0.4 * (zp[i] || 0) + sv;
      if (znet[i] != null) return -znet[i] + sv;
      return null;
    });
    var sevPct = hasSev ? percentiles(sevVals) : [];
    var risk = percentiles(riskRaw);
    var posPct = percentiles(pos), negPct = percentiles(neg);
    var zPrior = zscores(students.map(function (s) { return s.prior; }));
    var zApt = zscores(students.map(function (s) { return s.aptitude; }));
    var zCur = zscores(students.map(function (s) { return s.current; }));
    var abilRaw = students.map(function (s, i) {
      var parts = [], w = [];
      if (zPrior[i] != null) { parts.push(zPrior[i]); w.push(1); }
      if (zApt[i] != null) { parts.push(zApt[i]); w.push(1); }
      if (zCur[i] != null) { parts.push(zCur[i]); w.push(1.3); }
      if (!parts.length) return null;
      var tw = w.reduce(function (a, b) { return a + b; }, 0);
      return parts.reduce(function (a, p, k) { return a + p * w[k]; }, 0) / tw;
    });
    var abil = percentiles(abilRaw);
    var negSorted = neg.filter(function (v) { return v != null; }).sort(function (a, b) { return a - b; });
    var negMedian = negSorted.length ? negSorted[Math.floor(negSorted.length / 2)] : 0;

    var F = students.map(function (s, i) {
      var f = { i: i, id: s.id, s: s, first: s.name.split(" ")[0] };
      f.risk = risk[i];
      var hi = 0;
      if (risk[i] != null && risk[i] >= 0.79) {
        hi = clamp((risk[i] - 0.65) / 0.35, 0, 1);
        if (hasNeg && s.neg != null && s.neg <= negMedian) hi *= 0.3;
        if (hasNeg && s.neg === 0) hi = 0;
      }
      f.hi = hi;
      f.severe = hasSev && sevPct[i] != null && sevPct[i] >= 0.8;
      var role = 0;
      if (hasPos || hasNeg) {
        var pp_ = posPct[i] != null ? posPct[i] : 0.5, np_ = negPct[i] != null ? negPct[i] : 0.5;
        role = clamp((pp_ - 0.45) * 2.2, 0, 1) * clamp((0.75 - np_) * 2, 0, 1);
      } else if (hasNet && risk[i] != null) role = clamp((0.45 - risk[i]) * 2.5, 0, 1);
      f.role = role;
      f.abil = abil[i];
      f.band = abil[i] == null ? null : abil[i] >= 0.6667 ? "H" : abil[i] >= 0.3333 ? "M" : "L";
      f.under = s.current != null && s.target != null && s.target - s.current >= 1 ? clamp((s.target - s.current) / 2, 0.5, 1) : 0;
      f.lowAtt = s.attendance != null && s.attendance < 90 ? clamp((90 - s.attendance) / 15, 0.4, 1) : 0;
      f.reliable = s.attendance != null ? (s.attendance >= 96 && (risk[i] == null || risk[i] < 0.6) ? 1 : s.attendance >= 94 ? 0.5 : 0) : 0;
      f.pp = s.cla ? 1.2 : s.pp ? 1 : 0;
      f.sen = s.sen === "E" ? 1 : s.sen === "K" ? 0.6 : 0;
      f.ealEarly = s.eal && s.ealStage === "early" ? 1 : 0;
      f.eal = s.eal ? 1 : 0;
      f.lang = (s.language || "").toLowerCase();
      f.gender = s.gender === "M" || s.gender === "F" ? s.gender : "";
      f.lefty = !!s.leftHanded;
      f.needs = [];
      NOTE_RULES.forEach(function (nr) { if (s.notes && nr.re.test(s.notes)) f.needs.push(nr); });
      f.lowHw = s.homework != null && s.homework < 70 ? clamp((70 - s.homework) / 30, 0.3, 1) : 0;
      f.attention = Math.max(hi, f.pp * 0.5, f.sen * 0.8, f.lowAtt * 0.6, f.lowHw * 0.4);
      return f;
    });
    return {
      F: F,
      has: {
        behaviour: hasNeg || hasPos || hasNet,
        severity: hasSev,
        attendance: students.some(function (s) { return s.attendance != null; }),
        ability: abil.some(function (v) { return v != null; }),
        target: students.some(function (s) { return s.current != null && s.target != null; }),
        pp: students.some(function (s) { return s.pp || s.cla; }),
        sen: students.some(function (s) { return !!s.sen; }),
        eal: students.some(function (s) { return s.eal; }),
        gender: students.some(function (s) { return s.gender === "M"; }) && students.some(function (s) { return s.gender === "F"; }),
        lefty: students.some(function (s) { return s.leftHanded; }),
        current: students.some(function (s) { return s.seatRow != null || !!s.seat; }),
        notes: students.some(function (s) { return !!s.notes; })
      }
    };
  }

  function currentPartners(students) {
    // Students who sit side by side in the imported/current plan.
    var set = {};
    // Imports that know the real room (e.g. GO 4 Schools seating plans) list each student's
    // current neighbours directly, which is more accurate than guessing from row/column numbers.
    if (students.some(function (s) { return Array.isArray(s.curNb); })) {
      var idx = {}; students.forEach(function (s, i) { idx[s.id] = i; });
      students.forEach(function (s, i) {
        (s.curNb || []).forEach(function (id) { var j = idx[id]; if (j != null && j !== i) set[i + "|" + j] = set[j + "|" + i] = true; });
      });
      return set;
    }
    var pos = students.map(function (s) {
      if (s.seatRow != null && s.seatCol != null) return { r: s.seatRow, c: s.seatCol };
      var m = String(s.seat || "").trim().match(/^([A-Za-z])\s*-?\s*(\d+)$/);
      if (m) return { r: m[1].toUpperCase().charCodeAt(0) - 64, c: parseInt(m[2], 10) };
      m = String(s.seat || "").match(/r(?:ow)?\s*(\d+)\D+c(?:ol)?\s*(\d+)/i);
      if (m) return { r: parseInt(m[1], 10), c: parseInt(m[2], 10) };
      var n = parseInt(s.seat, 10);
      if (!isNaN(n)) return { r: Math.ceil(n / 2) * 1000, c: n };
      return null;
    });
    for (var i = 0; i < students.length; i++) for (var j = i + 1; j < students.length; j++) {
      var a = pos[i], b = pos[j];
      if (!a || !b) continue;
      var partner = false;
      if (a.r >= 1000 || b.r >= 1000) partner = a.r === b.r; // numbered seats: 1-2, 3-4 ...
      else partner = a.r === b.r && Math.abs(a.c - b.c) === 1 && Math.ceil(a.c / 2) === Math.ceil(b.c / 2);
      if (partner) set[i + "|" + j] = set[j + "|" + i] = true;
    }
    return set;
  }

  // ---------------------------------------------------------------- rules & settings
  var RULES = [
    { key: "needs", label: "Access needs in notes (sight, hearing, medical) come first", needs: "notes" },
    { key: "beh", label: "Keep students with high negative behaviour points apart", needs: "behaviour" },
    { key: "behNear", label: "Seat them where the teacher can reach them", needs: "behaviour" },
    { key: "role", label: "Partner them with positive role models", needs: "behaviour" },
    { key: "att", label: "Low attenders: reliable partner and nearer the front", needs: "attendance" },
    { key: "abil", label: "Ability pairing (mixed or similar)", needs: "ability" },
    { key: "under", label: "Students working below target nearer the front", needs: "target" },
    { key: "pp", label: "Pupil premium / looked-after: prime seats", needs: "pp" },
    { key: "send", label: "SEND: front half and supportive partners", needs: "sen" },
    { key: "eal", label: "Early-stage EAL: a buddy who can help", needs: "eal" },
    { key: "gender", label: "Boy/girl partners", needs: "gender" },
    { key: "hand", label: "Left-handers on the left of a pair", needs: "lefty" },
    { key: "fresh", label: "Avoid current partnerships", needs: "current" },
    { key: "spread", label: "Spread high-attention students so you can circulate", needs: null },
    { key: "fill", label: "Fill seats from the front", needs: null }
  ];
  var WEIGHT_VALUES = [0, 0.5, 1, 2];
  var WEIGHT_LABELS = ["Off", "Low", "Normal", "High"];
  function defaultRuleLevels() { var o = {}; RULES.forEach(function (r) { o[r.key] = 2; }); o.gender = 2; o.fresh = 2; return o; }

  var DEFAULT_SETTINGS = {
    pairing: "mixed", ta: "none", gender: "none", fresh: "none", hiPlace: "teacher", ppLevel: 1,
    attPriority: "yes", ealBuddy: "english", spare: "isolate"
  };

  function buildSettings(answers) {
    var s = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
    s.noteFront = {}; s.notePlace = {};
    Object.keys(answers || {}).forEach(function (q) {
      var v = answers[q];
      if (q === "pairing") s.pairing = v;
      else if (q === "ta") s.ta = v;
      else if (q === "gender") s.gender = v;
      else if (q === "fresh") s.fresh = v;
      else if (q === "hiPlace") s.hiPlace = v;
      else if (q === "pp") s.ppLevel = v === "strong" ? 2 : v === "off" ? 0 : 1;
      else if (q === "att") s.attPriority = v;
      else if (q === "eal") s.ealBuddy = v;
      else if (q === "spare") s.spare = v;
      else if (q.indexOf("note:") === 0) s.notePlace[q.slice(5)] = v;
      else if (q.indexOf("front:") === 0) s.noteFront[q.slice(6)] = v;
    });
    return s;
  }

  // ---------------------------------------------------------------- scoring
  function makeContext(students, layout, constraints, answers, ruleLevels) {
    var D = deriveLayout(layout);
    var FE = features(students);
    var F = FE.F;
    var set = buildSettings(answers);
    var W = {};
    RULES.forEach(function (r) {
      var lvl = ruleLevels && ruleLevels[r.key] != null ? ruleLevels[r.key] : 2;
      var ok = !r.needs || FE.has[r.needs];
      W[r.key] = ok ? WEIGHT_VALUES[lvl] : 0;
    });
    if (set.pairing === "none") W.abil = 0;
    if (set.gender !== "mix") W.gender = 0;
    if (set.fresh !== "avoid") W.fresh = 0;
    var idIndex = {}; students.forEach(function (s, i) { idIndex[s.id] = i; });
    var cons = (constraints || []).filter(function (c) {
      return idIndex[c.a] != null && (c.b == null || idIndex[c.b] != null);
    }).map(function (c) {
      return { c: c, type: c.type, a: idIndex[c.a], b: c.b != null ? idIndex[c.b] : null };
    });
    var apart = {}, together = [], unaryCons = students.map(function () { return []; });
    var alone = students.map(function () { return 0; });
    cons.forEach(function (c) {
      if (c.type === "apart" && c.b != null) { apart[c.a + "|" + c.b] = apart[c.b + "|" + c.a] = true; }
      else if (c.type === "together" && c.b != null) together.push(c);
      else if (c.type === "alone") alone[c.a] = 1;
      else unaryCons[c.a].push(c);
    });
    // what each student's notes imply, after the teacher's answers
    var place = F.map(function (f) {
      var p = { front: false, door: false, edge: false, label: [] };
      f.needs.forEach(function (nr) {
        if (nr.place === "front" && set.noteFront[f.id] !== "no") { p.front = true; p.label.push(nr.label); }
        if (nr.place === "door") { p.door = true; p.label.push(nr.label); }
        if (nr.place === "edge") { p.edge = true; p.label.push(nr.label); }
        if (nr.place === "ask") {
          var v = set.notePlace[f.id];
          if (v === "front") { p.front = true; p.label.push("your answer: front"); }
          else if (v === "door") { p.door = true; p.label.push("your answer: near the door"); }
          else if (v === "edge") { p.edge = true; p.label.push("your answer: end of a row"); }
        }
      });
      return p;
    });
    var senIdx = []; F.forEach(function (f, i) { if (f.sen > 0) senIdx.push(i); });
    return {
      students: students, D: D, F: F, has: FE.has, set: set, W: W, cons: cons, apart: apart, together: together,
      unaryCons: unaryCons, alone: alone, place: place, prev: currentPartners(students), senIdx: senIdx
    };
  }

  function seatDist(D, a, b) { var A = D.seats[a], B = D.seats[b]; return Math.hypot(A.r - B.r, A.c - B.c); }

  function unary(ctx, i, s, occ) {
    var D = ctx.D, W = ctx.W, set = ctx.set;
    var seat = D.seats[s];
    if (seat.bench) return i >= 0 ? 5000 : 0;
    if (i < 0) return W.fill * 3 * (1 - seat.front);
    var f = ctx.F[i], c = 0, P = ctx.place[i];
    if (W.needs) {
      if (P.front) c += W.needs * 420 * seat.rank + W.needs * 40 * Math.abs(seat.c - (D.L.cols - 1) / 2) / D.L.cols;
      if (P.door && D.door) c += W.needs * 260 * seat.door;
      if (P.edge) c += seat.edge ? 0 : W.needs * 220;
    }
    if (f.hi) {
      if (set.hiPlace === "teacher") c += W.behNear * 34 * f.hi * seat.teach;
      else if (set.hiPlace === "front") c += W.behNear * 34 * f.hi * seat.front;
    }
    if (f.lowAtt && set.attPriority === "yes") c += W.att * 12 * f.lowAtt * seat.front;
    if (f.under) c += W.under * 9 * f.under * seat.front;
    if (f.pp && set.ppLevel) c += W.pp * set.ppLevel * 11 * f.pp * (0.6 * seat.front + 0.4 * seat.teach);
    if (f.sen) c += W.send * 9 * f.sen * seat.front;
    if (f.ealEarly) c += W.eal * 5 * seat.front;
    if (f.lefty && W.hand && seat.leftSame >= 0) {
      var o = occ[seat.leftSame];
      if (o >= 0 && !ctx.F[o].lefty) c += W.hand * 8;
    }
    // right-handed student whose right-hand partner is left-handed: same clash, seen from the other side
    if (!f.lefty && W.hand && seat.rightSame >= 0) {
      var o2 = occ[seat.rightSame];
      if (o2 >= 0 && ctx.F[o2].lefty) c += W.hand * 8;
    }
    var uc = ctx.unaryCons[i];
    for (var k = 0; k < uc.length; k++) {
      var t = uc[k].type;
      if (t === "front") c += 900 * seat.rank;
      else if (t === "back") c += 900 * (D.rowsUsed.length - 1 - seat.rank);
      else if (t === "door") c += D.door ? 1200 * seat.door : 0;
      else if (t === "teacher") c += 1200 * seat.teach;
      else if (t === "edge") c += seat.edge ? 0 : 900;
    }
    return c;
  }

  function pair(ctx, i, j, w, partner, si, sj) {
    if (i < 0 && j < 0) return 0;
    var W = ctx.W, set = ctx.set, F = ctx.F;
    if (i < 0 || j < 0) {
      var k = i < 0 ? j : i;
      var c0 = 0;
      if (partner && set.spare === "isolate") c0 -= W.beh * 14 * F[k].hi;
      // 'alone' constraint is handled in unary; empty partner seat beside an alone student is fine
      return c0;
    }
    var a = F[i], b = F[j], c = 0;
    if (ctx.apart[i + "|" + j]) c += partner ? 4000 : w >= 0.5 ? 2500 : 1500;
    if (partner && (ctx.alone[i] || ctx.alone[j])) c += 900 * (ctx.alone[i] + ctx.alone[j]);
    c += W.beh * 42 * w * a.hi * b.hi;
    c -= W.role * 12 * w * (a.hi * b.role + b.hi * a.role);
    c += W.spread * 5 * w * a.attention * b.attention;
    if (w >= 0.5) {
      c += W.att * 15 * w * a.lowAtt * b.lowAtt;
      if (set.attPriority === "yes") c -= W.att * 8 * w * (a.lowAtt * b.reliable + b.lowAtt * a.reliable);
      if (W.abil && a.abil != null && b.abil != null) {
        var d = Math.abs(a.abil - b.abil);
        if (set.pairing === "similar") c += W.abil * 14 * w * d * d * 4;
        else c += W.abil * 14 * w * ((d - 0.33) * (d - 0.33) * 4 + Math.max(0, 0.3 - (a.abil + b.abil) / 2) * 6);
      }
      if (set.ppLevel) c -= W.pp * set.ppLevel * 4 * w * (a.pp * b.role + b.pp * a.role);
      if (a.sen || b.sen) {
        if (set.ta !== "together") c += W.send * 12 * w * a.sen * b.sen;
        c -= W.send * 4 * w * (a.sen * b.role + b.sen * a.role);
      }
      if (a.ealEarly || b.ealEarly) {
        c += W.eal * 15 * w * a.ealEarly * b.ealEarly;
        var buddyScore = function (x, y) { // y supports x
          if (!x.ealEarly) return 0;
          if (set.ealBuddy === "language" && x.lang && x.lang === y.lang && !y.ealEarly) return 1.3;
          return (y.eal ? 0.2 : 1) * (0.5 * (y.abil == null ? 0.5 : y.abil) + 0.5 * y.role);
        };
        c -= W.eal * 12 * w * (buddyScore(a, b) + buddyScore(b, a));
      }
      if (W.gender && partner && a.gender && b.gender && a.gender === b.gender) c += W.gender * 10 * w;
      if (W.fresh && ctx.prev[i + "|" + j]) c += W.fresh * 15 * w;
    }
    return c;
  }

  function globalCost(ctx, i, seatOf) {
    // terms that depend on where another, possibly distant, student sits
    var c = 0, s = seatOf[i];
    if (s < 0 || ctx.D.seats[s].bench) return 0;
    for (var k = 0; k < ctx.together.length; k++) {
      var t = ctx.together[k];
      if (t.a !== i && t.b !== i) continue;
      var o = t.a === i ? t.b : t.a, so = seatOf[o];
      if (so < 0 || ctx.D.seats[so].bench) continue;
      var isPartner = ctx.D.seats[s].nb.some(function (n) { return n.j === so && n.w >= 0.5; });
      if (!isPartner) c += 1200 + 60 * seatDist(ctx.D, s, so);
    }
    if (ctx.set.ta === "together" && ctx.F[i].sen && ctx.W.send) {
      for (var m = 0; m < ctx.senIdx.length; m++) {
        var j = ctx.senIdx[m];
        if (j === i) continue;
        var sj = seatOf[j];
        if (sj < 0 || ctx.D.seats[sj].bench) continue;
        c += ctx.W.send * 3 * seatDist(ctx.D, s, sj) / ctx.D.diag;
      }
    }
    return c;
  }

  function localCost(ctx, s, occ, seatOf) {
    var seat = ctx.D.seats[s], i = occ[s];
    var c = unary(ctx, i, s, occ);
    // neighbours' left-handed clash depends on this seat too
    if (seat.rightSame >= 0) { var r = occ[seat.rightSame]; if (r >= 0) c += handOnly(ctx, r, seat.rightSame, occ); }
    if (seat.leftSame >= 0) { var l = occ[seat.leftSame]; if (l >= 0) c += handOnly(ctx, l, seat.leftSame, occ); }
    for (var k = 0; k < seat.nb.length; k++) {
      var n = seat.nb[k];
      c += pair(ctx, i, occ[n.j], n.w, n.p, s, n.j);
    }
    if (i >= 0) c += globalCost(ctx, i, seatOf);
    return c;
  }
  function handOnly(ctx, i, s, occ) {
    if (!ctx.W.hand) return 0;
    var f = ctx.F[i], seat = ctx.D.seats[s], c = 0;
    if (f.lefty && seat.leftSame >= 0) { var o = occ[seat.leftSame]; if (o >= 0 && !ctx.F[o].lefty) c += ctx.W.hand * 8; }
    if (!f.lefty && seat.rightSame >= 0) { var o2 = occ[seat.rightSame]; if (o2 >= 0 && ctx.F[o2].lefty) c += ctx.W.hand * 8; }
    return c;
  }

  function totalCost(ctx, occ, seatOf) {
    var c = 0, seats = ctx.D.seats;
    for (var s = 0; s < seats.length; s++) {
      c += unary(ctx, occ[s], s, occ);
      for (var k = 0; k < seats[s].nb.length; k++) {
        var n = seats[s].nb[k];
        if (n.j > s) c += pair(ctx, occ[s], occ[n.j], n.w, n.p, s, n.j);
      }
    }
    var g = 0;
    for (var i = 0; i < seatOf.length; i++) g += globalCost(ctx, i, seatOf);
    return c + g / 2 + 0; // together/SEND terms are counted from both ends
  }

  // ---------------------------------------------------------------- search
  function optimise(ctx, opts) {
    opts = opts || {};
    var n = ctx.students.length;
    var D = ctx.D;
    // virtual bench seats when there are more students than seats
    var real = D.seats.length;
    var benchCount = Math.max(0, n - real);
    for (var b = 0; b < benchCount; b++) D.seats.push({ bench: true, nb: [], partners: [], leftSame: -1, rightSame: -1, rank: 99, front: 1, teach: 1, door: 1, edge: true, r: -9, c: -9 });
    var S = D.seats.length;
    var locks = opts.locks || {}; // studentId -> seatId
    var seatIndex = {}; D.seats.forEach(function (s, k) { if (!s.bench) seatIndex[s.id] = k; });
    var idIndex = {}; ctx.students.forEach(function (s, i) { idIndex[s.id] = i; });
    var fixedSeat = {}; // seat -> student
    Object.keys(locks).forEach(function (sid) {
      var i = idIndex[sid], s = seatIndex[locks[sid]];
      if (i != null && s != null && fixedSeat[s] == null) fixedSeat[s] = i;
    });
    var fixedStudent = {}; Object.keys(fixedSeat).forEach(function (s) { fixedStudent[fixedSeat[s]] = +s; });
    var movable = []; for (var s0 = 0; s0 < S; s0++) if (fixedSeat[s0] == null) movable.push(s0);
    var rnd = rngFrom(opts.seed || 1);
    var restarts = opts.restarts || 3;
    var iters = opts.iters || Math.min(60000, 1200 * Math.max(10, n));
    var best = null, bestCost = Infinity;

    for (var rs = 0; rs < restarts; rs++) {
      var occ = new Array(S).fill(-1), seatOf = new Array(n).fill(-1);
      Object.keys(fixedSeat).forEach(function (s) { occ[s] = fixedSeat[s]; seatOf[fixedSeat[s]] = +s; });
      var free = movable.slice();
      // start: previous best (if given) for the first restart, otherwise random
      if (rs === 0 && opts.start) {
        Object.keys(opts.start).forEach(function (sid) {
          var i = idIndex[sid], s = seatIndex[opts.start[sid]];
          if (i != null && s != null && occ[s] < 0 && seatOf[i] < 0) { occ[s] = i; seatOf[i] = s; }
        });
      }
      for (var k = free.length - 1; k > 0; k--) { var j = Math.floor(rnd() * (k + 1)); var t = free[k]; free[k] = free[j]; free[j] = t; }
      var fp = 0;
      for (var i = 0; i < n; i++) {
        if (seatOf[i] >= 0) continue;
        while (fp < free.length && occ[free[fp]] >= 0) fp++;
        if (fp < free.length) { occ[free[fp]] = i; seatOf[i] = free[fp]; fp++; }
      }
      var cur = totalCost(ctx, occ, seatOf);
      var T0 = opts.T0 || 60, T1 = 0.05;
      var localBest = cur, localOcc = occ.slice();
      for (var it = 0; it < iters; it++) {
        var T = T0 * Math.pow(T1 / T0, it / iters);
        var a = movable[Math.floor(rnd() * movable.length)], bb = movable[Math.floor(rnd() * movable.length)];
        if (a === bb) continue;
        var ia = occ[a], ib = occ[bb];
        if (ia < 0 && ib < 0) continue;
        var adj = null;
        var na = D.seats[a].nb;
        for (var q = 0; q < na.length; q++) if (na[q].j === bb) { adj = na[q]; break; }
        var before = localCost(ctx, a, occ, seatOf) + localCost(ctx, bb, occ, seatOf) - (adj ? pair(ctx, ia, ib, adj.w, adj.p, a, bb) : 0) + handFix(ctx, a, bb, occ);
        occ[a] = ib; occ[bb] = ia; if (ia >= 0) seatOf[ia] = bb; if (ib >= 0) seatOf[ib] = a;
        var after = localCost(ctx, a, occ, seatOf) + localCost(ctx, bb, occ, seatOf) - (adj ? pair(ctx, ib, ia, adj.w, adj.p, a, bb) : 0) + handFix(ctx, a, bb, occ);
        var delta = after - before;
        if (delta <= 0 || rnd() < Math.exp(-delta / T)) {
          cur += delta;
          if (cur < localBest - 1e-9) { localBest = cur; localOcc = occ.slice(); }
        } else {
          occ[a] = ia; occ[bb] = ib; if (ia >= 0) seatOf[ia] = a; if (ib >= 0) seatOf[ib] = bb;
        }
      }
      var so2 = new Array(n).fill(-1); localOcc.forEach(function (i2, s2) { if (i2 >= 0) so2[i2] = s2; });
      var exact = totalCost(ctx, localOcc, so2);
      if (exact < bestCost) { bestCost = exact; best = localOcc; }
    }
    var plan = {}, unseated = [];
    best.forEach(function (i, s) { if (i >= 0) { if (D.seats[s].bench) unseated.push(ctx.students[i].id); else plan[ctx.students[i].id] = D.seats[s].id; } });
    // remove bench seats again
    D.seats = D.seats.filter(function (s) { return !s.bench; });
    return { plan: plan, unseated: unseated, cost: bestCost };
  }
  // when a and b are left/right neighbours, the hand terms of the two seats are each counted twice
  // in localCost (own unary + neighbour's handOnly). Correct for that so the delta stays exact.
  function handFix(ctx, a, b, occ) {
    var A = ctx.D.seats[a];
    if (A.leftSame !== b && A.rightSame !== b) return 0;
    var ia = occ[a], ib = occ[b];
    return -((ia >= 0 ? handOnly(ctx, ia, a, occ) : 0) + (ib >= 0 ? handOnly(ctx, ib, b, occ) : 0));
  }

  // ---------------------------------------------------------------- reading a plan
  function planArrays(ctx, plan) {
    var seatIndex = {}; ctx.D.seats.forEach(function (s, k) { seatIndex[s.id] = k; });
    var occ = new Array(ctx.D.seats.length).fill(-1), seatOf = new Array(ctx.students.length).fill(-1);
    ctx.students.forEach(function (s, i) {
      var k = seatIndex[plan[s.id]];
      if (k != null && occ[k] < 0) { occ[k] = i; seatOf[i] = k; }
    });
    return { occ: occ, seatOf: seatOf };
  }
  function neighboursOf(ctx, A, i, minW) {
    var s = A.seatOf[i];
    if (s < 0) return [];
    return ctx.D.seats[s].nb.filter(function (n) { return n.w >= (minW || 0) && A.occ[n.j] >= 0; }).map(function (n) { return { i: A.occ[n.j], w: n.w, p: n.p }; });
  }
  function rowWord(seat, D) {
    var n = D.rowsUsed.length;
    if (seat.rank === 0) return "front row";
    if (seat.rank === n - 1) return "back row";
    return "row " + (seat.rank + 1) + " of " + n;
  }

  function checkConstraints(ctx, A) {
    return ctx.cons.map(function (c) {
      var sa = A.seatOf[c.a], sb = c.b != null ? A.seatOf[c.b] : -1, D = ctx.D, ok = true, why = "";
      if (sa < 0 || (c.b != null && sb < 0)) return { c: c.c, ok: false, why: "not seated" };
      var seat = D.seats[sa];
      if (c.type === "apart") { ok = !seat.nb.some(function (n) { return n.j === sb; }); if (!ok) why = "they are neighbours"; }
      else if (c.type === "together") { ok = seat.nb.some(function (n) { return n.j === sb && n.w >= 0.5; }); if (!ok) why = "not at the same desk"; }
      else if (c.type === "front") { ok = seat.rank === 0; if (!ok) why = "in " + rowWord(seat, D); }
      else if (c.type === "back") { ok = seat.rank === D.rowsUsed.length - 1; if (!ok) why = "in " + rowWord(seat, D); }
      else if (c.type === "door") { ok = !D.door || seat.door <= 0.35; if (!D.door) why = "no door marked on the room"; else if (!ok) why = "not close to the door"; }
      else if (c.type === "teacher") { ok = seat.teach <= 0.35; if (!ok) why = "not close to your desk"; }
      else if (c.type === "edge") { ok = seat.edge; if (!ok) why = "not at the end of a row"; }
      else if (c.type === "alone") { ok = !seat.partners.some(function (p) { return A.occ[p] >= 0; }); if (!ok) why = "has a partner"; }
      return { c: c.c, ok: ok, why: why };
    });
  }

  var CONSTRAINT_TEXT = {
    apart: function (a, b) { return "Keep " + a + " and " + b + " apart"; },
    together: function (a, b) { return "Seat " + a + " with " + b; },
    front: function (a) { return a + " at the front"; },
    back: function (a) { return a + " at the back"; },
    door: function (a) { return a + " near the door"; },
    teacher: function (a) { return a + " near the teacher's desk"; },
    edge: function (a) { return a + " at the end of a row (aisle)"; },
    alone: function (a) { return a + " sits without a partner"; }
  };
  function describeConstraint(c, byId) {
    var a = byId[c.a] ? byId[c.a].name : "?", b = c.b && byId[c.b] ? byId[c.b].name : "?";
    return (CONSTRAINT_TEXT[c.type] || function () { return c.type; })(a, b);
  }

  // Per-student reasons ("why here?")
  function explainStudent(ctx, plan, i) {
    var A = planArrays(ctx, plan), D = ctx.D, F = ctx.F, f = F[i], s = A.seatOf[i], out = [];
    if (s < 0) return [{ t: "Not seated – there are more students than seats.", good: false }];
    var seat = D.seats[s];
    out.push({ t: "Sits in the " + rowWord(seat, D) + (seat.edge ? ", at the end of a row" : "") + (seat.teach <= 0.3 ? ", close to your desk" : "") + ".", good: true });
    var P = ctx.place[i];
    if (P.front) out.push({ t: (seat.rank === 0 ? "Front row" : "Should be at the front") + " because the notes mention " + P.label.join(", ") + ".", good: seat.rank === 0 });
    if (P.door) out.push({ t: (seat.door <= 0.4 ? "Near the door" : "Not as near the door as hoped") + " for medical or exit needs.", good: seat.door <= 0.4 });
    if (P.edge) out.push({ t: (seat.edge ? "End-of-row seat" : "Not an end-of-row seat") + " as the notes suggest.", good: seat.edge });
    checkConstraints(ctx, A).forEach(function (r, k) {
      var c = ctx.cons[k];
      var who = r.c && r.c.note ? "Note in the student data" : "Your constraint";
      if (c.a === i || c.b === i) out.push({ t: (r.ok ? who + " is met: " : who + " isn't met (" + r.why + "): ") + describeConstraint(r.c, ctx.byId), good: r.ok });
    });
    var nbs = neighboursOf(ctx, A, i, 0.5);
    var partnerNames = nbs.map(function (n) { return ctx.students[n.i].name; });
    if (!nbs.length) out.push({ t: "No direct partner" + (f.hi ? " – a spare seat keeps them focused." : "."), good: true });
    else out.push({ t: "Works with " + listNames(partnerNames) + ".", good: true });
    if (f.hi) {
      var hiNb = neighboursOf(ctx, A, i, 0).filter(function (n) { return F[n.i].hi > 0.3; });
      var sevTxt = f.severe ? ", and the incidents are among the most serious in the class (" + (Math.round(ctx.students[i].severity * 10) / 10) + " points per event)" : "";
      out.push({ t: "High negative behaviour points (" + ctx.students[i].neg + ")" + sevTxt + (hiNb.length ? " – near " + listNames(hiNb.map(function (n) { return ctx.students[n.i].name; })) + ", who " + (hiNb.length === 1 ? "also has" : "also have") + " high points (couldn't avoid it)." : " – no other high-scoring student sits nearby."), good: !hiNb.length });
      var roles = nbs.filter(function (n) { return F[n.i].role > 0.4; });
      if (roles.length) out.push({ t: "Partnered with a positive role model: " + listNames(roles.map(function (n) { return ctx.students[n.i].name; })) + ".", good: true });
      if (ctx.set.hiPlace === "teacher") out.push({ t: seat.teach <= 0.45 ? "Within easy reach of your desk." : "Further from your desk than ideal.", good: seat.teach <= 0.45 });
    } else if (f.role > 0.5 && nbs.some(function (n) { return F[n.i].hi > 0.3; })) out.push({ t: "Strong positive behaviour – placed as a role model.", good: true });
    if (f.band && ctx.W.abil) {
      var pb = nbs.filter(function (n) { return F[n.i].band; }).map(function (n) { return ctx.students[n.i].name.split(" ")[0] + " (" + bandWord(F[n.i].band) + ")"; });
      out.push({ t: "Attainment: " + bandWord(f.band) + (pb.length ? "; partner" + (pb.length > 1 ? "s " : " ") + listNames(pb) : "") + (ctx.set.pairing === "similar" ? " – similar-ability pairing." : " – mixed-ability pairing."), good: true });
    }
    if (f.under) out.push({ t: "Working below target (" + ctx.students[i].current + " vs " + ctx.students[i].target + ")" + (seat.front <= 0.5 ? " – placed in the front half." : "."), good: seat.front <= 0.5 });
    if (f.pp) out.push({ t: (ctx.students[i].cla ? "Looked-after child" : "Pupil premium") + (seat.front <= 0.5 ? " – in the front half, easy to check in with." : " – couldn't be placed in the front half."), good: seat.front <= 0.5 });
    if (f.sen) out.push({ t: "SEND (" + (ctx.students[i].sen === "E" ? "EHCP" : "SEN support") + ")" + (ctx.set.ta === "together" ? " – seated near the other SEND students for the TA." : " – in the " + (seat.front <= 0.5 ? "front half" : "back half") + " with a supportive partner."), good: true });
    if (f.lowAtt) {
      var rel = nbs.filter(function (n) { return F[n.i].reliable >= 0.5; });
      out.push({ t: "Attendance " + ctx.students[i].attendance + "%" + (rel.length ? " – sits with a reliable attender (" + listNames(rel.map(function (n) { return ctx.students[n.i].name.split(" ")[0]; })) + ") to catch up from." : "."), good: !!rel.length });
    }
    if (f.lowHw) out.push({ t: "Homework completion " + ctx.students[i].homework + "%" + (seat.front <= 0.5 ? " – in the front half so you can check in on independent learning." : "."), good: seat.front <= 0.5 });
    if (f.ealEarly) {
      var buddy = nbs.filter(function (n) { return !F[n.i].ealEarly; });
      out.push({ t: "Early-stage EAL" + (ctx.students[i].language ? " (" + ctx.students[i].language + ")" : "") + (buddy.length ? " – buddy: " + listNames(buddy.map(function (n) { return ctx.students[n.i].name.split(" ")[0] + (F[n.i].lang && F[n.i].lang === f.lang ? " (same language)" : ""); })) + "." : "."), good: !!buddy.length });
    }
    if (f.lefty && ctx.W.hand) out.push({ t: "Left-handed" + (seat.leftSame >= 0 && A.occ[seat.leftSame] >= 0 && !F[A.occ[seat.leftSame]].lefty ? " – a right-hander sits on their left (elbows may clash)." : " – on the left of the pair, so no elbow clash."), good: !(seat.leftSame >= 0 && A.occ[seat.leftSame] >= 0 && !F[A.occ[seat.leftSame]].lefty) });
    if (ctx.W.fresh) {
      var same = nbs.filter(function (n) { return ctx.prev[i + "|" + n.i]; });
      if (same.length) out.push({ t: "Still next to a current partner (" + listNames(same.map(function (n) { return ctx.students[n.i].name.split(" ")[0]; })) + ").", good: false });
    }
    return out;
  }
  function bandWord(b) { return b === "H" ? "higher" : b === "M" ? "middle" : "lower"; }

  // ---------------------------------------------------------------- questions for the teacher
  function questions(ctx, plan, unseated) {
    var Q = [], has = ctx.has, F = ctx.F, S = ctx.students, D = ctx.D;
    var name = function (i) { return S[i].name; };
    var nSeats = D.seats.length, nStu = S.length;
    if (nStu > nSeats) Q.push({ id: "capacity", text: "There are " + nStu + " students but only " + nSeats + " seats, so " + plural(nStu - nSeats, "student is", "students are") + " left without a seat. What would you like to do?", choices: [["addrow", "Add a row of desks"], ["edit", "I'll edit the room myself"]], action: true });
    var hiList = F.filter(function (f) { return f.hi > 0.3; });
    if (has.behaviour && hiList.length >= 2) Q.push({ id: "hiPlace", text: "Where should the " + plural(hiList.length, "student") + " with the most negative behaviour points (" + listNames(hiList.map(function (f) { return f.first; }), 5) + ") sit?", choices: [["teacher", "Near my desk"], ["front", "Towards the front"], ["spread", "Just spread them out"]], def: "teacher" });
    if (has.ability) Q.push({ id: "pairing", text: "How should partners be matched by attainment and aptitude?", choices: [["mixed", "Mixed ability (stretch and support)"], ["similar", "Similar ability"], ["none", "Don't consider ability"]], def: "mixed" });
    var senCount = F.filter(function (f) { return f.sen > 0; }).length;
    if (has.sen && senCount >= 2) Q.push({ id: "ta", text: "There " + (senCount === 1 ? "is 1 student" : "are " + senCount + " students") + " with SEND. Is there a teaching assistant in this lesson?", choices: [["together", "Yes – seat SEND students near each other for the TA"], ["spread", "Yes – but spread them out"], ["none", "No TA"]], def: "none" });
    if (has.gender) Q.push({ id: "gender", text: "Should partners be boy/girl where possible?", choices: [["mix", "Yes, mix them"], ["none", "No preference"]], def: "none" });
    if (has.current) Q.push({ id: "fresh", text: "Should the new plan split up current partners?", choices: [["avoid", "Yes – mix everyone up"], ["none", "Don't mind"]], def: "none" });
    var low = F.filter(function (f) { return f.lowAtt > 0; });
    if (has.attendance && low.length) Q.push({ id: "att", text: plural(low.length, "student has", "students have") + " attendance below 90% (" + listNames(low.map(function (f) { return f.first + " " + S[f.i].attendance + "%"; }), 4) + "). Should they sit nearer the front with a reliable partner, even if that loosens ability pairing?", choices: [["yes", "Yes, prioritise them"], ["no", "Treat them like everyone else"]], def: "yes" });
    if (has.pp) Q.push({ id: "pp", text: "How strongly should pupil premium and looked-after students be prioritised for front and central seats?", choices: [["strong", "Strongly"], ["normal", "Normally"], ["off", "Not at all"]], def: "normal" });
    var early = F.filter(function (f) { return f.ealEarly; });
    if (early.length && early.some(function (f) { return f.lang && F.some(function (g) { return g !== f && g.lang === f.lang && !g.ealEarly; }); }))
      Q.push({ id: "eal", text: "Some early-stage EAL students share a home language with a classmate. Who should they sit with?", choices: [["language", "A same-language buddy"], ["english", "A strong English speaker"]], def: "english" });
    if (nSeats >= nStu + 2 && has.behaviour && hiList.length) Q.push({ id: "spare", text: "There are " + (nSeats - nStu) + " spare seats. Use them to give the students with the most negative behaviour points a desk to themselves?", choices: [["isolate", "Yes"], ["front", "No – just fill from the front"]], def: "isolate" });
    // pairs of high-behaviour students who currently sit together
    var asked = 0;
    for (var i = 0; i < F.length && asked < 2; i++) for (var j = i + 1; j < F.length && asked < 2; j++) {
      if (F[i].hi > 0.5 && F[j].hi > 0.5 && ctx.prev[i + "|" + j]) {
        var already = ctx.cons.some(function (c) { return c.type === "apart" && ((c.a === i && c.b === j) || (c.a === j && c.b === i)); });
        if (!already) { Q.push({ id: "pairApart:" + S[i].id + ":" + S[j].id, text: name(i) + " and " + name(j) + " both have high negative behaviour points and sit together at the moment. Make sure they're kept apart?", choices: [["yes", "Yes – add it as a constraint"], ["no", "Let the rules decide"]], action: true }); asked++; }
      }
    }
    F.forEach(function (f) {
      f.needs.forEach(function (nr) {
        if (nr.place === "ask") Q.push({ id: "note:" + f.id, text: "The notes for " + S[f.i].name + " say “" + S[f.i].notes + "”. Where would they be best placed?", choices: [["front", "Near the front"], ["door", "Near the door"], ["edge", "End of a row"], ["none", "No preference"]], def: "none" });
        if (nr.place === "front") Q.push({ id: "front:" + f.id, text: "The notes for " + S[f.i].name + " mention " + nr.label + " (“" + S[f.i].notes + "”). Keep them in the front row?", choices: [["yes", "Yes, front row"], ["no", "No, not needed"]], def: "yes" });
      });
    });
    var front = F.filter(function (f) { return ctx.place[f.i].front; }).length + ctx.cons.filter(function (c) { return c.type === "front"; }).length;
    var frontSeats = D.seats.filter(function (s) { return s.rank === 0; }).length;
    if (front > frontSeats) Q.push({ id: "frontRoom", text: front + " students need the front, but the front row only has " + frontSeats + " seats. Some will be in the second row – add seats to the front row in the Room tab if that isn't acceptable.", choices: [["ok", "Second row is fine"]], def: "ok" });
    if (ctx.cons.some(function (c) { return c.type === "door"; }) && !D.door) Q.push({ id: "nodoor", text: "One of your constraints mentions the door, but no door is marked on the room. Mark it in the Room tab so I can use it.", choices: [["ok", "OK"]], def: "ok" });
    // specific questions about named students first, then general strategy
    var rank = function (q) { return /^(capacity|pairApart|front:|note:|frontRoom|nodoor)/.test(q.id) ? 0 : 1; };
    return Q.map(function (q, k) { return { q: q, k: k }; }).sort(function (a, b) { return rank(a.q) - rank(b.q) || a.k - b.k; }).map(function (x) { return x.q; });
  }

  // ---------------------------------------------------------------- summary paragraph
  function summary(ctx, plan, unseated) {
    var A = planArrays(ctx, plan), D = ctx.D, F = ctx.F, S = ctx.students, set = ctx.set, W = ctx.W, has = ctx.has;
    var nm = function (i) { return S[i].name.split(" ")[0]; };
    var seated = S.length - unseated.length;
    var paras = [];
    var blockedN = D.L.cells.filter(function (t) { return t === "blocked"; }).length;
    var p1 = "I seated " + plural(seated, "student") + " in " + (/^custom$/i.test(D.L.name || "") ? "your room" : "“" + D.L.name + "”") + ", which has " + plural(D.seats.length, "usable seat") + " across " + plural(D.rowsUsed.length, "row") + (blockedN ? "; " + plural(blockedN, "desk") + " marked “not used” " + (blockedN === 1 ? "was" : "were") + " left empty" : "") + ".";
    var checks = checkConstraints(ctx, A);
    if (checks.length) {
      var met = checks.filter(function (c) { return c.ok; });
      if (met.length === checks.length) p1 += checks.length === 1 ? " Your constraint is met." : " All " + checks.length + " of your constraints are met.";
      else p1 += " " + met.length + " of your " + checks.length + " constraints are met; " + listNames(checks.filter(function (c) { return !c.ok; }).map(function (c) { return "“" + describeConstraint(c.c, ctx.byId) + "” (" + c.why + ")"; })) + " couldn't be – please check " + (checks.length - met.length === 1 ? "it" : "them") + ".";
    }
    var needIdx = F.filter(function (f) { return ctx.place[f.i].front || ctx.place[f.i].door || ctx.place[f.i].edge; }).map(function (f) { return f.i; });
    if (needIdx.length && W.needs) {
      var frontOk = needIdx.filter(function (i) { return ctx.place[i].front && A.seatOf[i] >= 0 && D.seats[A.seatOf[i]].rank === 0; });
      var parts = needIdx.map(function (i) { return nm(i) + " (" + ctx.place[i].label.join(", ") + ")"; });
      p1 += " Access needs from the notes came first: " + listNames(parts, 5) + (frontOk.length ? ", with " + listNames(frontOk.map(nm)) + " in the front row" : "") + ".";
    }
    paras.push(p1);

    var p2 = [];
    var hi = F.filter(function (f) { return f.hi > 0.3; }).map(function (f) { return f.i; });
    if (has.behaviour && hi.length) {
      var clash = 0;
      hi.forEach(function (i) { neighboursOf(ctx, A, i, 0).forEach(function (n) { if (F[n.i].hi > 0.3 && n.i > i) clash++; }); });
      var withRole = hi.filter(function (i) { return neighboursOf(ctx, A, i, 0.5).some(function (n) { return F[n.i].role > 0.4; }); });
      var alone = hi.filter(function (i) { return A.seatOf[i] >= 0 && neighboursOf(ctx, A, i, 0.5).length === 0; });
      var near = hi.filter(function (i) { return A.seatOf[i] >= 0 && D.seats[A.seatOf[i]].teach <= 0.45; });
      var t;
      if (hi.length === 1) {
        var only = hi[0], onlySeat = A.seatOf[only] >= 0 ? D.seats[A.seatOf[only]] : null;
        t = nm(only) + " has the highest negative behaviour points" + (set.hiPlace === "teacher" && D.teacher && onlySeat ? (onlySeat.teach <= 0.45 ? " and sits within easy reach of your desk" : ", though they couldn't be placed close to your desk") : set.hiPlace === "front" ? " and sits towards the front" : "") + ".";
      } else {
        t = "The " + plural(hi.length, "student") + " with the highest negative behaviour points (" + listNames(hi.map(nm), 6) + ") " + (clash === 0 ? "are spread out – none sits next to another" : "are spread out as far as the room allows, though " + plural(clash, "pair") + " still sit" + (clash === 1 ? "s" : "") + " close together");
        if (set.hiPlace === "teacher" && D.teacher) t += ", and " + (near.length === hi.length ? "all of them are" : near.length + " of them are") + " within easy reach of your desk";
        else if (set.hiPlace === "front") t += ", towards the front of the room";
        t += ".";
      }
      if (withRole.length) t += " " + listNames(withRole.map(nm)) + (withRole.length === 1 ? " sits" : " sit") + " with a positive role model.";
      if (alone.length) t += " " + listNames(alone.map(nm)) + (alone.length === 1 ? " has" : " have") + " a desk to themselves.";
      if (has.severity) t += " How serious the incidents were (points per event) counts as well as how many there were.";
      p2.push(t);
    } else if (!has.behaviour) p2.push("No behaviour data was found, so behaviour rules were skipped.");

    if (has.ability && W.abil) {
      var pairs = [], seen = {};
      S.forEach(function (_, i) { neighboursOf(ctx, A, i, 0.5).forEach(function (n) { var k = Math.min(i, n.i) + "|" + Math.max(i, n.i); if (!seen[k] && n.p) { seen[k] = 1; pairs.push([i, n.i]); } }); });
      var withBands = pairs.filter(function (p) { return F[p[0]].band && F[p[1]].band; });
      if (withBands.length) {
        if (set.pairing === "similar") {
          var same = withBands.filter(function (p) { return F[p[0]].band === F[p[1]].band; }).length;
          p2.push("Partners are matched by similar attainment: " + same + " of " + withBands.length + " pairs share an attainment band.");
        } else {
          var adjBand = withBands.filter(function (p) { var o = { H: 2, M: 1, L: 0 }; return Math.abs(o[F[p[0]].band] - o[F[p[1]].band]) === 1; }).length;
          var lowLow = withBands.filter(function (p) { return F[p[0]].band === "L" && F[p[1]].band === "L"; }).length;
          p2.push("Partners are mixed-ability: " + adjBand + " of " + withBands.length + " pairs are one attainment band apart (e.g. higher with middle)" + (lowLow ? ", although " + plural(lowLow, "pair") + " of lower attainers couldn't be avoided." : ", and no two lower attainers sit together."));
        }
      }
    } else if (!has.ability) p2.push("No attainment or aptitude data was found, so ability pairing was skipped.");
    if (p2.length) paras.push(p2.join(" "));

    var p3 = [];
    var ppI = F.filter(function (f) { return f.pp; }).map(function (f) { return f.i; });
    if (ppI.length && set.ppLevel && W.pp) {
      var frontHalf = ppI.filter(function (i) { return A.seatOf[i] >= 0 && D.seats[A.seatOf[i]].front <= 0.5; });
      p3.push(frontHalf.length + " of the " + plural(ppI.length, "pupil premium or looked-after student") + " are in the front half of the room, where you can check in quickly.");
    }
    var senI = F.filter(function (f) { return f.sen; }).map(function (f) { return f.i; });
    if (senI.length && W.send) {
      var eh = senI.filter(function (i) { return S[i].sen === "E"; }).length;
      p3.push("The " + plural(senI.length, "student") + " with SEND" + (eh ? " (" + eh + " with an EHCP)" : "") + (set.ta === "together" ? " are seated close together so the teaching assistant can support them." : " are spread out, mostly in the front half, each next to a supportive partner."));
    }
    var lowI = F.filter(function (f) { return f.lowAtt; }).map(function (f) { return f.i; });
    if (lowI.length && W.att) {
      var withRel = lowI.filter(function (i) { return neighboursOf(ctx, A, i, 0.5).some(function (n) { return F[n.i].reliable >= 0.5; }); });
      p3.push("Of the " + plural(lowI.length, "student") + " with attendance under 90%, " + withRel.length + " sit" + (withRel.length === 1 ? "s" : "") + " with a reliable attender to catch up from" + (set.attPriority === "yes" ? " and they are nearer the front" : "") + ".");
    }
    var earlyI = F.filter(function (f) { return f.ealEarly; }).map(function (f) { return f.i; });
    if (earlyI.length && W.eal) {
      p3.push("Early-stage EAL " + (earlyI.length === 1 ? "learner " : "learners ") + listNames(earlyI.map(nm)) + (earlyI.length === 1 ? " has" : " have") + " a " + (set.ealBuddy === "language" ? "same-language buddy where possible" : "supportive, confident English speaker as a partner") + ".");
    }
    if (W.gender && has.gender) {
      var gp = 0, mixed = 0, seen2 = {};
      S.forEach(function (_, i) { neighboursOf(ctx, A, i, 1).forEach(function (n) { var k = Math.min(i, n.i) + "|" + Math.max(i, n.i); if (!seen2[k] && F[i].gender && F[n.i].gender) { seen2[k] = 1; gp++; if (F[i].gender !== F[n.i].gender) mixed++; } }); });
      if (gp) p3.push(mixed + " of " + gp + " partnerships are boy/girl.");
    }
    if (W.fresh && has.current) {
      var kept = 0, seen3 = {};
      S.forEach(function (_, i) { neighboursOf(ctx, A, i, 0.5).forEach(function (n) { var k = Math.min(i, n.i) + "|" + Math.max(i, n.i); if (!seen3[k] && ctx.prev[i + "|" + n.i]) { seen3[k] = 1; kept++; } }); });
      p3.push(kept ? plural(kept, "current partnership") + " survived the reshuffle." : "No current partnerships were kept.");
    }
    var leftBad = F.filter(function (f) { if (!f.lefty || A.seatOf[f.i] < 0) return false; var st = D.seats[A.seatOf[f.i]]; return st.leftSame >= 0 && A.occ[st.leftSame] >= 0 && !F[A.occ[st.leftSame]].lefty; });
    if (has.lefty && W.hand) p3.push(leftBad.length ? listNames(leftBad.map(function (f) { return nm(f.i); })) + " is left-handed with a right-hander on their left – worth a quick swap." : "Left-handers sit on the left of their pair, so no elbows clash.");
    if (p3.length) paras.push(p3.join(" "));

    var p4 = [];
    if (unseated.length) p4.push("There weren't enough seats: " + listNames(unseated.map(function (id) { return ctx.byId[id].name; })) + " still need" + (unseated.length === 1 ? "s" : "") + " a seat.");
    var skipped = [];
    if (!has.attendance) skipped.push("attendance");
    if (!has.pp) skipped.push("pupil premium");
    if (!has.sen) skipped.push("SEND");
    if (skipped.length && (has.behaviour || has.ability)) p4.push("No " + listNames(skipped) + " data was found, so " + (skipped.length === 1 ? "that rule was" : "those rules were") + " skipped.");
    p4.push("This is a starting point: drag students to swap seats, lock anyone who must stay put, and press Suggest seating again to re-plan around them.");
    paras.push(p4.join(" "));
    return paras;
  }

  // ---------------------------------------------------------------- plain-English constraints
  function findMentions(text, students) {
    var low = " " + text.toLowerCase().replace(/[^a-z0-9' -]+/g, " ") + " ";
    var firstCount = {}, lastCount = {};
    students.forEach(function (s) {
      var p = s.name.toLowerCase().split(/\s+/);
      firstCount[p[0]] = (firstCount[p[0]] || 0) + 1;
      var l = p[p.length - 1]; lastCount[l] = (lastCount[l] || 0) + 1;
    });
    var hits = [];
    students.forEach(function (s) {
      var full = s.name.toLowerCase().replace(/[^a-z0-9' -]+/g, " ").replace(/\s+/g, " ").trim();
      var p = full.split(" "), first = p[0], last = p[p.length - 1];
      var idx = low.indexOf(" " + full + " ");
      if (idx < 0 && firstCount[first] === 1) idx = low.search(new RegExp("[ ]" + first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?:'s)?[ ]"));
      if (idx < 0 && lastCount[last] === 1 && p.length > 1) idx = low.indexOf(" " + last + " ");
      if (idx >= 0) hits.push({ id: s.id, at: idx });
    });
    hits.sort(function (a, b) { return a.at - b.at; });
    return hits.map(function (h) { return h.id; });
  }
  function parseConstraint(text, students) {
    var ids = findMentions(text, students);
    var t = text.toLowerCase();
    var out = [];
    if (!ids.length) return { error: "I couldn't find a student's name in that. Try e.g. “Do not sit Ava and Leo together”." };
    if (ids.length >= 2) {
      var apart = /(\bnot\b|n't|never|apart|away from|separate|split|avoid|keep .* away|far from|distance)/.test(t);
      var together = /(together|next to|beside|alongside|with|pair|partner|near|same (desk|table))/.test(t);
      var type = apart ? "apart" : together ? "together" : null;
      if (!type) return { error: "I found " + ids.length + " students but couldn't tell whether to keep them together or apart." };
      for (var i = 0; i < ids.length; i++) for (var j = i + 1; j < ids.length; j++) out.push({ type: type, a: ids[i], b: ids[j] });
      return { add: out };
    }
    var id = ids[0];
    var rules = [
      ["front", /(front|see|sight|vision|visual|glasses|eyes|board|hear|hearing|deaf|ear)/],
      ["back", /(\bback\b|rear)/],
      ["door", /(door|exit|leave)/],
      ["teacher", /(my desk|teacher|near me|close to me|\bdesk\b|keep an eye)/],
      ["edge", /(\bend\b|aisle|edge|\bside\b|outside seat)/],
      ["alone", /(alone|on (his|her|their) own|by (him|her)self|by themselves|no partner|single desk|isolat)/]
    ];
    for (var k = 0; k < rules.length; k++) if (rules[k][1].test(t)) { out.push({ type: rules[k][0], a: id }); break; }
    if (!out.length) return { error: "I found the student but not what to do. Try “at the front”, “near the door”, “near my desk”, “at the back”, “on their own” or “end of a row”." };
    return { add: out };
  }

  var TEMPLATE_CSV = "Name,Gender,Pupil premium,SEN,EAL,First language,Looked after,Positive points,Negative points,Attendance %,Homework completion %,KS2 scaled score,CAT mean SAS,Current grade,Target grade,Notes,Current seat row,Current seat column\n" +
    "Ava Example,F,Yes,K,No,English,No,52,3,96.4,92,108,112,6,7,Wears glasses,1,1\n" +
    "Leo Sample,M,No,,Yes,Polish,No,18,21,88.0,55,97,94,4,5,New to English this year,1,2\n";

  global.SeatEngine = {
    parseTable: parseTable, guessMapping: guessMapping, rowsToStudents: rowsToStudents, FIELDS: FIELDS,
    parseGrade: parseGrade, parsePct: parsePct, parseNum: parseNum, parseGender: parseGender, yes: yes,
    PRESETS: PRESETS, blankLayout: blankLayout, deriveLayout: deriveLayout,
    features: features, RULES: RULES, WEIGHT_LABELS: WEIGHT_LABELS, defaultRuleLevels: defaultRuleLevels,
    makeContext: function (students, layout, constraints, answers, levels) {
      var ctx = makeContext(students, layout, constraints, answers, levels);
      ctx.byId = {}; students.forEach(function (s) { ctx.byId[s.id] = s; });
      return ctx;
    },
    optimise: optimise, planArrays: planArrays, checkConstraints: checkConstraints, describeConstraint: describeConstraint,
    explainStudent: explainStudent, questions: questions, summary: summary, parseConstraint: parseConstraint,
    TEMPLATE_CSV: TEMPLATE_CSV, totalCost: totalCost, listNames: listNames
  };
})(window);
