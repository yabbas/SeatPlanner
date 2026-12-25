/* Mock GO 4 Schools – recreates the page objects the extractor reads, from an export JSON
   (seating-plans-*.json made by the extractor). Two pages are mocked:
     /schools/SeatingPlansByGroup.aspx  -> window.sp_man   (classes, plans, room layouts)
     /schools/SeatingPlan.aspx?spid=N   -> window.s_spMan, window.s_dataset (students, seats, data fields)
   Only for testing: it mirrors what the extractor needs, not the whole of GO 4 Schools. */
(function () {
  "use strict";
  var DEMOG = ["Sex", "EAL", "Proficiency in English", "First language", "Pupil Premium", "FSM", "FSMEver6", "Looked after"];
  var SEN = ["SEN status", "SEN code", "Educational needs"];
  var CORE = ["UPN", "Last name", "First name", "Student year group", "Registration group", "Student has a quick note", "Student has a medical quick note"];
  var DERIVED_CLASS = /^Class behaviour: (Negative events|Negative score|Negative severity \(score per event\)|Positive events|Positive score|Positive score per event)$/;

  function xmlEsc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function layoutXml(L) {
    return '<roomLayout><seats seatWidth="' + L.seatWidth + '" seatHeight="' + L.seatHeight + '">' +
      L.seats.map(function (s) { return '<seat number="' + s.number + '" x="' + s.x + '" y="' + s.y + '"/>'; }).join("") + "</seats><labels>" +
      L.labels.map(function (b) { return '<label text="' + xmlEsc(b.text) + '" x="' + b.x + '" y="' + b.y + '" width="' + b.width + '" height="' + b.height + '"/>'; }).join("") + "</labels></roomLayout>";
  }
  function group(name, displayName) {
    return { m_name: name, m_displayName: displayName, m_fields: [],
      EnsureFieldDefinitionHaveBeenLoaded: function (cb) { setTimeout(cb, 5); },
      EnsureDataHasBeenLoaded: function (cb) { setTimeout(cb, 5); } };
  }
  function field(g, name, displayName, getter) { g.m_fields.push({ m_name: name, m_displayName: displayName, GetDisplayValue: getter }); }

  function plansPage(D) {
    var groups = {};
    D.plans.forEach(function (p) {
      var g = groups[p.groupId] || (groups[p.groupId] = {
        m_id: p.groupId, m_name: p.group, m_isTeacher: p.isMyGroup !== false, m_studentsInGroup: p.studentsInGroup,
        m_subject: { m_name: p.subject, m_department: { m_name: p.department }, m_yearGroup: p.yearGroup }, m_seatingPlans: [] });
      var L = D.layouts[p.layoutId];
      g.m_seatingPlans.push({ m_id: p.planId, m_name: p.planName, m_isQuickPick: p.isQuickPick, m_studentsInSeats: p.studentsInSeats,
        m_roomLayout: { m_id: p.layoutId, m_name: L.layoutName, m_room: L.room, m_master: L.isMaster, m_author: { m_displayName: L.author }, m_createdTimestamp: L.created, m_numSeats: L.numSeats, m_layoutData: layoutXml(L) } });
    });
    window.sp_man = { m_groups: Object.keys(groups).map(function (k) { return groups[k]; }) };
  }

  function planPage(D, spid) {
    var p = D.plans.filter(function (x) { return String(x.planId) === String(spid); })[0];
    if (!p) { document.body.textContent = "No such plan"; return; }
    var subj = p.subjectDataName || p.subject, token = String(p.group).replace(/[^A-Za-z0-9]/g, "_");
    var byId = {}; p.placements.forEach(function (q) { byId[q.studentId] = q; });
    function stu(k) { return function (id) { var s = D.students[id] || {}; return s[k] == null ? null : s[k]; }; }
    function cls(k) { return function (id) { var q = byId[id]; return q && q.classData[k] != null ? q.classData[k] : null; }; }

    var key = group("Key", "Key");
    CORE.forEach(function (k) { field(key, k.replace(/\W/g, ""), k, stu(k)); });
    var demog = group("Demographic", "Demographic: Most recent"), sen = group("SEN", "SEN: Most recent"),
      att = group("Attendance", "Attendance: Session"), beh = group("Behaviour", "Behaviour"),
      ks2 = group("KS2", "Prior Attainment (KS2): Most recent"), cat = group("CAT4", "CAT4: Most recent"),
      ra = group("Reading", "Reading age: Most recent"), enr = group("Enrollment", "Enrollment: Most recent"), subjects = group("Subjects", "Subjects");
    var fieldsSeen = {};
    (D.meta.studentFields || []).forEach(function (k, i) {
      if (fieldsSeen[k]) return; fieldsSeen[k] = 1;
      var f = stu(k), n = "f" + i;
      if (DEMOG.indexOf(k) >= 0) field(demog, n, "Demographic: " + k, f);
      else if (SEN.indexOf(k) >= 0) field(sen, n, "SEN: " + k, f);
      else if (/^(Percentage attendance|Late marks)$/.test(k)) field(att, n, k, f);
      else if (/^Overall behaviour: /.test(k)) field(beh, n, "Overall: " + k.slice(19), f);
      else if (/^(KS2 Scaled Score \(PA\)|Prior Attainment)$/.test(k)) field(ks2, n, "KS2: " + k, f);
      else if (/^CAT4 /.test(k)) field(cat, n, "CAT4: " + k.slice(5), f);
      else if (k === "Reading Age") field(ra, n, "Reading age: " + k, f);
      else if (k === "Admission date") field(enr, n, "Enrollment: Admission date", f);
    });
    (D.meta.classFields || []).forEach(function (k, i) {
      if (/^Class behaviour: /.test(k) && !DERIVED_CLASS.test(k)) field(beh, "cb" + i + "_" + token, p.group + ": " + k.slice(17), cls(k));
      else if (/^Subject: /.test(k)) field(subjects, "gt" + i + "_" + subj, subj + ": " + k.slice(9), cls(k));
    });
    // optional notes (server.py --notes): a "Notes" group with one free-text field
    var notes = group("Notes", "Notes"), N = D.__notes || {};
    field(notes, "studentNotes", "Notes: Student notes", function (id) {
      var s = D.students[id] || {}, k = ((s["First name"] || s.firstName || "") + " " + (s["Last name"] || s.lastName || "")).trim();
      return N[id] || N[k] || null;
    });
    window.s_dataset = { m_keyFieldGroup: key, m_fieldGroups: [demog, sen, att, beh, ks2, cat, ra, enr, subjects].concat(Object.keys(N).length ? [notes] : []) };
    var seatXml = "<plan>" + p.placements.filter(function (q) { return q.seat != null; }).map(function (q) { return '<student id="' + q.studentId + '" seatNumber="' + q.seat + '"/>'; }).join("") + "</plan>";
    window.s_spMan = {
      m_planName: p.planNameOnPage || p.planName, m_subjectName: subj,
      m_students: p.placements.map(function (q) { var s = D.students[q.studentId] || {}; return { m_id: q.studentId, m_firstName: s.firstName, m_lastName: s.lastName, m_upn: s.upn || s.UPN }; }),
      ToXml: function () { return seatXml; }
    };
  }

  Promise.all([fetch("/mock/export.json").then(function (r) { return r.json(); }), fetch("/mock/notes.json").then(function (r) { return r.json(); })]).then(function (res) {
    var D = res[0]; D.__notes = res[1] || {};
    if (/SeatingPlansByGroup/i.test(location.pathname)) plansPage(D);
    else if (/SeatingPlan\.aspx/i.test(location.pathname)) planPage(D, new URLSearchParams(location.search).get("spid"));
  });
})();
