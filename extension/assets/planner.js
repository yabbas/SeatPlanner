/* Seat Planner – the planner screen. Uses SeatEngine (engine.js). Everything stays in this browser. */
(function () {
  "use strict";
  var E = window.SeatEngine, Store = window.SeatStore;
  var IN_EXT = /^(chrome|moz)-extension:$/.test(location.protocol) && typeof chrome !== "undefined" && !!(chrome.runtime && chrome.runtime.id);
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function toast(msg) { var t = $("toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.remove("show"); }, 2600); }
  function uid() { return "c" + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36); }

  // ---------------------------------------------------------------- state
  // state: { classes, current, rooms, pairs } – kept in IndexedDB by store.js
  var state = { classes: {}, current: null, rooms: {}, pairs: [] };
  var ui = { tab: "class", selected: null, seatSel: null, moveFrom: null, colour: "band", view: "new", showAnswered: false, importRows: null, importMap: null, busy: false, sort: "name", sortDir: 1, filter: "", brush: "seat" };

  // Replace the whole state in place (other code keeps a reference to the object).
  function setState(s) {
    s = s || {};
    var classes = s.classes || {};
    // sample classes from pre-release versions are not real data: drop them
    Object.keys(classes).forEach(function (id) { if (classes[id].demo) delete classes[id]; else { classes[id].saved = classes[id].saved || []; classes[id].constraints = classes[id].constraints || []; classes[id].locks = classes[id].locks || {}; } });
    state.classes = classes;
    state.current = s.current && classes[s.current] ? s.current : null;
    state.rooms = s.rooms || {};
    state.pairs = s.pairs || [];
    if (notesCache) notesCache = new WeakMap();
  }
  function save() { Store.save(state); }
  // another Seat Planner tab saved: load its data so this tab doesn't overwrite it with an older copy
  Store.onExternalChange(function () {
    if (Store.busy()) return; // our own newer change is being written
    Store.load().then(function (s) {
      var cur = state.current, g4s = ui.g4s;
      setState(s);
      if (cur && state.classes[cur]) state.current = cur;
      undoStack = undoStack.filter(function (u) { return !!state.classes[u.cid]; });
      ui.g4s = g4s;
      if (ui.busy) return;
      var pb = $("pasteBox"), pasted = pb ? pb.value : "";
      if (!state.current) showFirstClass(); else renderAll();
      if (pasted && $("pasteBox")) $("pasteBox").value = pasted;
    });
  });
  Store.onError(function () { toast("This browser couldn't save your classes (storage full or blocked). Back up your data from the Help menu before closing the page."); });
  function classIds() {
    return Object.keys(state.classes).sort(function (a, b) { return state.classes[a].name.localeCompare(state.classes[b].name, undefined, { numeric: true }); });
  }
  function cls() { return state.current ? state.classes[state.current] : null; }

  // ---------------------------------------------------------------- pairs that apply in every class
  // A "keep apart" / "sit together" pair can be shared across classes. Students are matched by UPN, or by
  // their GO 4 Schools student id, so the pair is applied in every class the two students share.
  function studentKeys(s, c) {
    var k = [];
    if (s.upn) k.push("upn:" + String(s.upn).trim().toUpperCase());
    if (c && c.source && c.source.kind === "g4s") k.push("g4s:" + s.id);
    return k;
  }
  function keyIndex(c) {
    var ix = {};
    c.students.forEach(function (s) { studentKeys(s, c).forEach(function (k) { ix[k] = s.id; }); });
    return ix;
  }
  function findIn(ix, keys) { for (var i = 0; i < keys.length; i++) if (ix[keys[i]]) return ix[keys[i]]; return null; }
  function sharedFor(c) {
    var ix = keyIndex(c), out = [];
    state.pairs.forEach(function (p, i) {
      var a = findIn(ix, p.a.keys), b = findIn(ix, p.b.keys);
      if (a && b && a !== b) out.push({ type: p.type, a: a, b: b, shared: i });
    });
    return out;
  }
  function classesWithPair(p) {
    return Object.keys(state.classes).filter(function (id) { var ix = keyIndex(state.classes[id]); return findIn(ix, p.a.keys) && findIn(ix, p.b.keys); });
  }
  // ---------------------------------------------------------------- seating codes in student notes (notes-codes.js)
  var notesCache = typeof WeakMap === "function" ? new WeakMap() : null;
  function noteTextOf(s) { return s.noteText != null ? s.noteText : s.notes || ""; }
  function notesFor(c) {
    if (!window.SeatNotes) return { cons: [], warnings: [], mentions: [] };
    var hit = notesCache && notesCache.get(c.students);
    if (hit) return hit;
    var r = window.SeatNotes.constraintsFor(c.students, noteTextOf);
    if (notesCache) notesCache.set(c.students, r);
    return r;
  }
  function activeNoteCons(c) { var off = c.noteOff || {}; return notesFor(c).cons.filter(function (k) { return !off[k.key]; }); }
  function allCons(c) { return c.constraints.concat(sharedFor(c)).concat(activeNoteCons(c)); }
  // names in notes that don't match a student in any class – probably a typo
  function unknownNoteNames(c) {
    var known = {};
    Object.keys(state.classes).forEach(function (id) { state.classes[id].students.forEach(function (s) { window.SeatNotes.nameKeys(s.name).forEach(function (k) { known[k] = 1; }); }); });
    return notesFor(c).mentions.filter(function (m) {
      if (m.found) return false;
      var k = window.SeatNotes.norm(m.name), p = k.split(" ");
      return !known[k] && !(p.length > 2 && known[p[0] + " " + p[p.length - 1]]);
    });
  }
  function ctxFor(c) { return E.makeContext(c.students, c.layout, allCons(c), c.answers, c.levels); }
  function shareConstraint(i) {
    var c = cls(), k = c.constraints[i], byId = {};
    c.students.forEach(function (s) { byId[s.id] = s; });
    var sa = byId[k.a], sb = byId[k.b], ka = studentKeys(sa, c), kb = studentKeys(sb, c);
    if (!ka.length || !kb.length) { toast("These students can't be matched in other classes (no UPN in the data)."); return; }
    checkpoint("share a constraint");
    var p = { type: k.type, a: { keys: ka, name: sa.name }, b: { keys: kb, name: sb.name } };
    state.pairs.push(p);
    c.constraints.splice(i, 1);
    var ids = classesWithPair(p);
    ids.forEach(function (id) { var o = state.classes[id]; if (o !== c && o.plan) o.stale = true; });
    save(); renderTabs();
    toast(ids.length > 1 ? "Now applies in all " + ids.length + " classes " + sa.name.split(" ")[0] + " and " + sb.name.split(" ")[0] + " share. Those classes will re-plan when you open them." : "Saved for all classes – they only share this class at the moment.");
  }
  function unshareConstraint(i) {
    var p = state.pairs[i]; if (!p) return;
    var ids = classesWithPair(p);
    if (ids.length > 1 && !window.confirm("This pair applies in " + ids.length + " classes. Remove it from all of them?")) return;
    checkpoint("remove a constraint");
    state.pairs.splice(i, 1);
    ids.forEach(function (id) { var o = state.classes[id]; if (o !== cls() && o.plan) o.stale = true; });
    save(); runPlan();
  }

  // ---------------------------------------------------------------- planning
  function runPlan(opts) {
    var c = cls();
    if (!c || ui.busy) return;
    opts = opts || {};
    if (!c.students.length) { toast("This class has no students yet."); return; }
    ui.busy = true;
    document.body.classList.add("is-planning");
    $("app").classList.add("busy");
    setStatus("Planning… trying thousands of arrangements");
    setTimeout(function () {
      try {
        if (opts.another) c.seed = (c.seed || 1) + 1;
        var ctx = ctxFor(c);
        var res = E.optimise(ctx, { seed: c.seed || 1, locks: c.locks, start: opts.another ? null : c.plan });
        c.plan = res.plan; c.unseated = res.unseated; delete c.stale;
        save();
      } catch (e) {
        console.error(e);
        toast("Sorry – something went wrong while planning.");
      }
      ui.busy = false;
      $("app").classList.remove("busy");
      renderAll();
    }, 30);
  }
  function setStatus(msg) { $("summary").innerHTML = '<p class="hint">' + esc(msg) + "</p>"; }

  // ---------------------------------------------------------------- render: header & tabs
  function renderClassPicker() {
    var sel = $("classSel");
    var ids = classIds();
    sel.disabled = !ids.length;
    sel.innerHTML = ids.length ? ids.map(function (id) { return '<option value="' + esc(id) + '"' + (id === state.current ? " selected" : "") + ">" + esc(state.classes[id].name) + "</option>"; }).join("") : "<option>No classes yet</option>";
    $("runBtn").disabled = !ids.length;
    document.body.classList.toggle("no-classes", !ids.length);
  }

  function renderTabs() {
    document.querySelectorAll(".tabs button").forEach(function (b) { b.classList.toggle("active", b.getAttribute("data-tab") === ui.tab); });
    ["class", "room", "cons", "rules"].forEach(function (t) { $("tab-" + t).hidden = t !== ui.tab; });
    var c = cls();
    $("consCount").textContent = c ? allCons(c).length : 0;
    if (ui.tab === "class") renderClassTab();
    if (ui.tab === "room") renderRoomTab();
    if (ui.tab === "cons") renderConsTab();
    if (ui.tab === "rules") renderRulesTab();
  }

  function fmt(v, d) { return v == null || v === "" ? "–" : d != null ? Number(v).toFixed(d) : v; }

  function renderClassTab() {
    var c = cls(), el = $("tab-class");
    var h = "";
    var open = !c || ui.importOpen;
    h += '<div class="field" id="data"><label>Import classes</label>' +
      '<p class="hint" style="margin-bottom:6px"><b>GO 4 Schools:</b> click the Seat Planner extension&rsquo;s <b>SP</b> button in GO 4 Schools and press <i>Send to Seat Planner</i>, or open the <b>seating-plans-….json</b> it downloads. Every class comes with its room and current seats.</p>' +
      '<div class="inline"><button class="btn small primary" data-open-extractor>How it works</button><label class="btn small filebtn">Open file(s)<input type="file" id="fileIn" multiple accept=".csv,.txt,.tsv,.json"></label></div>' +
      '<p class="hint" style="margin-top:4px">You can also drop files anywhere on this page.</p></div>';
    if (ui.g4s) h += g4sPanel();
    h += '<details class="field"' + (open && !ui.g4s ? " open" : "") + (ui.importRows ? " open" : "") + '><summary class="hint"><b>Another MIS or a spreadsheet</b></summary>' +
      '<p class="hint" style="margin:6px 0">Export or copy the class list with whatever data you have – e.g. behaviour points, attendance, KS2 / prior attainment, test scores, current and target grades, pupil premium, SEN, EAL, notes and current seat. Paste it below or open a CSV file above. Column names are recognised automatically.</p>' +
      '<input type="text" id="newClassName" placeholder="Class name, e.g. 10Y/Hi1" style="margin-bottom:6px" value="' + esc(ui.importName || "") + '">' +
      '<textarea id="pasteBox" placeholder="Paste rows here – first row must be the column headings"></textarea>' +
      '<div class="inline" style="margin-top:6px"><button class="btn small" id="readBtn">Read data</button><button class="btn link small" id="dlTemplate">Download template</button></div></details>';
    if (ui.importRows) {
      var headers = ui.importRows[0];
      h += '<div class="card" style="margin-bottom:10px"><div class="ch">Check the columns <span class="hint">' + (ui.importRows.length - 1) + " rows</span></div><div class=\"cb\">";
      h += '<div class="mapgrid">';
      headers.forEach(function (hd, i) {
        h += '<div class="colname" title="' + esc(hd) + '">' + esc(hd || "(blank)") + '</div><select data-map="' + i + '"><option value="">– ignore –</option>' +
          E.FIELDS.map(function (f) { return '<option value="' + f.key + '"' + (ui.importMap[i] === f.key ? " selected" : "") + ">" + esc(f.label) + "</option>"; }).join("") + "</select>";
      });
      h += "</div>";
      var hasName = ui.importMap.indexOf("name") >= 0 || ui.importMap.indexOf("first") >= 0;
      h += hasName ? '<p class="hint ok">Names found. Missing data is fine – the planner skips rules it can\'t use.</p>' : '<p class="hint bad">Choose which column holds the student names.</p>';
      h += '<div class="inline" style="margin-top:6px"><button class="btn primary small" id="createBtn"' + (hasName ? "" : " disabled") + '>Create class</button><button class="btn small" id="cancelImport">Cancel</button></div>';
      h += "</div></div>";
    }
    if (c) {
      var ctx = ctxFor(c), F = ctx.F;
      h += '<div class="field"><label>' + esc(c.name) + " – " + c.students.length + " students</label>";
      var found = [];
      var has = ctx.has;
      [["behaviour", "behaviour"], ["attendance", "attendance"], ["ability", "attainment/aptitude"], ["pp", "pupil premium"], ["sen", "SEND"], ["eal", "EAL"], ["gender", "gender"], ["notes", "notes"], ["current", "current seats"]].forEach(function (p) { found.push((has[p[0]] ? "✓ " : "✗ ") + p[1]); });
      h += '<p class="hint" style="margin-bottom:6px">' + found.join(" · ") + "</p>";
      if (c.source && c.source.kind === "g4s") h += '<p class="hint" style="margin-bottom:6px">From GO 4 Schools: ' + esc((c.source.planName || "plan " + c.source.planId) + " in " + c.source.layoutName) + (c.source.behaviourFrom ? "; behaviour uses " + esc(c.source.behaviourFrom) : "") + ". Choose the file again to update it.</p>";
      h += '<div class="inline stutools"><input type="search" id="stuFilter" placeholder="Filter, e.g. PP, EAL, Smith" value="' + esc(ui.filter) + '" aria-label="Filter students"><button class="btn small" id="copySheets" title="Copy the students shown, with their data and seats, to paste into Google Sheets or Excel">Copy for Sheets</button></div>';
      var COLS = [["name", "Name"], ["band", "Band", "Attainment band"], ["beh", "+ / −", "Positive / negative behaviour points"], ["att", "Att.", "Attendance"], ["flags", "Flags"], ["seat", "Seat", "Seat in the suggested plan" + (c.layout.nums ? " (GO 4 Schools seat number)" : " (row-seat, front row = 1)")]];
      h += '<div class="slist"><table class="sortable"><thead><tr>' + COLS.map(function (k) {
        var on = ui.sort === k[0];
        return '<th' + (k[2] ? ' title="' + esc(k[2]) + '"' : "") + ' aria-sort="' + (on ? (ui.sortDir > 0 ? "ascending" : "descending") : "none") + '"><button class="th" data-sort="' + k[0] + '">' + esc(k[1]) + (on ? (ui.sortDir > 0 ? " ▲" : " ▼") : "") + "</button></th>";
      }).join("") + '</tr></thead><tbody id="stuBody">' + studentRows(c, ctx) + "</tbody></table></div></div>";
      h += '<div class="inline"><button class="btn small" id="deleteClass">Delete this class</button>' + (classIds().length > 1 ? '<button class="btn link small" id="deleteAll">Delete all classes</button>' : "") + '<button class="btn link small" id="backupBtn2">Back up all data</button></div>';
    }
    el.innerHTML = h;
  }

  // ---------------------------------------------------------------- the student table
  function flagsOf(s) { return [s.pp ? "PP" : "", s.cla ? "CLA" : "", s.sen ? (s.sen === "E" ? "EHCP" : "SEN") : "", s.eal ? (s.ealStage === "early" ? "EAL*" : "EAL") : "", s.medical ? "Medical" : "", s.notes ? "Note" : ""].filter(Boolean).join(" "); }
  // where each student sits in the suggested plan: { label, order }
  function seatInfo(c, ctx) {
    var out = {}, byId = {};
    if (!c.plan) return out;
    ctx.D.seats.forEach(function (d) { byId[d.id] = d; });
    c.students.forEach(function (s) {
      var d = byId[c.plan[s.id]]; if (!d) return;
      var no = g4sSeatNo(c, d.r, d.c);
      out[s.id] = no != null ? { label: String(no), order: +no || 0 } : { label: (d.rank + 1) + "-" + (d.c + 1), order: d.rank * 100 + d.c };
    });
    return out;
  }
  function visibleStudents(c, ctx) {
    var F = ctx.F, seats = seatInfo(c, ctx), q = ui.filter.trim().toLowerCase();
    var list = c.students.map(function (s, i) { return { s: s, f: F[i], seat: seats[s.id] }; });
    if (q) list = list.filter(function (x) {
      var hay = (x.s.name + " " + flagsOf(x.s) + " " + (x.s.notes || "") + " " + (x.s.regGroup || "") + " " + (x.f.band ? { H: "high", M: "mid", L: "low" }[x.f.band] : "")).toLowerCase();
      return q.split(/\s+/).every(function (w) { return hay.indexOf(w) >= 0; });
    });
    var BAND = { H: 3, M: 2, L: 1 };
    function val(x) {
      switch (ui.sort) {
        case "band": return x.f.band ? BAND[x.f.band] : null;
        case "beh": return x.s.neg != null ? x.s.neg : x.s.behaviour != null ? -x.s.behaviour : null;
        case "att": return x.s.attendance;
        case "flags": return flagsOf(x.s) || null;
        case "seat": return x.seat ? x.seat.order : null;
        default: return null;
      }
    }
    function surname(n) { var p = n.split(" "); return p[p.length - 1]; }
    list.sort(function (a, b) {
      if (ui.sort !== "name") {
        var va = val(a), vb = val(b);
        if (va == null && vb != null) return 1; // blanks last either way
        if (vb == null && va != null) return -1;
        if (va != null && vb != null && va !== vb) return (va < vb ? -1 : 1) * ui.sortDir;
      }
      var d = surname(a.s.name).localeCompare(surname(b.s.name)) || a.s.name.localeCompare(b.s.name);
      return ui.sort === "name" ? d * ui.sortDir : d;
    });
    return list;
  }
  function studentRows(c, ctx) {
    var list = visibleStudents(c, ctx);
    if (!list.length) return '<tr><td colspan="6" class="hint">No students match “' + esc(ui.filter) + "”.</td></tr>";
    return list.map(function (x) {
      var s = x.s, f = x.f;
      return '<tr data-student="' + esc(s.id) + '"' + (ui.selected === s.id ? ' class="sel"' : "") + "><td>" + esc(s.name) + "</td><td>" + (f.band ? { H: "High", M: "Mid", L: "Low" }[f.band] : "–") + "</td><td>" + fmt(s.pos) + " / " + fmt(s.neg) + "</td><td>" + (s.attendance == null ? "–" : s.attendance + "%") + "</td><td>" + esc(flagsOf(s)) + "</td><td>" + (x.seat ? esc(x.seat.label) : "–") + "</td></tr>";
    }).join("");
  }
  function copyForSheets() {
    var c = cls(); if (!c) return;
    var ctx = ctxFor(c), list = visibleStudents(c, ctx);
    var cell = function (v) { return v == null ? "" : String(v).replace(/[\t\r\n]+/g, " "); };
    var head = ["Name", "UPN", "Reg group", "Gender", "Pupil premium", "Looked after", "SEND", "EAL", "Positive points", "Negative points", "Severity (per event)", "Attendance %", "Prior attainment", "Aptitude", "Current", "Target", "Attainment band", "Notes", "Suggested seat" + (c.layout.nums ? " (G4S seat)" : " (row-seat)"), "Current seat"];
    var rows = list.map(function (x) {
      var s = x.s;
      return [s.name, s.upn, s.regGroup, s.gender, s.pp ? "Yes" : "", s.cla ? "Yes" : "", s.sen === "E" ? "EHCP" : s.sen === "K" ? "SEN support" : "", s.eal ? (s.ealStage === "early" ? "Yes – early stage" : "Yes") : "",
        s.pos, s.neg, s.severity != null ? Math.round(s.severity * 100) / 100 : "", s.attendance, s.prior, s.aptitude, s.current, s.target, x.f.band ? { H: "Higher", M: "Middle", L: "Lower" }[x.f.band] : "", s.notes, x.seat ? x.seat.label : "", s.seat || (s.seatRow != null ? s.seatRow + "-" + s.seatCol : "")].map(cell).join("\t");
    });
    var text = [head.join("\t")].concat(rows).join("\n");
    copyText(text, "Copied " + list.length + " student" + (list.length === 1 ? "" : "s") + " – paste into Google Sheets or Excel. It contains personal data: keep it on school systems.");
  }

  // ---------------------------------------------------------------- backup and restore
  function backupAll() {
    if (!classIds().length && !Object.keys(state.rooms).length) { toast("There's nothing to back up yet."); return; }
    var d = new Date(), stamp = d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2);
    downloadText("seat-planner-backup-" + stamp + ".json", Store.backup(state), "application/json");
    toast("Backup downloaded. It contains student data – keep it on school storage.");
  }
  function restoreBackup(b) {
    var n = Object.keys(b.state.classes).length, have = classIds().length;
    var when = b.saved ? new Date(b.saved).toLocaleString() : "an unknown date";
    if (!window.confirm("Restore " + n + " class" + (n === 1 ? "" : "es") + " from the backup made " + when + "?" + (have ? "\n\nThis replaces the " + have + " class" + (have === 1 ? "" : "es") + " in this browser now. Back them up first if you need them." : ""))) return;
    setState(JSON.parse(JSON.stringify(b.state)));
    undoStack = [];
    ui.g4s = null; ui.importRows = null;
    save();
    showFirstClass();
    toast("Restored " + n + " class" + (n === 1 ? "" : "es") + ".");
  }

  // ---------------------------------------------------------------- GO 4 Schools seating-plan import
  function miniGrid(L) {
    var h = '<div class="minigrid" style="grid-template-columns:repeat(' + L.cols + ',7px)">';
    for (var k = 0; k < L.cells.length; k++) h += '<i class="' + (L.cells[k] === "empty" ? "" : "m-" + L.cells[k]) + '"></i>';
    return h + "</div>";
  }
  function g4sClassFor(planId) {
    return Object.keys(state.classes).map(function (id) { return state.classes[id]; }).filter(function (c) { return c.source && c.source.kind === "g4s" && c.source.planId === planId; })[0] || null;
  }
  function startG4S(bundle) {
    ui.g4s = bundle; ui.g4sSel = {}; ui.g4sFront = {};
    bundle.plans.forEach(function (p) { ui.g4sSel[p.planId] = true; });
    // reuse the orientation chosen last time for a room we've seen before
    Object.keys(bundle.layouts).forEach(function (k) { var r = state.rooms && state.rooms[k]; ui.g4sFront[k] = r && r.front ? r.front : "auto"; });
    ui.importRows = null; ui.importMap = null; ui.tab = "class";
    renderTabs();
    var p = document.querySelector(".g4s"); if (p) p.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
  function g4sPanel() {
    var B = ui.g4s, G = window.G4SImport;
    var nSel = B.plans.filter(function (p) { return ui.g4sSel[p.planId]; }).length;
    var h = '<div class="card g4s" style="margin-bottom:10px"><div class="ch">GO 4 Schools seating plans <span class="hint">' + B.plans.length + " plan" + (B.plans.length === 1 ? "" : "s") + (B.school ? " · " + esc(B.school) : "") + "</span></div><div class=\"cb\">";
    h += '<p class="hint" style="margin-bottom:6px">Each plan becomes a class with its room and today\'s seats (shown under “Current plan (from data)”). Plans imported before are updated; your constraints and answers are kept.</p>';
    h += '<div class="inline" style="margin-bottom:4px"><button class="btn link small" data-g4s-all="1">Select all</button><button class="btn link small" data-g4s-all="0">Select none</button></div>';
    h += '<div class="slist g4slist"><table><thead><tr><th></th><th>Class / plan</th><th>Room</th><th title="Students (seated)">Students</th></tr></thead><tbody>';
    B.plans.forEach(function (p) {
      var seated = p.placements.filter(function (q) { return q.seat != null; }).length, again = g4sClassFor(p.planId);
      h += '<tr><td><input type="checkbox" data-g4s-plan="' + esc(p.planId) + '"' + (ui.g4sSel[p.planId] ? " checked" : "") + ' aria-label="Import ' + esc(p.group) + '"></td><td>' + esc(p.group || "–") +
        '<br><span class="hint">' + esc(p.name || "") + (again ? " · <b>update</b>" : "") + "</span></td><td>" + esc(p.room) + "</td><td>" + p.placements.length + (seated !== p.placements.length ? " (" + seated + ")" : "") + "</td></tr>";
    });
    h += "</tbody></table></div>";
    var used = {};
    B.plans.forEach(function (p) { if (ui.g4sSel[p.planId] && p.layoutKey) used[p.layoutKey] = true; });
    var keys = Object.keys(used);
    if (keys.length) {
      h += '<div class="field" style="margin-top:10px"><label>Rooms – check the front of each room is at the top</label>';
      keys.forEach(function (k) {
        var L = B.layouts[k], det = G.detectFront(L), choice = ui.g4sFront[k] || "auto";
        var grid = G.toGrid(L, choice).layout;
        h += '<div class="g4sroom"><div><b>' + esc(L.name) + "</b> <span class=\"hint\">" + L.seats.length + ' seats</span><br><select data-g4s-front="' + esc(k) + '" aria-label="Front of ' + esc(L.name) + '">' +
          [["auto", "Front: automatic (" + det.front + ")"], ["top", "Front is at the top"], ["bottom", "Front is at the bottom"], ["left", "Front is on the left"], ["right", "Front is on the right"]].map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === choice ? " selected" : "") + ">" + o[1] + "</option>"; }).join("") +
          '</select><br><span class="hint">' + esc(choice === "auto" ? "Detected " + det.why : "as drawn in GO 4 Schools") + '</span></div><div class="miniwrap"><span class="hint">▲ front</span>' + miniGrid(grid) + "</div></div>";
      });
      h += '<p class="hint"><i class="sw m-seat"></i> desk <i class="sw m-teacher"></i> teacher\'s desk <i class="sw m-door"></i> door</p></div>';
    }
    B.warnings.forEach(function (w) { h += '<p class="hint warn">' + esc(w) + "</p>"; });
    h += '<div class="inline" style="margin-top:6px"><button class="btn primary small" id="g4sImport"' + (nSel ? "" : " disabled") + ">Import " + nSel + " class" + (nSel === 1 ? "" : "es") + '</button><button class="btn small" id="g4sCancel">Cancel</button></div>';
    return h + "</div></div>";
  }
  function importG4S() {
    var B = ui.g4s, G = window.G4SImport, made = 0, updated = 0, firstId = null;
    state.rooms = state.rooms || {};
    B.plans.forEach(function (p) {
      if (!ui.g4sSel[p.planId]) return;
      var front = ui.g4sFront[p.layoutKey] || "auto";
      var res = G.planToClass(B, p, front);
      var L = B.layouts[p.layoutKey], old = state.rooms[p.layoutKey];
      // keep desks already marked "not used" in this room (matched by G4S seat number)
      if (old && old.layout && old.layout.nums && res.layout.nums) {
        var off = {};
        Object.keys(old.layout.nums).forEach(function (k) { var rc = k.split(","); if (old.layout.cells[+rc[0] * old.layout.cols + +rc[1]] === "blocked") off[old.layout.nums[k]] = true; });
        Object.keys(res.layout.nums).forEach(function (k) { if (off[res.layout.nums[k]]) { var rc = k.split(","); res.layout.cells[+rc[0] * res.layout.cols + +rc[1]] = "blocked"; } });
      }
      state.rooms[p.layoutKey] = { name: L.name, room: L.room, front: front, layout: JSON.parse(JSON.stringify(res.layout)) };
      var c = g4sClassFor(p.planId);
      if (c) {
        var ids = {}; res.students.forEach(function (s) { ids[s.id] = true; });
        c.students = res.students; c.layout = res.layout; c.source = res.source;
        c.constraints = c.constraints.filter(function (k) { return ids[k.a] && (k.b == null || ids[k.b]); });
        c.plan = null; c.unseated = []; c.locks = {};
        forgetUndo(c.id); // older snapshots belong to the old data
        updated++;
      } else {
        c = { id: uid(), name: res.name, students: res.students, layout: res.layout, source: res.source, constraints: [], answers: {}, levels: E.defaultRuleLevels(), plan: null, unseated: [], locks: {}, seed: 1, saved: [] };
        state.classes[c.id] = c;
        made++;
      }
      if (!firstId) firstId = c.id;
    });
    ui.g4s = null; ui.g4sSel = null; ui.g4sFront = null;
    save();
    if (firstId) selectClass(firstId); else renderAll();
    toast((made ? made + " class" + (made === 1 ? "" : "es") + " imported" : "") + (made && updated ? ", " : "") + (updated ? updated + " updated" : "") + ". Pick one from the Class list.");
  }
  function readFiles(files) {
    var list = Array.prototype.slice.call(files || []), out = [], left = list.length;
    if (!left) return;
    list.forEach(function (f, i) {
      var fr = new FileReader();
      fr.onload = function () { out[i] = { name: f.name, text: String(fr.result || "") }; if (--left === 0) done(); };
      fr.onerror = function () { out[i] = { name: f.name, text: "" }; if (--left === 0) done(); };
      fr.readAsText(f);
    });
    function done() {
      for (var k = 0; k < out.length; k++) { var bk = Store.readBackup(out[k].text); if (bk) { restoreBackup(bk); return; } }
      var B = window.G4SImport.build(out);
      if (B) {
        var skipped = out.filter(function (f) { return !window.G4SImport.kindOf(f.text); }).map(function (f) { return f.name; });
        if (!B.plans.length) { // room layouts only: keep them as rooms you can use in the Room tab
          state.rooms = state.rooms || {};
          Object.keys(B.layouts).forEach(function (k) { var L = B.layouts[k]; state.rooms[k] = { name: L.name, room: L.room, front: "auto", layout: window.G4SImport.toGrid(L, "auto").layout }; });
          save(); ui.tab = "room"; renderTabs();
          toast(Object.keys(B.layouts).length + " room layouts added – choose one in the Room tab.");
          return;
        }
        startG4S(B);
        if (skipped.length) toast("Not a GO 4 Schools export, ignored: " + skipped.join(", "));
        return;
      }
      var f0 = out[0];
      if (!ui.importName) ui.importName = f0.name.replace(/\.\w+$/, "");
      readImport(f0.text);
    }
  }

  // ---------------------------------------------------------------- room editor: paint with a chosen item
  var BRUSHES = [["seat", "Desk"], ["blocked", "Not used"], ["teacher", "Teacher's desk"], ["door", "Door"], ["empty", "Floor"]];
  var CELL_LOOK = {
    empty: { cls: "", txt: "", name: "Empty floor" }, seat: { cls: "seat-c", txt: "", name: "Desk" },
    blocked: { cls: "blocked-c", txt: "×", name: "Desk not to be used" },
    teacher: { cls: "teacher-c", txt: "T", name: "Teacher's desk" }, door: { cls: "door-c", txt: "D", name: "Door" }
  };
  var stroke = { val: null, cells: null, justEnded: false };
  // what clicking a square does: place the chosen item, or clear it if it's already there
  function brushValue(cur) { var b = ui.brush || "seat"; return cur === b && b !== "empty" ? "empty" : b; }
  function showCell(btn, t) { btn.className = CELL_LOOK[t].cls; btn.textContent = CELL_LOOK[t].txt; btn.title = CELL_LOOK[t].name; }
  function paintCells(map) { // map: cell index -> new type
    var c = cls(), cells = c.layout.cells, ks = Object.keys(map).filter(function (k) { return cells[k] !== map[k]; });
    if (!ks.length) { renderRoomTab(); return; }
    checkpoint("edit the room");
    ks.forEach(function (k) {
      var to = map[k];
      // only one teacher's desk and one door: placing one moves it
      if (to === "teacher" || to === "door") for (var z = 0; z < cells.length; z++) if (cells[z] === to) cells[z] = "empty";
      if (cells[k] === "seat" && c.plan) c.stale = true; // someone may have been sitting there
      cells[k] = to;
    });
    save(); renderRoomTab(); renderPlan(); renderSummary();
  }
  function cellAt(x, y) { var el = document.elementFromPoint(x, y); return el && el.closest && el.closest(".roomgrid [data-cell]"); }
  document.addEventListener("pointerdown", function (e) {
    var el = e.button === 0 && e.target.closest && e.target.closest(".roomgrid [data-cell]");
    if (!el || !cls()) return;
    e.preventDefault();
    var k = +el.getAttribute("data-cell");
    stroke.val = brushValue(cls().layout.cells[k]); stroke.cells = {}; stroke.cells[k] = stroke.val;
    showCell(el, stroke.val);
  });
  document.addEventListener("pointermove", function (e) {
    if (!stroke.cells || stroke.val === "teacher" || stroke.val === "door") return; // those are single squares
    var el = cellAt(e.clientX, e.clientY);
    if (!el) return;
    var k = +el.getAttribute("data-cell");
    if (stroke.cells[k] == null) { stroke.cells[k] = stroke.val; showCell(el, stroke.val); }
  });
  function endStroke() {
    if (!stroke.cells) return;
    var map = stroke.cells; stroke.cells = null; stroke.justEnded = true;
    setTimeout(function () { stroke.justEnded = false; }, 0);
    paintCells(map);
  }
  document.addEventListener("pointerup", endStroke);
  document.addEventListener("pointercancel", endStroke);

  function renderRoomTab() {
    var c = cls(), el = $("tab-room");
    if (!c) { el.innerHTML = ""; return; }
    var L = c.layout, D = E.deriveLayout(L);
    var h = '<div class="field"><label>Start from a layout</label><div class="presets">';
    Object.keys(E.PRESETS).forEach(function (k) { h += '<button class="btn small" data-preset="' + k + '">' + esc(E.PRESETS[k].label) + "</button>"; });
    h += "</div></div>";
    var rooms = state.rooms ? Object.keys(state.rooms) : [];
    if (rooms.length) {
      h += '<div class="field"><label>Rooms from GO 4 Schools</label><div class="presets">';
      rooms.forEach(function (k) { h += '<button class="btn small" data-g4sroom="' + esc(k) + '">' + esc(state.rooms[k].name) + "</button>"; });
      h += "</div></div>";
    }
    h += '<div class="inline field"><span class="hint">' + esc(L.name || "Custom") + '</span><button class="btn small" id="turnRoom" title="Turn the room a quarter turn clockwise, keeping everyone in their seats">Turn room ↻</button></div>';
    h += '<div class="inline field"><label class="hint">Rows <input type="number" id="roomRows" min="2" max="14" value="' + L.rows + '" style="width:56px"></label><label class="hint">Columns <input type="number" id="roomCols" min="2" max="16" value="' + L.cols + '" style="width:56px"></label><button class="btn small" id="resizeRoom">Resize</button></div>';
    h += '<div class="field"><label for="groupSel">Which seats count as sharing a desk?</label><select id="groupSel"><option value="rows"' + (L.grouping === "rows" ? " selected" : "") + '>Side-by-side seats in a row (rows / pairs)</option><option value="blocks"' + (L.grouping === "blocks" ? " selected" : "") + ">Touching seats form a table (groups)</option></select></div>";
    h += '<div class="brushes" role="radiogroup" aria-label="What to place">' + BRUSHES.map(function (b) {
      var on = ui.brush === b[0];
      return '<button class="brush' + (on ? " active" : "") + '" role="radio" aria-checked="' + on + '" data-brush="' + b[0] + '"><span class="sw ' + CELL_LOOK[b[0]].cls + '">' + CELL_LOOK[b[0]].txt + "</span>" + b[1] + "</button>";
    }).join("") + "</div>";
    h += '<p class="hint">Pick an item, then click or drag across squares. Click a square again to clear it. The board is at the top.</p>';
    h += '<div class="roomgrid" style="grid-template-columns:repeat(' + L.cols + ',22px)">';
    for (var r = 0; r < L.rows; r++) for (var col = 0; col < L.cols; col++) {
      var t = L.cells[r * L.cols + col], sno = g4sSeatNo(c, r, col);
      h += '<button data-cell="' + (r * L.cols + col) + '" class="' + CELL_LOOK[t].cls + '" title="' + CELL_LOOK[t].name + (sno != null && (t === "seat" || t === "blocked") ? " – G4S seat " + esc(sno) : "") + '">' + CELL_LOOK[t].txt + "</button>";
    }
    h += "</div>";
    var diff = D.seats.length - c.students.length, nBlocked = L.cells.filter(function (x) { return x === "blocked"; }).length;
    h += '<p class="' + (diff < 0 ? "bad" : "ok") + '">' + D.seats.length + " usable seats for " + c.students.length + " students" + (diff < 0 ? " – " + (-diff) + " short" : diff > 0 ? " – " + diff + " spare" : "") + "." + (nBlocked ? ' <span class="hint">' + nBlocked + " desk" + (nBlocked === 1 ? "" : "s") + " not used.</span>" : "") + "</p>";
    if (c.source && c.source.layoutKey && nBlocked) h += '<p class="hint">Desks you mark as not used on the plan are changed for every class in this room.</p>';
    if (!D.teacher) h += '<p class="hint warn">No teacher\'s desk marked – “near my desk” uses the front middle instead.</p>';
    if (!D.door) h += '<p class="hint warn">No door marked – door-related needs can\'t be used.</p>';
    el.innerHTML = h;
  }

  var CTYPES = [["apart", "Keep apart from…", true], ["together", "Sit with…", true], ["front", "At the front", false], ["back", "At the back", false], ["teacher", "Near my desk", false], ["door", "Near the door", false], ["edge", "End of a row / aisle", false], ["alone", "On their own (no partner)", false]];
  function renderConsTab() {
    var c = cls(), el = $("tab-cons");
    if (!c) { el.innerHTML = ""; return; }
    var opts = c.students.slice().sort(function (a, b) { return a.name.localeCompare(b.name); }).map(function (s) { return '<option value="' + esc(s.id) + '">' + esc(s.name) + "</option>"; }).join("");
    var h = '<div class="field"><label for="consText">Type a constraint in plain English</label><input type="text" id="consText" placeholder="e.g. Do not sit ' + esc(c.students[0] ? c.students[0].name.split(" ")[0] : "Ava") + " and " + esc(c.students[1] ? c.students[1].name.split(" ")[0] : "Leo") + ' together"><div class="inline" style="margin-top:6px"><button class="btn small primary" id="consAdd">Add</button><span class="hint" id="consMsg"></span></div>' +
      '<p class="hint" style="margin-top:6px">Examples: “keep Mia away from Leo”, “Zara has difficulty seeing so should be at the front”, “Theo near my desk”, “Kai on his own”, “Ruby and Isla together”, “Owen needs an aisle seat”.</p></div>';
    h += '<div class="field"><label>…or build one</label><select id="cA">' + opts + '</select><select id="cT" style="margin-top:4px">' + CTYPES.map(function (t) { return '<option value="' + t[0] + '">' + t[1] + "</option>"; }).join("") + '</select><select id="cB" style="margin-top:4px">' + opts + '</select><button class="btn small" id="consBuild" style="margin-top:6px">Add constraint</button></div>';
    var checks = [], shared = sharedFor(c);
    if (c.plan) { var ctx = E.makeContext(c.students, c.layout, c.constraints.concat(shared).concat(activeNoteCons(c)), c.answers, c.levels); checks = E.checkConstraints(ctx, E.planArrays(ctx, c.plan)); }
    var byId = {}; c.students.forEach(function (s) { byId[s.id] = s; });
    function chip(k, chk, buttons) {
      return '<div class="chip ' + (chk ? (chk.ok ? "met" : "unmet") : "") + '"><span>' + esc(E.describeConstraint(k, byId)) + (k.shared != null ? ' <span class="tag" title="Applies in every class these two share">all classes</span>' : "") +
        (chk ? (chk.ok ? ' <span class="ok">✓ met</span>' : ' <span class="bad">✗ ' + esc(chk.why) + "</span>") : "") + "</span>" + buttons + "</div>";
    }
    h += '<div class="chips">';
    if (!c.constraints.length && !shared.length) h += '<p class="hint">No constraints yet. They always outrank the rules.</p>';
    c.constraints.forEach(function (k, i) {
      var chk = checks.filter(function (x) { return x.c === k; })[0];
      var canShare = (k.type === "apart" || k.type === "together") && byId[k.a] && byId[k.b] && studentKeys(byId[k.a], c).length && studentKeys(byId[k.b], c).length;
      h += chip(k, chk, (canShare ? '<button data-sharecons="' + i + '" title="Apply in every class these two share" aria-label="Apply in all classes">⇄</button>' : "") + '<button data-delcons="' + i + '" aria-label="Remove constraint">×</button>');
    });
    shared.forEach(function (k) {
      var chk = checks.filter(function (x) { return x.c === k; })[0];
      h += chip(k, chk, '<button data-unshare="' + k.shared + '" aria-label="Remove from all classes">×</button>');
    });
    h += "</div>";
    // from the students' notes (e.g. written by SLT in GO 4 Schools)
    var NI = notesFor(c), off = c.noteOff || {};
    var nameOf = function (id) { return byId[id] ? byId[id].name : id; };
    h += '<div class="field notecodes"><label>From the students&rsquo; notes</label>';
    if (!NI.cons.length) h += '<p class="hint">No seating codes found in this class&rsquo;s notes. <a href="#" data-open-codes>What can be written in GO 4 Schools notes?</a></p>';
    else {
      h += '<div class="chips">';
      NI.cons.forEach(function (k) {
        var on = !off[k.key], chk = on ? checks.filter(function (x) { return x.c === k; })[0] : null;
        h += '<div class="chip note' + (on ? (chk ? (chk.ok ? " met" : " unmet") : "") : " off") + '"><span>' + esc(E.describeConstraint(k, byId)) +
          ' <span class="tag" title="Written in ' + esc(nameOf(k.a)) + '&rsquo;s notes: “' + esc(k.source) + '”">note</span>' +
          (on ? (chk ? (chk.ok ? ' <span class="ok">✓ met</span>' : ' <span class="bad">✗ ' + esc(chk.why) + "</span>") : "") : ' <span class="hint">ignored in this class</span>') + "</span>" +
          '<button class="btn link small" data-note' + (on ? "off" : "on") + '="' + esc(k.key) + '">' + (on ? "Ignore" : "Use") + "</button></div>";
      });
      h += "</div>";
      h += '<p class="hint">These come from the notes each time the class is imported. Change them in GO 4 Schools; “Ignore” only affects this class. <a href="#" data-open-codes>How to write them</a></p>';
    }
    var warn = NI.warnings.map(function (w) { return esc(nameOf(w.student)) + ": " + esc(w.text); });
    unknownNoteNames(c).forEach(function (m) { warn.push(esc(nameOf(m.student)) + "&rsquo;s note mentions “" + esc(m.name) + "”, who isn&rsquo;t in any of your classes – check the spelling."); });
    if (warn.length) h += '<ul class="hint warn notewarn">' + warn.map(function (w) { return "<li>" + w + "</li>"; }).join("") + "</ul>";
    h += "</div>";
    if (c.constraints.some(function (k) { return k.type === "apart" || k.type === "together"; })) h += '<p class="hint">⇄ applies a pair in every class the two students share (matched by UPN).</p>';
    el.innerHTML = h;
    syncBuilder();
  }
  function syncBuilder() {
    var t = $("cT"), b = $("cB");
    if (!t || !b) return;
    var two = CTYPES.filter(function (x) { return x[0] === t.value; })[0][2];
    b.style.display = two ? "" : "none";
  }

  function renderRulesTab() {
    var c = cls(), el = $("tab-rules");
    if (!c) { el.innerHTML = ""; return; }
    var has = ctxFor(c).has;
    var h = '<p class="hint" style="margin-bottom:6px">Each rule adds to a score for every possible plan; the planner keeps the best-scoring plan it finds. Your constraints and access needs always outweigh these.</p><div class="rules">';
    E.RULES.forEach(function (r) {
      var ok = !r.needs || has[r.needs];
      var lvl = c.levels[r.key] != null ? c.levels[r.key] : 2;
      h += '<div class="rule' + (ok ? "" : " na") + '"><span>' + esc(r.label) + (ok ? "" : " <i>(no data)</i>") + '</span><select data-rule="' + r.key + '"' + (ok ? "" : " disabled") + ">" + E.WEIGHT_LABELS.map(function (l, i) { return '<option value="' + i + '"' + (i === lvl ? " selected" : "") + ">" + l + "</option>"; }).join("") + "</select></div>";
    });
    h += '</div><div class="inline" style="margin-top:10px"><button class="btn small" id="rulesReset">Reset to normal</button><button class="btn small" id="answersReset">Clear my answers</button></div>';
    el.innerHTML = h;
  }

  // ---------------------------------------------------------------- render: questions & summary
  function renderQuestions() {
    var c = cls(), box = $("questions");
    if (!c || !c.plan) { box.innerHTML = '<p class="hint">Questions appear here once a plan has been suggested.</p>'; $("qBadge").textContent = ""; return; }
    var ctx = ctxFor(c);
    var Q = E.questions(ctx, c.plan, c.unseated || []);
    var open = Q.filter(function (q) { return c.answers[q.id] == null; });
    $("qBadge").textContent = open.length ? open.length + " to answer" : "all answered";
    $("qToggle").textContent = ui.showAnswered ? "Show fewer" : "Show all " + Q.length + " (incl. answered)";
    var h = "";
    if (!open.length) h += '<p class="hint">No open questions. You can still change any answer with “Show all”.</p>';
    var shownOpen = 0;
    Q.forEach(function (q) {
      var ans = c.answers[q.id];
      if (ans != null && !ui.showAnswered) return;
      if (ans == null && !ui.showAnswered && ++shownOpen > 2) return;
      var cur = ans != null ? ans : q.def;
      h += '<div class="q' + (ans != null ? " answered" : "") + '"><p>' + esc(q.text) + (ans == null && q.def ? ' <span class="hint">(for now I\'ve assumed “' + esc((q.choices.filter(function (x) { return x[0] === q.def; })[0] || ["", ""])[1]) + '”)</span>' : "") + '</p><div class="choices">' +
        q.choices.map(function (ch) { return '<button data-q="' + esc(q.id) + '" data-v="' + esc(ch[0]) + '" class="' + (cur === ch[0] && ans != null ? "chosen" : "") + '">' + esc(ch[1]) + "</button>"; }).join("") + "</div></div>";
    });
    if (!ui.showAnswered && open.length > 2) h += '<p class="hint">' + (open.length - 2) + ' more question' + (open.length - 2 > 1 ? "s" : "") + ' after these – each answer re-plans straight away. <button class="btn link small" id="qMore">Show all</button></p>';
    box.innerHTML = h;
  }

  function renderSummary() {
    var c = cls();
    if (!c || !c.plan) { $("summary").innerHTML = '<p class="hint">Press <b>Suggest seating</b> to create a plan.</p>'; return; }
    var ctx = ctxFor(c);
    var paras = E.summary(ctx, c.plan, c.unseated || []);
    $("summary").innerHTML = paras.map(function (p) { return "<p>" + esc(p) + "</p>"; }).join("");
  }

  // ---------------------------------------------------------------- render: the plan
  function badgeHtml(s, f) {
    var b = [];
    if (s.cla) b.push('<span class="b cla" title="Looked-after child">CLA</span>');
    else if (s.pp) b.push('<span class="b pp" title="Pupil premium">PP</span>');
    if (s.sen) b.push('<span class="b sen" title="' + (s.sen === "E" ? "EHCP" : "SEN support") + '">' + (s.sen === "E" ? "E" : "K") + "</span>");
    if (s.eal) b.push('<span class="b eal" title="EAL' + (s.ealStage === "early" ? " – early stage" : "") + '">EAL' + (s.ealStage === "early" ? "*" : "") + "</span>");
    if (f.hi > 0.3) b.push('<span class="b hi" title="High negative behaviour points">−' + (s.neg != null ? s.neg : "") + "</span>");
    else if (f.role > 0.5) b.push('<span class="b rm" title="Positive role model">+' + (s.pos != null ? s.pos : "") + "</span>");
    if (f.lowAtt) b.push('<span class="b att" title="Attendance">' + Math.round(s.attendance) + "%</span>");
    if (s.medical) b.push('<span class="b med" title="Has a medical quick note in GO 4 Schools – check it">M</span>');
    if (f.needs.length) b.push('<span class="b need" title="' + esc(s.notes) + '">!</span>');
    if (f.lefty) b.push('<span class="b lh" title="Left-handed">L</span>');
    return b.join("");
  }
  function colourClass(f, s) {
    if (ui.colour === "band") return f.band ? "band-" + f.band : "";
    if (ui.colour === "beh") return f.hi > 0.3 ? "band-L" : f.role > 0.5 ? "band-H" : f.risk != null ? "band-M" : "";
    if (ui.colour === "att") return s.attendance == null ? "" : s.attendance < 90 ? "band-L" : s.attendance < 95 ? "band-M" : "band-H";
    if (ui.colour === "sen") return s.sen === "E" ? "hl-2" : s.sen === "K" ? "hl-1" : "";
    if (ui.colour === "pp") return s.cla ? "hl-2" : s.pp ? "hl-1" : "";
    if (ui.colour === "eal") return s.eal ? (s.ealStage === "early" ? "hl-2" : "hl-1") : "";
    return "";
  }
  function shortName(n) { var p = n.split(" "); return p.length > 1 ? p[0] + " " + p[p.length - 1].charAt(0) + "." : n; }

  function renderPlan() {
    var c = cls(), room = $("room");
    if (!c) { room.innerHTML = ""; return; }
    var ro = ui.view === "current", plan = c.plan;
    if (ro) { plan = currentPlanFor(c); if (!plan) return renderCurrent(); }
    var L = c.layout, ctx = ctxFor(c), D = ctx.D, F = ctx.F;
    var A = plan ? E.planArrays(ctx, plan) : { occ: D.seats.map(function () { return -1; }), seatOf: [] };
    var violIdx = {};
    if (plan && !ro) E.checkConstraints(ctx, A).forEach(function (r, k) { if (!r.ok) { violIdx[ctx.cons[k].a] = 1; if (ctx.cons[k].b != null) violIdx[ctx.cons[k].b] = 1; } });
    var seatAt = {}; D.seats.forEach(function (s, k) { seatAt[s.r + "," + s.c] = k; });
    var colW = [], rowH = [];
    for (var cc = 0; cc < L.cols; cc++) { var used = false; for (var rr = 0; rr < L.rows; rr++) if (L.cells[rr * L.cols + cc] !== "empty") used = true; colW.push(used ? "var(--cw)" : "26px"); }
    for (var r2 = 0; r2 < L.rows; r2++) { var usedR = false; for (var c2 = 0; c2 < L.cols; c2++) if (L.cells[r2 * L.cols + c2] !== "empty") usedR = true; rowH.push(usedR ? "var(--ch)" : "14px"); }
    room.style.gridTemplateColumns = colW.join(" ");
    room.style.gridTemplateRows = rowH.join(" ");
    var h = "";
    for (var r = 0; r < L.rows; r++) for (var col = 0; col < L.cols; col++) {
      var t = L.cells[r * L.cols + col];
      if (t === "teacher") { h += '<div class="cell teacher"><div class="tdesk">Teacher\'s desk</div></div>'; continue; }
      if (t === "door") { h += '<div class="cell door"><div class="tdoor">Door</div></div>'; continue; }
      var idx = r * L.cols + col, no = g4sSeatNo(c, r, col), noHtml = no != null ? '<span class="sn" title="GO 4 Schools seat number">' + esc(no) + "</span>" : "";
      if (t === "blocked") { h += '<div class="cell"><div class="seat blocked' + (ui.seatSel === idx ? " sel" : "") + '" data-cellidx="' + idx + '" title="Desk not to be used – click to change">' + noHtml + '<span class="nm">Not used</span></div></div>'; continue; }
      if (t !== "seat") { h += '<div class="cell"></div>'; continue; }
      var k = seatAt[r + "," + col], seat = D.seats[k], i = A.occ[k];
      var join = (seat.rightSame >= 0 ? " joinR" : "") + (seat.leftSame >= 0 ? " joinL" : "");
      if (i < 0) { h += '<div class="cell"><div class="seat empty' + join + (ui.seatSel === idx ? " sel" : "") + (!ro && ui.moveFrom ? " target" : "") + '" data-seat="' + seat.id + '" data-cellidx="' + idx + '" title="Empty seat – click for options">' + noHtml + "</div></div>"; continue; }
      var s = c.students[i], f = F[i];
      var cls_ = "seat" + join + " " + colourClass(f, s) + (ui.selected === s.id ? " sel" : "") + (violIdx[i] ? " viol" : "") + (!ro && ui.moveFrom && ui.moveFrom !== s.id ? " target" : "");
      h += '<div class="cell"><div class="' + cls_ + '"' + (ro ? "" : ' draggable="true"') + ' data-seat="' + seat.id + '" data-cellidx="' + idx + '" data-student="' + esc(s.id) + '" title="' + esc(s.name) + (no != null ? " · G4S seat " + esc(no) : "") + '">' +
        (!ro && c.locks[s.id] ? '<span class="lock" title="Locked in this seat">🔒</span>' : "") + noHtml +
        '<span class="nm">' + esc(shortName(s.name)) + '</span><span class="bd">' + badgeHtml(s, f) + "</span></div></div>";
    }
    room.innerHTML = h;
    renderLegend();
    if (ro) {
      var notSeated = c.students.filter(function (s) { return s.seatRow == null; }).map(function (s) { return s.name; });
      var onBlocked = c.students.filter(function (s, i) { return s.seatRow != null && A.seatOf[i] < 0; }).map(function (s) { return s.name; });
      $("issues").innerHTML = '<p class="hint">Showing today\'s seating from GO 4 Schools, for comparison. Switch back to “Suggested plan” to edit.' + (notSeated.length ? " Not seated in GO 4 Schools: " + esc(notSeated.join(", ")) + "." : "") +
        (onBlocked.length ? " Currently at a desk you've marked not used: " + esc(onBlocked.join(", ")) + "." : "") + "</p>";
    } else renderIssues(ctx, A);
  }
  // Today's seats as a plan on this class's own room, when the class came with its room (GO 4 Schools).
  function currentPlanFor(c) {
    if (!c.source || c.source.kind !== "g4s") return null;
    var plan = {};
    c.students.forEach(function (s) { if (s.seatRow != null && s.seatCol != null) plan[s.id] = "r" + (s.seatRow - 1) + "c" + (s.seatCol - 1); });
    return plan;
  }
  function renderCurrent() {
    var c = cls(), room = $("room");
    var withSeat = c.students.filter(function (s) { return s.seatRow != null && s.seatCol != null; });
    if (!withSeat.length) { room.style.gridTemplateColumns = "1fr"; room.style.gridTemplateRows = ""; room.innerHTML = '<p class="hint">This class has no current seating in its data. Add “Current seat row” and “Current seat column” columns to compare.</p>'; $("issues").innerHTML = ""; return; }
    var maxR = Math.max.apply(null, withSeat.map(function (s) { return s.seatRow; })), maxC = Math.max.apply(null, withSeat.map(function (s) { return s.seatCol; }));
    var F = ctxFor(c).F, at = {};
    c.students.forEach(function (s, i) { if (s.seatRow != null) at[s.seatRow + "," + s.seatCol] = i; });
    room.style.gridTemplateColumns = "repeat(" + maxC + ", var(--cw))";
    room.style.gridTemplateRows = "";
    var h = "";
    for (var r = 1; r <= maxR; r++) for (var col = 1; col <= maxC; col++) {
      var i = at[r + "," + col];
      if (i == null) { h += '<div class="cell"></div>'; continue; }
      var s = c.students[i];
      h += '<div class="cell"><div class="seat ' + colourClass(F[i], s) + '" data-student="' + esc(s.id) + '"><span class="nm">' + esc(shortName(s.name)) + '</span><span class="bd">' + badgeHtml(s, F[i]) + "</span></div></div>";
    }
    room.innerHTML = h;
    $("issues").innerHTML = '<p class="hint">Showing the seating from the class data, for comparison. Switch back to “Suggested plan” to edit.</p>';
  }
  function renderLegend() {
    var lg = [];
    if (ui.colour === "band") lg.push('<span><i class="sw band-H"></i>Higher attainment</span><span><i class="sw band-M"></i>Middle</span><span><i class="sw band-L"></i>Lower</span>');
    if (ui.colour === "beh") lg.push('<span><i class="sw band-H"></i>Role model</span><span><i class="sw band-M"></i>Typical</span><span><i class="sw band-L"></i>High negative points</span>');
    if (ui.colour === "att") lg.push('<span><i class="sw band-H"></i>95%+</span><span><i class="sw band-M"></i>90–95%</span><span><i class="sw band-L"></i>Under 90%</span>');
    if (ui.colour === "sen") lg.push('<span><i class="sw hl-1"></i>SEN support</span><span><i class="sw hl-2"></i>EHCP</span>');
    if (ui.colour === "pp") lg.push('<span><i class="sw hl-1"></i>Pupil premium</span><span><i class="sw hl-2"></i>Looked after</span>');
    if (ui.colour === "eal") lg.push('<span><i class="sw hl-1"></i>EAL</span><span><i class="sw hl-2"></i>EAL – early stage</span>');
    var c = cls(), nums = c && c.layout.nums;
    lg.push('<span><b class="b pp">PP</b>Pupil premium</span><span><b class="b cla">CLA</b>Looked after</span><span><b class="b sen">K/E</b>SEN support / EHCP</span><span><b class="b eal">EAL*</b>EAL (* early stage)</span><span><b class="b hi">−n</b>High negative points</span><span><b class="b rm">+n</b>Role model</span><span><b class="b att">%</b>Low attendance</span><span><b class="b med">M</b>Medical note</span><span><b class="b need">!</b>Note / need</span><span><b class="b lh">L</b>Left-handed</span><span>🔒 Locked</span><span><i class="sw blockedsw"></i>Desk not used</span>' + (nums ? '<span><b class="snk">12</b>GO 4 Schools seat number</span>' : ""));
    $("legend").innerHTML = lg.join("");
  }
  function renderIssues(ctx, A) {
    var c = cls(), h = "", sp = ui.openedSaved != null ? c.saved[ui.openedSaved] : null;
    if (sp) h += '<p class="savedline">Saved plan <b>' + esc(sp.name) + '</b> <span class="hint">(' + esc(new Date(sp.at).toLocaleString()) + ')</span> <button class="btn link small" data-saved-update="' + ui.openedSaved + '">Save changes to it</button><button class="btn link small" data-saved-del="' + ui.openedSaved + '">Delete it</button></p>';
    if (c.unseated && c.unseated.length) {
      var byId = {}; c.students.forEach(function (s) { byId[s.id] = s; });
      h += '<p class="bad">Not seated (no room): ' + esc(c.unseated.map(function (id) { return byId[id] ? byId[id].name : id; }).join(", ")) + ". Add seats in the Room tab.</p>";
    }
    if (c.plan) {
      var bad = E.checkConstraints(ctx, A).filter(function (r) { return !r.ok; });
      var byId2 = {}; c.students.forEach(function (s) { byId2[s.id] = s; });
      if (bad.length) h += '<ul class="bad">' + bad.map(function (r) { return "<li>Constraint not met: " + esc(E.describeConstraint(r.c, byId2)) + " – " + esc(r.why) + "</li>"; }).join("") + "</ul>";
    }
    if (ui.moveFrom) h += '<p class="warn">Click the seat to move ' + esc((c.students.filter(function (s) { return s.id === ui.moveFrom; })[0] || {}).name) + ' to (or press Esc to cancel).</p>';
    $("issues").innerHTML = h;
  }

  // ---------------------------------------------------------------- render: student detail
  function renderDetail() {
    var c = cls(), body = $("detailBody");
    var s = c && ui.selected ? c.students.filter(function (x) { return x.id === ui.selected; })[0] : null;
    if (!s && c && ui.seatSel != null && ui.view === "new") {
      var L = c.layout, t = L.cells[ui.seatSel], r = Math.floor(ui.seatSel / L.cols), col = ui.seatSel % L.cols, no = g4sSeatNo(c, r, col);
      var shared = c.source && c.source.layoutKey ? Object.keys(state.classes).filter(function (id) { var o = state.classes[id]; return o !== c && o.source && o.source.layoutKey === c.source.layoutKey; }).length : 0;
      $("detailTitle").textContent = (t === "blocked" ? "Desk not used" : "Empty desk") + (no != null ? " · G4S seat " + no : "");
      body.innerHTML = t === "blocked"
        ? '<p>Nobody will be seated here.</p><button class="btn small primary" data-deskuse="' + ui.seatSel + '">Use this desk again</button>'
        : '<p class="hint">If this desk can\'t be used – for example there\'s no computer on it – keep it in the room but leave it empty.</p><button class="btn small" data-deskblock="' + ui.seatSel + '">Don\'t use this desk</button>';
      if (shared) body.innerHTML += '<p class="hint" style="margin-top:8px">This also applies to the ' + shared + " other class" + (shared === 1 ? "" : "es") + " taught in " + esc(c.source.room || "this room") + ".</p>";
      return;
    }
    if (!s) { $("detailTitle").textContent = "Student details"; body.innerHTML = '<p class="hint">Click a student on the plan (or in the class list) to see their data and why they sit where they do. Drag one student onto another seat to swap them.</p>'; return; }
    var ctx = ctxFor(c), i = c.students.indexOf(s), f = ctx.F[i];
    $("detailTitle").textContent = s.name;
    var rows = [
      ["Gender", s.gender || "–"], ["Pupil premium", s.pp ? "Yes" : "No"], ["Looked after", s.cla ? "Yes" : "No"],
      ["SEND", s.sen === "E" ? "EHCP" : s.sen === "K" ? "SEN support" : "None"], ["EAL", s.eal ? "Yes" + (s.ealStage === "early" ? " – early stage" : "") + (s.language ? " (" + s.language + ")" : "") : "No"],
      ["Behaviour", (s.pos != null ? "+" + s.pos : "–") + " / " + (s.neg != null ? "−" + s.neg : "–") + (s.behaviour != null ? " (net " + s.behaviour + ")" : "") + (s.severity != null && s.neg ? "; " + (Math.round(s.severity * 10) / 10) + " points per negative event" : "")],
      ["Attendance", s.attendance == null ? "–" : s.attendance + "%"], ["Homework completion", s.homework == null ? "–" : s.homework + "%"],["Prior attainment", fmt(s.prior)], ["Aptitude", fmt(s.aptitude)],
      ["Current / target", fmt(s.current) + " / " + fmt(s.target)], ["Attainment band", f.band ? { H: "Higher", M: "Middle", L: "Lower" }[f.band] : "–"], ["Notes", s.notes || "–"]
    ];
    var h = "<dl>" + rows.map(function (r) { return "<dt>" + esc(r[0]) + "</dt><dd>" + esc(r[1]) + "</dd>"; }).join("") + "</dl>";
    if (c.plan) {
      h += "<b>Why here?</b><ul>" + E.explainStudent(ctx, c.plan, i).map(function (r) { return '<li class="' + (r.good ? "good" : "badr") + '">' + esc(r.t) + "</li>"; }).join("") + "</ul>";
      var myDesk = /^r(\d+)c(\d+)$/.exec(c.plan[s.id] || ""), myIdx = myDesk ? +myDesk[1] * c.layout.cols + +myDesk[2] : null;
      h += '<div class="inline"><button class="btn small" id="lockBtn">' + (c.locks[s.id] ? "Unlock seat" : "Lock in this seat") + '</button><button class="btn small" id="moveBtn">' + (ui.moveFrom === s.id ? "Cancel move" : "Move…") + "</button>" +
        (myIdx != null ? '<button class="btn link small" data-deskblock="' + myIdx + '" title="Mark this desk as not to be used and re-plan">Leave this desk empty</button>' : "") + "</div>";
    }
    var opts = c.students.filter(function (x) { return x !== s; }).map(function (x) { return '<option value="' + esc(x.id) + '">' + esc(x.name) + "</option>"; }).join("");
    h += '<div class="field" style="margin-top:10px"><label>Quick constraint</label><div class="inline"><select id="qcType"><option value="apart">Keep apart from</option><option value="together">Sit with</option></select><select id="qcOther">' + opts + '</select><button class="btn small" id="qcAdd">Add</button></div>' +
      '<div class="inline" style="margin-top:6px"><button class="btn small" data-quick="front">At the front</button><button class="btn small" data-quick="teacher">Near my desk</button><button class="btn small" data-quick="door">Near the door</button><button class="btn small" data-quick="alone">On their own</button></div></div>';
    body.innerHTML = h;
  }

  function renderAll() {
    renderClassPicker();
    renderTabs();
    renderQuestions();
    renderSummary();
    renderPlan();
    renderDetail();
    renderSaved();
    renderUndo();
    $("colourSel").value = ui.colour;
    $("viewSel").value = ui.view;
  }

  // ---------------------------------------------------------------- actions
  function selectClass(id) {
    if (!state.classes[id]) return;
    state.current = id; ui.selected = null; ui.seatSel = null; ui.moveFrom = null; ui.openedSaved = null; ui.filter = "";
    save();
    var c = cls();
    if (!c.plan || c.stale) { renderAll(); runPlan(); } else renderAll();
  }
  // ---------------------------------------------------------------- undo
  // A snapshot of the current class (and the shared pairs) is taken before each change.
  var undoStack = [];
  function snapOf(c, withStudents) {
    var s = { plan: c.plan, unseated: c.unseated, locks: c.locks, layout: c.layout, constraints: c.constraints, answers: c.answers, levels: c.levels, seed: c.seed, noteOff: c.noteOff || {} };
    if (withStudents) s.students = c.students; // turning the room moves today's seats too
    return JSON.stringify(s);
  }
  function forgetUndo(cid) { undoStack = undoStack.filter(function (u) { return u.cid !== cid; }); }
  function checkpoint(label, desk, withStudents) {
    var c = cls(); if (!c) return;
    undoStack.push({ cid: c.id, label: label, snap: snapOf(c, withStudents), pairs: JSON.stringify(state.pairs), desk: desk || null });
    if (undoStack.length > 40) undoStack.shift();
    renderUndo();
  }
  function renderUndo() {
    var b = $("undoBtn"), top = undoStack[undoStack.length - 1];
    b.disabled = !top || !state.classes[top.cid];
    b.title = top ? "Undo " + top.label + (state.classes[top.cid] && top.cid !== state.current ? " (in " + state.classes[top.cid].name + ")" : "") + " – Ctrl+Z" : "Nothing to undo";
  }
  function undo() {
    var u = undoStack.pop();
    while (u && !state.classes[u.cid]) u = undoStack.pop();
    if (!u || ui.busy) { renderUndo(); return; }
    if (state.current !== u.cid) { state.current = u.cid; ui.selected = null; }
    var c = cls();
    if (u.desk) setDeskUse(u.desk.idx, !u.desk.use, { quiet: true }); // put the room back for every class in it
    var s = JSON.parse(u.snap);
    Object.keys(s).forEach(function (k) { c[k] = s[k]; });
    delete c.stale;
    if (u.pairs !== JSON.stringify(state.pairs)) {
      state.pairs = JSON.parse(u.pairs);
      Object.keys(state.classes).forEach(function (id) { var o = state.classes[id]; if (o !== c && o.plan) o.stale = true; });
    }
    ui.seatSel = null; ui.moveFrom = null; ui.view = "new";
    save(); renderAll();
    toast("Undone: " + u.label + ".");
  }

  // ---------------------------------------------------------------- saved plans (e.g. "Normal", "Exam")
  function renderSaved() {
    var c = cls(), sel = $("savedSel");
    sel.disabled = !c;
    if (!c) { sel.innerHTML = "<option>Saved plans</option>"; return; }
    var h = '<option value="">Saved plans' + (c.saved.length ? " (" + c.saved.length + ")" : "") + "</option>";
    if (c.saved.length) h += '<optgroup label="Open">' + c.saved.map(function (p, i) { return '<option value="open:' + i + '">' + esc(p.name) + " – " + esc(new Date(p.at).toLocaleDateString()) + "</option>"; }).join("") + "</optgroup>";
    h += '<option value="save"' + (c.plan ? "" : " disabled") + ">Save this plan as…</option>";
    sel.innerHTML = h;
    sel.value = "";
  }
  function savePlanAs() {
    var c = cls();
    if (!c || !c.plan) { toast("Make a plan first."); return; }
    var n = window.prompt("Name this plan, e.g. Normal, Exam, Group work:", c.saved.length ? "" : "Normal");
    if (n == null) return;
    n = n.trim().slice(0, 40) || "Plan " + (c.saved.length + 1);
    var at = -1;
    c.saved.forEach(function (p, i) { if (p.name.toLowerCase() === n.toLowerCase()) at = i; });
    if (at >= 0 && !window.confirm("Replace the saved plan “" + c.saved[at].name + "”?")) return;
    var snap = { name: n, at: new Date().toISOString(), plan: c.plan, locks: c.locks, layout: c.layout, unseated: c.unseated || [] };
    snap = JSON.parse(JSON.stringify(snap));
    if (at >= 0) c.saved[at] = snap; else { if (c.saved.length >= 12) { toast("You can keep up to 12 saved plans per class – delete one first."); return; } c.saved.push(snap); at = c.saved.length - 1; }
    ui.openedSaved = at;
    save(); renderSaved(); renderPlan();
    toast("Saved as “" + n + "”. Open it again from Saved plans.");
  }
  function openSaved(i) {
    var c = cls(), p = c.saved[i]; if (!p) return;
    checkpoint("open “" + p.name + "”");
    c.layout = JSON.parse(JSON.stringify(p.layout)); c.plan = JSON.parse(JSON.stringify(p.plan)); c.locks = JSON.parse(JSON.stringify(p.locks || {}));
    var missing = c.students.filter(function (s) { return !c.plan[s.id]; });
    c.unseated = missing.map(function (s) { return s.id; });
    delete c.stale;
    ui.openedSaved = i; ui.view = "new"; ui.selected = null; ui.seatSel = null;
    save(); renderAll();
    toast("Opened “" + p.name + "”." + (missing.length ? " " + missing.length + " student" + (missing.length === 1 ? " is" : "s are") + " new since it was saved – press Suggest seating to place them." : ""));
  }
  function deleteSaved(i) {
    var c = cls(), p = c.saved[i]; if (!p) return;
    if (!window.confirm("Delete the saved plan “" + p.name + "”? The plan on screen stays.")) return;
    c.saved.splice(i, 1); ui.openedSaved = null;
    save(); renderSaved(); renderPlan();
  }

  function showFirstClass() {
    var ids = classIds();
    if (!ids.length) { state.current = null; ui.selected = null; ui.seatSel = null; renderAll(); return; }
    selectClass(state.current && state.classes[state.current] ? state.current : ids[0]);
  }

  // ---------------------------------------------------------------- desks that must not be used
  // A desk can be kept in the room but left empty (e.g. no computer on it). For a room that came from
  // GO 4 Schools the change is made for every class taught in that room, matched by G4S seat number.
  function setDeskUse(idx, use, opts) {
    var c = cls(), L = c.layout, from = use ? "blocked" : "seat", to = use ? "seat" : "blocked";
    opts = opts || {};
    if (L.cells[idx] !== from) return;
    if (!opts.quiet) checkpoint(use ? "use a desk again" : "leave a desk empty", { idx: idx, use: use });
    var key = (Math.floor(idx / L.cols)) + "," + (idx % L.cols), num = L.nums ? L.nums[key] : null;
    var lk = c.source && c.source.layoutKey, others = 0;
    function apply(layout) {
      var k = -1;
      if (num != null && layout.nums) { for (var p in layout.nums) if (String(layout.nums[p]) === String(num)) { var rc = p.split(","); k = +rc[0] * layout.cols + +rc[1]; } }
      else if (layout === L || (layout.rows === L.rows && layout.cols === L.cols)) k = idx;
      if (k >= 0 && layout.cells[k] === from) { layout.cells[k] = to; return k; }
      return -1;
    }
    apply(L);
    if (lk) {
      if (state.rooms[lk]) apply(state.rooms[lk].layout);
      Object.keys(state.classes).forEach(function (id) {
        var o = state.classes[id];
        if (o === c || !o.source || o.source.layoutKey !== lk) return;
        var k = apply(o.layout);
        if (k >= 0) { others++; if (!use && o.plan) o.stale = true; }
      });
    }
    if (!use) Object.keys(c.locks).forEach(function (sid) { if (c.locks[sid] === "r" + key.replace(",", "c")) delete c.locks[sid]; });
    ui.seatSel = null;
    save();
    if (opts.quiet) return;
    var msg = (use ? "Desk back in use" : "Desk will be left empty") + (others ? " – also changed for " + others + " other class" + (others === 1 ? "" : "es") + " in " + (c.source.room || "this room") : "") + ".";
    if (!use) { runPlan(); } else { renderAll(); }
    toast(msg + (use ? " Press Suggest seating to use it." : ""));
  }
  function g4sSeatNo(c, r, col) { return c.layout.nums ? c.layout.nums[r + "," + col] : null; }
  function addConstraints(list) {
    var c = cls();
    checkpoint("add a constraint");
    var all = allCons(c);
    list.forEach(function (k) {
      var dup = all.some(function (x) { return x.type === k.type && ((x.a === k.a && x.b === k.b) || (x.a === k.b && x.b === k.a && (k.type === "apart" || k.type === "together"))); });
      if (!dup) c.constraints.push(k);
    });
    save();
    runPlan();
  }
  function swapSeats(fromSeat, toSeat) {
    var c = cls();
    if (!c.plan || fromSeat === toSeat) return;
    checkpoint("swap seats");
    var who = {}; Object.keys(c.plan).forEach(function (id) { who[c.plan[id]] = id; });
    var a = who[fromSeat], b = who[toSeat];
    if (a) c.plan[a] = toSeat;
    if (b) c.plan[b] = fromSeat;
    save();
    renderAll();
    toast("Swapped. The summary and checks have been updated.");
  }
  // A quarter turn clockwise: the left wall becomes the front. Everyone keeps their desk.
  function turnRoom() {
    var c = cls(); if (!c) return;
    checkpoint("turn the room", null, true);
    var L = c.layout, R = L.rows, C = L.cols, nl = E.blankLayout(C, R);
    nl.grouping = L.grouping; nl.name = L.name;
    function to(r, col) { return { r: col, c: R - 1 - r }; }
    for (var r = 0; r < R; r++) for (var col = 0; col < C; col++) { var q = to(r, col); nl.cells[q.r * nl.cols + q.c] = L.cells[r * C + col]; }
    if (L.nums) { nl.nums = {}; Object.keys(L.nums).forEach(function (p) { var rc = p.split(","), q = to(+rc[0], +rc[1]); nl.nums[q.r + "," + q.c] = L.nums[p]; }); }
    function moveId(id) { var m = /^r(\d+)c(\d+)$/.exec(id || ""); if (!m) return id; var q = to(+m[1], +m[2]); return "r" + q.r + "c" + q.c; }
    if (c.plan) Object.keys(c.plan).forEach(function (k) { c.plan[k] = moveId(c.plan[k]); });
    Object.keys(c.locks || {}).forEach(function (k) { c.locks[k] = moveId(c.locks[k]); });
    if (c.source && c.source.kind === "g4s") c.students.forEach(function (s) { if (s.seatRow != null) { var q = to(s.seatRow - 1, s.seatCol - 1); s.seatRow = q.r + 1; s.seatCol = q.c + 1; } });
    c.layout = nl;
    save(); renderAll();
    toast("Room turned. The front is at the top.");
  }
  function seatOfStudent(id) { var c = cls(); return c.plan ? c.plan[id] : null; }

  function readImport(text) {
    var rows = E.parseTable(text);
    if (rows.length < 2) { toast("I need a heading row and at least one student."); return; }
    ui.importRows = rows;
    ui.importMap = E.guessMapping(rows[0]);
    renderClassTab();
  }
  function createFromImport() {
    var res = E.rowsToStudents(ui.importRows, ui.importMap);
    if (!res.students.length) { toast("No students found – check the name column."); return; }
    var name = ($("newClassName") && $("newClassName").value.trim()) || "My class " + new Date().toLocaleDateString();
    var id = uid();
    var anyRowCol = res.students.some(function (s) { return s.seatRow != null && s.seatCol != null; });
    var layout = E.PRESETS.pairs.make(res.students.length);
    if (anyRowCol) { // build the room from the current seating if it's given
      var maxR = Math.max.apply(null, res.students.map(function (s) { return s.seatRow || 0; }));
      var maxC = Math.max.apply(null, res.students.map(function (s) { return s.seatCol || 0; }));
      if (maxR <= 13 && maxC <= 16 && maxR * maxC >= res.students.length) {
        layout = E.blankLayout(maxR + 1, maxC);
        layout.name = "Your current room";
        for (var r = 1; r <= maxR; r++) for (var col = 1; col <= maxC; col++) layout.cells[r * maxC + col - 1] = "seat";
        layout.cells[0] = "teacher";
      }
    }
    state.classes[id] = { id: id, name: name, students: res.students, layout: layout, constraints: [], answers: {}, levels: E.defaultRuleLevels(), plan: null, unseated: [], locks: {}, seed: 1, saved: [] };
    ui.importRows = null; ui.importMap = null; ui.importName = "";
    selectClass(id);
    toast("Class created with " + res.students.length + " students.");
  }
  function downloadText(name, text, type) {
    var blob = new Blob([text], { type: type || "text/csv" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function exportCsv() {
    var c = cls();
    if (!c || !c.plan) { toast("Make a plan first."); return; }
    var ctx = ctxFor(c), D = ctx.D, byId = {};
    D.seats.forEach(function (s) { byId[s.id] = s; });
    var nums = !!c.layout.nums;
    var lines = [(nums ? ["GO 4 Schools seat"] : []).concat(["Name", "Row (front = 1)", "Seat from left", "Partner(s)", "Locked", "Current G4S seat"].slice(0, nums ? 6 : 5)).join(",")];
    var A = E.planArrays(ctx, c.plan), q = function (v) { v = String(v == null ? "" : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var rows = c.students.map(function (s) {
      var seat = byId[c.plan[s.id]], no = seat ? g4sSeatNo(c, seat.r, seat.c) : null;
      var partners = seat ? seat.nb.filter(function (n) { return n.w >= 0.5 && A.occ[n.j] >= 0; }).map(function (n) { return c.students[A.occ[n.j]].name; }).join("; ") : "";
      var row = [q(s.name), seat ? seat.rank + 1 : "not seated", seat ? seat.c + 1 : "", q(partners), c.locks[s.id] ? "yes" : ""];
      if (nums) { row.unshift(no != null ? no : ""); row.push(s.seat || ""); }
      return { no: no == null ? Infinity : +no, name: s.name, line: row.join(",") };
    });
    if (nums) rows.sort(function (a, b) { return a.no - b.no || a.name.localeCompare(b.name); });
    rows.forEach(function (r) { lines.push(r.line); });
    lines.push("");
    lines.push('"Summary","' + E.summary(ctx, c.plan, c.unseated || []).join(" ").replace(/"/g, '""') + '"');
    downloadText((c.name.replace(/[^\w\-]+/g, "_") || "class") + "-seating-plan.csv", lines.join("\n"));
  }

  // ---------------------------------------------------------------- events
  document.addEventListener("click", function (e) {
    var t = e.target.closest ? e.target : e.target.parentElement;
    if (!t) return;
    var el;
    if ((el = t.closest(".tabs button"))) { ui.tab = el.getAttribute("data-tab"); renderTabs(); return; }
    if (t.closest("#runBtn") || t.closest("#runBtn2")) { if (ui.busy) return; ui.view = "new"; if (cls() && cls().plan) checkpoint("suggest seating"); runPlan(); return; }
    if (t.closest("#anotherBtn")) { if (ui.busy) return; ui.view = "new"; if (cls() && cls().plan) checkpoint("try another version"); runPlan({ another: true }); return; }
    if (t.closest("#undoBtn")) { undo(); return; }
    if ((el = t.closest("[data-saved-update]"))) {
      var cu = cls(), si = +el.getAttribute("data-saved-update"), sp = cu.saved[si];
      if (sp) { sp.plan = JSON.parse(JSON.stringify(cu.plan)); sp.locks = JSON.parse(JSON.stringify(cu.locks)); sp.layout = JSON.parse(JSON.stringify(cu.layout)); sp.unseated = (cu.unseated || []).slice(); sp.at = new Date().toISOString(); save(); renderPlan(); toast("Saved changes to “" + sp.name + "”."); }
      return;
    }
    if ((el = t.closest("[data-saved-del]"))) { deleteSaved(+el.getAttribute("data-saved-del")); return; }
    if ((el = t.closest("[data-noteoff]")) || (el = t.closest("[data-noteon]"))) {
      var cn = cls(), nk = el.getAttribute("data-noteoff") || el.getAttribute("data-noteon"), turnOff = el.hasAttribute("data-noteoff");
      checkpoint(turnOff ? "ignore a note" : "use a note");
      cn.noteOff = cn.noteOff || {};
      if (turnOff) cn.noteOff[nk] = true; else delete cn.noteOff[nk];
      save(); runPlan(); return;
    }
    if ((el = t.closest("[data-open-codes]"))) { e.preventDefault(); $("helpMenu").classList.remove("open"); openCodes(); return; }
    if ((el = t.closest("#codesDlg code.ex"))) { copyText(el.textContent, "Copied – paste it into the student’s notes."); return; }
    if ((el = t.closest("[data-sharecons]"))) { shareConstraint(+el.getAttribute("data-sharecons")); return; }
    if ((el = t.closest("[data-unshare]"))) { unshareConstraint(+el.getAttribute("data-unshare")); return; }
    if ((el = t.closest("[data-sort]"))) { var sk = el.getAttribute("data-sort"); if (ui.sort === sk) ui.sortDir = -ui.sortDir; else { ui.sort = sk; ui.sortDir = sk === "name" || sk === "seat" ? 1 : -1; } renderClassTab(); return; }
    if (t.closest("#copySheets")) { copyForSheets(); return; }
    if (t.closest("#backupBtn") || t.closest("#backupBtn2")) { e.preventDefault(); $("helpMenu").classList.remove("open"); backupAll(); return; }
    if (t.closest("#wipeLink")) {
      e.preventDefault(); $("helpMenu").classList.remove("open");
      if (!window.confirm("Delete ALL Seat Planner data from this browser – every class, room, saved plan and constraint? This can't be undone (unless you have a backup).")) return;
      setState(null); undoStack = []; ui.g4s = null; ui.importRows = null;
      Store.clearAll().then(function () { showFirstClass(); toast("All Seat Planner data has been deleted from this browser."); });
      return;
    }
    if (t.closest("#restoreLink")) { e.preventDefault(); $("helpMenu").classList.remove("open"); $("restoreIn").click(); return; }
    if (t.closest("#printBtn")) { window.print(); return; }
    if (t.closest("#csvBtn")) { exportCsv(); return; }
    if (t.closest("#dlTemplate") || t.closest("#dlTemplate2")) { e.preventDefault(); downloadText("seat-planner-template.csv", E.TEMPLATE_CSV); return; }
    if (t.closest("#readBtn")) {
      var B0 = window.G4SImport.build([{ name: "pasted", text: $("pasteBox").value }]);
      if (B0 && B0.plans.length) startG4S(B0); else readImport($("pasteBox").value);
      return;
    }
    if ((el = t.closest("[data-g4s-all]"))) { var on = el.getAttribute("data-g4s-all") === "1"; ui.g4s.plans.forEach(function (p) { ui.g4sSel[p.planId] = on; }); renderClassTab(); return; }
    if (t.closest("#g4sImport")) { importG4S(); return; }
    if (t.closest("#g4sCancel")) { ui.g4s = null; renderClassTab(); return; }
    if ((el = t.closest("[data-g4sroom]"))) {
      var cr = cls(), room = state.rooms[el.getAttribute("data-g4sroom")];
      checkpoint("change the room");
      cr.layout = JSON.parse(JSON.stringify(room.layout)); cr.plan = null; cr.locks = {}; save(); renderAll(); runPlan(); return;
    }
    if (t.closest("#turnRoom")) { turnRoom(); return; }
    if (t.closest("#cancelImport")) { ui.importRows = null; renderClassTab(); return; }
    if (t.closest("#createBtn")) { createFromImport(); return; }
    if (t.closest("#deleteClass")) {
      var c0 = cls();
      if (c0 && window.confirm("Delete " + c0.name + " and all its data from this browser?")) { delete state.classes[c0.id]; state.current = null; save(); showFirstClass(); }
      return;
    }
    if (t.closest("#deleteAll")) {
      if (window.confirm("Delete all " + classIds().length + " classes and their data from this browser? Saved rooms are kept.")) { state.classes = {}; state.current = null; save(); showFirstClass(); }
      return;
    }
    if ((el = t.closest("[data-preset]"))) {
      var c2 = cls(); checkpoint("change the room"); c2.layout = E.PRESETS[el.getAttribute("data-preset")].make(c2.students.length); c2.plan = null; save(); renderAll(); runPlan(); return;
    }
    if (t.closest("#resizeRoom")) {
      var c3 = cls(), R = Math.max(2, Math.min(14, +$("roomRows").value || 6)), C = Math.max(2, Math.min(16, +$("roomCols").value || 8));
      checkpoint("resize the room");
      var nl = E.blankLayout(R, C); nl.grouping = c3.layout.grouping; nl.name = "Custom";
      for (var r = 0; r < Math.min(R, c3.layout.rows); r++) for (var cc = 0; cc < Math.min(C, c3.layout.cols); cc++) nl.cells[r * C + cc] = c3.layout.cells[r * c3.layout.cols + cc];
      if (c3.layout.nums) { nl.nums = {}; Object.keys(c3.layout.nums).forEach(function (p) { var rc = p.split(","); if (+rc[0] < R && +rc[1] < C) nl.nums[p] = c3.layout.nums[p]; }); }
      c3.layout = nl; if (c3.plan) c3.stale = true; save(); renderRoomTab(); renderPlan(); return;
    }
    if ((el = t.closest("[data-brush]"))) { ui.brush = el.getAttribute("data-brush"); renderRoomTab(); return; }
    if ((el = t.closest("[data-cell]"))) {
      if (stroke.justEnded) { stroke.justEnded = false; return; } // already painted by the pointer
      var k = +el.getAttribute("data-cell"), m = {}; // keyboard (Enter / Space)
      m[k] = brushValue(cls().layout.cells[k]);
      paintCells(m); return;
    }
    if ((el = t.closest("[data-delcons]"))) { checkpoint("remove a constraint"); cls().constraints.splice(+el.getAttribute("data-delcons"), 1); save(); runPlan(); return; }
    if (t.closest("#consAdd")) {
      var res = E.parseConstraint($("consText").value, cls().students);
      if (res.error) { $("consMsg").textContent = res.error; $("consMsg").className = "hint bad"; return; }
      $("consText").value = "";
      addConstraints(res.add);
      toast("Added: " + res.add.length + " constraint" + (res.add.length > 1 ? "s" : "") + ". Re-planning…");
      return;
    }
    if (t.closest("#consBuild")) {
      var ty = $("cT").value, a = $("cA").value, b = $("cB").value;
      var two = CTYPES.filter(function (x) { return x[0] === ty; })[0][2];
      if (two && a === b) { toast("Choose two different students."); return; }
      addConstraints([two ? { type: ty, a: a, b: b } : { type: ty, a: a }]);
      return;
    }
    if ((el = t.closest("[data-q]"))) {
      var c5 = cls(), qid = el.getAttribute("data-q"), v = el.getAttribute("data-v");
      checkpoint("answer a question");
      c5.answers[qid] = v;
      if (qid === "capacity" && v === "addrow") {
        var L = c5.layout, nl2 = E.blankLayout(L.rows + 1, L.cols); nl2.grouping = L.grouping; nl2.name = L.name;
        for (var q = 0; q < L.cells.length; q++) nl2.cells[q] = L.cells[q];
        var lastRow = L.rows - 1;
        for (var cc2 = 0; cc2 < L.cols; cc2++) { var above = L.cells[lastRow * L.cols + cc2]; nl2.cells[L.rows * L.cols + cc2] = above === "seat" ? "seat" : "empty"; }
        if (!nl2.cells.slice(L.rows * L.cols).some(function (x) { return x === "seat"; })) for (var c6 = 0; c6 < L.cols; c6++) nl2.cells[L.rows * L.cols + c6] = "seat";
        c5.layout = nl2; delete c5.answers.capacity;
      }
      if (qid === "capacity" && v === "edit") { ui.tab = "room"; }
      if (qid.indexOf("pairApart:") === 0 && v === "yes") {
        var parts = qid.split(":");
        c5.constraints.push({ type: "apart", a: parts[1], b: parts[2] });
      }
      save();
      runPlan();
      return;
    }
    if (t.closest("#qToggle") || t.closest("#qMore")) { ui.showAnswered = !ui.showAnswered; renderQuestions(); return; }
    if (t.closest("#rulesReset")) { checkpoint("reset the rules"); cls().levels = E.defaultRuleLevels(); save(); runPlan(); return; }
    if (t.closest("#answersReset")) { checkpoint("clear your answers"); cls().answers = {}; save(); runPlan(); return; }
    if (t.closest("#lockBtn")) { checkpoint("lock a seat"); var c7 = cls(); if (c7.locks[ui.selected]) delete c7.locks[ui.selected]; else c7.locks[ui.selected] = c7.plan[ui.selected]; save(); renderAll(); return; }
    if (t.closest("#moveBtn")) { ui.moveFrom = ui.moveFrom === ui.selected ? null : ui.selected; renderPlan(); renderDetail(); return; }
    if (t.closest("#qcAdd")) { addConstraints([{ type: $("qcType").value, a: ui.selected, b: $("qcOther").value }]); return; }
    if ((el = t.closest("[data-quick]"))) { addConstraints([{ type: el.getAttribute("data-quick"), a: ui.selected }]); return; }
    if ((el = t.closest("[data-deskblock]"))) { setDeskUse(+el.getAttribute("data-deskblock"), false); return; }
    if ((el = t.closest("[data-deskuse]"))) { setDeskUse(+el.getAttribute("data-deskuse"), true); return; }
    if ((el = t.closest("[data-open-extractor]"))) { e.preventDefault(); $("helpMenu").classList.remove("open"); openExtractor(); return; }
    if ((el = t.closest(".seat.blocked[data-cellidx]")) && ui.view === "new") { ui.selected = null; ui.seatSel = +el.getAttribute("data-cellidx"); renderPlan(); renderDetail(); return; }
    if ((el = t.closest("[data-seat][data-student]")) && ui.view === "current") { ui.selected = el.getAttribute("data-student"); renderPlan(); renderDetail(); return; }
    if ((el = t.closest("[data-seat]")) && ui.view === "new") {
      if (ui.moveFrom) {
        var from = seatOfStudent(ui.moveFrom);
        ui.moveFrom = null;
        if (from) swapSeats(from, el.getAttribute("data-seat"));
        return;
      }
      var sid = el.getAttribute("data-student");
      if (sid) { ui.selected = sid; ui.seatSel = null; }
      else { ui.selected = null; ui.seatSel = +el.getAttribute("data-cellidx"); }
      renderPlan(); renderDetail();
      if (window.innerWidth < 1300) $("detail").scrollIntoView({ behavior: "smooth", block: "nearest" });
      return;
    }
    if ((el = t.closest("tr[data-student]"))) { ui.selected = el.getAttribute("data-student"); ui.seatSel = null; ui.view = "new"; renderPlan(); renderDetail(); $("detail").scrollIntoView({ behavior: "smooth", block: "nearest" }); return; }
    if ((el = t.closest("[data-open-tab]"))) { e.preventDefault(); ui.tab = el.getAttribute("data-open-tab"); ui.importOpen = true; renderTabs(); $("helpMenu").classList.remove("open"); var pb = $("pasteBox"); if (pb) pb.focus(); return; }
  });

  document.addEventListener("change", function (e) {
    var t = e.target;
    if (t.id === "classSel") { selectClass(t.value); return; }
    if (t.id === "colourSel") { ui.colour = t.value; renderPlan(); return; }
    if (t.id === "viewSel") { ui.view = t.value; renderPlan(); return; }
    if (t.id === "savedSel") { var sv = t.value; t.value = ""; if (sv === "save") savePlanAs(); else if (/^open:/.test(sv)) openSaved(+sv.slice(5)); return; }
    if (t.id === "restoreIn" && t.files && t.files.length) { readFiles(t.files); t.value = ""; return; }
    if (t.id === "groupSel") { var c = cls(); checkpoint("change desk grouping"); c.layout.grouping = t.value; save(); renderPlan(); renderSummary(); return; }
    if (t.id === "cT") { syncBuilder(); return; }
    if (t.hasAttribute && t.hasAttribute("data-g4s-plan")) { ui.g4sSel[t.getAttribute("data-g4s-plan")] = t.checked; renderClassTab(); return; }
    if (t.hasAttribute && t.hasAttribute("data-g4s-front")) { ui.g4sFront[t.getAttribute("data-g4s-front")] = t.value; renderClassTab(); return; }
    if (t.hasAttribute && t.hasAttribute("data-map")) { ui.importMap[+t.getAttribute("data-map")] = t.value; renderClassTab(); return; }
    if (t.hasAttribute && t.hasAttribute("data-rule")) { checkpoint("change a rule"); cls().levels[t.getAttribute("data-rule")] = +t.value; save(); runPlan(); return; }
    if ((t.id === "fileIn" || t.id === "fileIn2") && t.files && t.files.length) { readFiles(t.files); t.value = ""; }
  });
  document.addEventListener("input", function (e) {
    if (e.target.id === "newClassName") ui.importName = e.target.value;
    if (e.target.id === "stuFilter") { ui.filter = e.target.value; var c = cls(); if (c) $("stuBody").innerHTML = studentRows(c, ctxFor(c)); }
  });
  document.addEventListener("keydown", function (e) {
    var tag = e.target && e.target.tagName;
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === "z" || e.key === "Z") && !/^(INPUT|TEXTAREA|SELECT)$/.test(tag || "") && !e.target.isContentEditable) { e.preventDefault(); undo(); return; }
    if (e.key === "Escape" && ui.moveFrom) { ui.moveFrom = null; renderPlan(); renderDetail(); }
    if (e.key === "Enter" && e.target && e.target.id === "consText") { e.preventDefault(); $("consAdd").click(); }
  });

  // drag and drop to swap seats
  var dragFrom = null;
  document.addEventListener("dragstart", function (e) {
    var el = e.target.closest && e.target.closest(".seat[data-student]");
    if (!el || ui.view !== "new") return;
    dragFrom = el.getAttribute("data-seat");
    e.dataTransfer.effectAllowed = "move";
    try { e.dataTransfer.setData("text/plain", dragFrom); } catch (err) {}
  });
  document.addEventListener("dragover", function (e) {
    var el = e.target.closest && e.target.closest(".seat[data-seat]");
    if (!el || !dragFrom) return;
    e.preventDefault();
    document.querySelectorAll(".seat.drop").forEach(function (x) { if (x !== el) x.classList.remove("drop"); });
    el.classList.add("drop");
  });
  document.addEventListener("drop", function (e) {
    var el = e.target.closest && e.target.closest(".seat[data-seat]");
    if (!el || !dragFrom) return;
    e.preventDefault();
    var from = dragFrom; dragFrom = null;
    swapSeats(from, el.getAttribute("data-seat"));
  });
  document.addEventListener("dragend", function () { dragFrom = null; document.querySelectorAll(".seat.drop").forEach(function (x) { x.classList.remove("drop"); }); });

  // drop exported files anywhere on the page
  function draggingFiles(e) { var t = e.dataTransfer && e.dataTransfer.types; return !dragFrom && t && Array.prototype.indexOf.call(t, "Files") >= 0; }
  document.addEventListener("dragover", function (e) { if (draggingFiles(e)) { e.preventDefault(); document.body.classList.add("filedrag"); } });
  document.addEventListener("dragleave", function (e) { if (!e.relatedTarget) document.body.classList.remove("filedrag"); });
  document.addEventListener("drop", function (e) {
    document.body.classList.remove("filedrag");
    if (dragFrom || !e.dataTransfer || !e.dataTransfer.files || !e.dataTransfer.files.length) return;
    e.preventDefault();
    readFiles(e.dataTransfer.files);
  });

  // ---------------------------------------------------------------- GO 4 Schools (browser extension)
  function openExtractor() {
    var dlg = $("extractorDlg");
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", "");
  }
  $("dlTemplate3").addEventListener("click", function () { downloadText("seat-planner-template.csv", E.TEMPLATE_CSV); });

  function receiveG4S(data) {
    var B = null;
    try { B = window.G4SImport.build([{ name: "GO 4 Schools", data: data }]); } catch (err) { console.error(err); }
    if (B && B.plans.length) { startG4S(B); toast("Seating plans received from GO 4 Schools – choose the classes to import."); }
    else toast("Nothing to import was received from GO 4 Schools.");
  }
  // Receive plans from the Seat Planner extension.
  // Inside the extension: the address is planner.html#from-extension=<token>; we ask the extension for that
  //   hand-off by its token (it may also arrive in a tab that is already open, as a change of address).
  // On a website: the extension opens this page at #from-extension, waits for the data-seatplanner-ready
  //   flag, then posts the data to this window from its content script. Messages from other windows or
  //   frames are ignored. Either way nothing is imported until the teacher picks the classes.
  function listenForG4S() {
    if (IN_EXT) { window.addEventListener("hashchange", takeHandoff); takeHandoff(); return; }
    if (!/^#from-extension/.test(location.hash)) return;
    function onMsg(e) {
      if (e.source !== window || e.origin !== location.origin || !e.data || e.data.source !== "seatplanner-extension" || e.data.type !== "g4s-seating-plans") return;
      window.removeEventListener("message", onMsg);
      document.documentElement.removeAttribute("data-seatplanner-ready");
      if (history.replaceState) history.replaceState(null, "", location.pathname + location.search);
      receiveG4S(e.data.data);
    }
    window.addEventListener("message", onMsg);
    document.documentElement.setAttribute("data-seatplanner-ready", "1");
  }
  function takeHandoff() {
    var m = /^#from-extension=([\w-]+)$/.exec(location.hash);
    if (!m) return;
    history.replaceState(null, "", location.pathname);
    chrome.runtime.sendMessage({ type: "take-handoff", token: m[1] }, function (res) {
      if (chrome.runtime.lastError || !res || !res.data) { toast("The classes from GO 4 Schools couldn't be collected – press Send to Seat Planner again."); return; }
      receiveG4S(res.data);
    });
  }

  // ---------------------------------------------------------------- seating codes help (Help menu, Constraints tab)
  function openCodes() {
    var dlg = $("codesDlg");
    $("codesRef").innerHTML = window.SeatNotes.referenceHtml();
    checkNote();
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", "");
  }
  function checkNote() {
    var t = $("codesTry").value, r = window.SeatNotes.parse(t), out = $("codesOut");
    if (!t.trim()) { out.innerHTML = '<span class="hint">Type or paste a note to see how Seat Planner reads it.</span>'; return; }
    out.innerHTML = (r.codes.length ? "<ul>" + r.codes.map(function (c) { return '<li class="ok">✓ ' + esc(window.SeatNotes.describe(c)) + "</li>"; }).join("") + "</ul>" : '<p class="hint">No seating codes found – the note is kept as ordinary text.</p>') +
      (r.unknown.length ? '<ul class="warn">' + r.unknown.map(function (u) { return "<li>Not understood: “" + esc(u) + "”</li>"; }).join("") + "</ul>" : "");
  }
  document.addEventListener("input", function (e) { if (e.target.id === "codesTry") checkNote(); });
  function copyText(text, msg) {
    function done() { toast(msg); }
    function fallback() {
      var ta = document.createElement("textarea"); ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); done(); } catch (err) { toast("Your browser blocked copying."); }
      ta.remove();
    }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback); else fallback();
  }

  // ---------------------------------------------------------------- running inside the browser extension
  // The same page runs as a website or packaged in the Seat Planner extension (planner.html). Inside the
  // extension there is no main site, so its links are hidden.
  function setUpForExtension() {
    if (!IN_EXT) return;
    document.body.classList.add("in-ext");
    document.querySelectorAll('a[href="/"]').forEach(function (a) { a.setAttribute("href", "planner.html"); });
  }

  // help menu in the top bar
  (function () {
    var hb = $("helpBtn"), hm = $("helpMenu");
    hb.addEventListener("click", function (e) { e.stopPropagation(); hm.classList.toggle("open"); hb.setAttribute("aria-expanded", hm.classList.contains("open") ? "true" : "false"); });
    document.addEventListener("click", function (e) { if (!hm.contains(e.target) && e.target !== hb) hm.classList.remove("open"); });
  })();

  // ---------------------------------------------------------------- start
  if (location.hash === "#data") { ui.tab = "class"; ui.importOpen = true; }
  window.SeatPlannerDebug = { state: state, ui: ui, ready: false };
  setUpForExtension();
  var slow = setTimeout(function () {
    document.body.classList.remove("loading");
    toast("Still opening your saved classes… If this doesn't finish, close other Seat Planner tabs and reload this page.");
  }, 6000);
  Store.load().then(function (s) {
    clearTimeout(slow);
    try { setState(s); } catch (e) { console.error(e); setState(null); toast("Your saved data couldn't be read. Restore a backup from the Help menu if you have one."); }
    document.body.classList.remove("loading");
    try { showFirstClass(); } catch (e) { console.error(e); }
    listenForG4S();
    window.SeatPlannerDebug.ready = true;
    if (location.hash === "#data") setTimeout(function () { var pb = $("pasteBox"); if (pb) { pb.scrollIntoView({ block: "center" }); pb.focus(); } }, 200);
  });
})();
