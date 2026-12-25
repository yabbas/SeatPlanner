/* Seat Planner extension – GO 4 Schools extractor.
   Injected by the extension (background.js) into the page's own JavaScript world on a
   go4schools.com tab when the teacher clicks the toolbar button. Read-only: it opens each
   seating plan in a hidden frame inside the teacher's logged-in session and reads the room
   layout, seats and the student data that matters for seating.
   "Send to Seat Planner" hands the result to the extension's bridge (g4s-bridge.js) with
   window.postMessage on this page only; the extension then opens Seat Planner and delivers it.
   Nothing is sent to any server. */
(function () {
  'use strict';
  if (window.__g4sSPX && window.__g4sSPX.panel && document.body.contains(window.__g4sSPX.panel)) {
    window.__g4sSPX.panel.style.display = 'flex';
    return;
  }
  var VERSION = '2.0';
  var BASE = location.origin + '/schools/';
  var CONCURRENCY = 2;
  var STUDENT_FIELDS = [ {
    group: '@core', prefix: '', fields: /^(UPN|Last name|First name|Student year group|Registration group|Student has a quick note|Student has a medical quick note)$/
  }, {
    group: 'Demographic: Most recent', prefix: '', fields: /: (Sex|EAL|Proficiency in English|First language|Pupil Premium|FSM|FSMEver6|Looked after)$/
  }, {
    group: 'SEN: Most recent', prefix: '', fields: /: (SEN status|SEN code|Educational needs)$/
  }, {
    group: 'Attendance: Session', prefix: '', fields: /^(Percentage attendance|Late marks)$/i
  }, {
    group: 'Behaviour', prefix: 'Overall behaviour: ', fields: /^Overall: /
  }, {
    group: 'Prior Attainment (KS2): Most recent', prefix: '', fields: /./
  }, {
    group: 'Level on Entry: Most recent', prefix: '', fields: /./
  }, {
    group: 'CAT4: Most recent', prefix: 'CAT4 ', fields: /SAS|profile/i
  }, {
    group: 'Reading age: Most recent', prefix: '', fields: /./
  }, {
    group: 'Enrollment: Most recent', prefix: '', fields: /: Admission date$/
  } ];
  // Free-text fields that may hold seating codes written by staff ("Seat away from [Name]…").
  // Any field group whose name looks like notes / pastoral / support is searched for text fields with these names.
  var NOTE_GROUP_RE = /note|pastoral|support|student info|seating|comment|passport|medical|send\b|sen\b/i;
  var NOTE_FIELD_RE = /note|comment|seating|passport|strateg|pastoral|support plan|additional info/i;
  var NOT_NOTE_RE = /^(Student )?has an? |date|count|number of/i;
  var SUBJECT_FIELD_RE = function (subj) {
    return new RegExp('^(gt\\d+|Current_ExternalTarget_(Levels|Progress Measure))_' + subj.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$');
  };
  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    for (var k in (attrs || {})) {
      if (k === 'style') e.style.cssText = attrs[k];
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]);
      else e.setAttribute(k, attrs[k]);
    } (kids || []).forEach(function (c) {
      e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return e;
  }
  function sleep(ms) {
    return new Promise(function (r) {
      setTimeout(r, ms);
    });
  }
  function natCmp(a, b) {
    return String(a).localeCompare(String(b), undefined, {
      numeric: true, sensitivity: 'base'
    });
  }
  function today() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function loadFrame(url, ready, timeout) {
    timeout = timeout || 90000;
    return new Promise(function (res, rej) {
      var f = document.createElement('iframe');
      f.style.cssText = 'position:fixed;left:-10000px;top:0;width:1400px;height:900px;visibility:hidden;border:0';
      var t0 = Date.now(), done = false;
      var iv = setInterval(function () {
        var v = null;
        try {
          var w = f.contentWindow;
          if (w && w.document && w.document.readyState === 'complete') v = ready(w);
        } catch (e) {
        }
        if (v) finish(null, v);
        else if (Date.now() - t0 > timeout) finish(new Error('Timed out loading page'));
      }, 300);
      function finish(err, v) {
        if (done) return;
        done = true;
        clearInterval(iv);
        if (err) {
          killFrame(f);
          rej(err);
        } else res({
          frame: f, win: f.contentWindow, val: v
        });
      }
      f.src = url;
      document.body.appendChild(f);
    });
  }
  function killFrame(f) {
    try {
      f.contentWindow.onbeforeunload = null;
    } catch (e) {
    }
    try {
      f.remove();
    } catch (e) {
    }
  }
  function onceLoaded(g, method) {
    return new Promise(function (r) {
      var fin = false;
      function cb() {
        if (!fin) {
          fin = true;
          r();
        }
      }
      try {
        if (method === 'defs') g.EnsureFieldDefinitionHaveBeenLoaded(cb);
        else g.EnsureDataHasBeenLoaded(cb, cb);
      } catch (e) {
        cb();
      }
      setTimeout(cb, 45000);
    });
  }
  function val(f, id) {
    var v;
    try {
      v = f.GetDisplayValue(id);
    } catch (e) {
      try {
        v = f.GetValue(id);
      } catch (e2) {
        v = null;
      }
    }
    if (v === undefined || v === null || (typeof v === 'number' && isNaN(v))) return null;
    if (typeof v === 'object') {
      try {
        v = v.toString();
      } catch (e) {
        v = JSON.stringify(v);
      }
    }
    if (typeof v === 'string') v = v.replace(/<[^>]+>/g, '').trim();
    return v;
  }
  function stripPrefix(name, groupDisplay) {
    return groupDisplay && name.indexOf(groupDisplay + ': ') === 0 ? name.slice(groupDisplay.length + 2) : name;
  }
  function parseLayout(xml) {
    var out = {
      seatWidth: 80, seatHeight: 80, seats: [], labels: []
    };
    if (!xml) return out;
    try {
      var d = new DOMParser().parseFromString(xml, 'text/xml');
      var s = d.querySelector('seats');
      if (s) {
        out.seatWidth = +s.getAttribute('seatWidth') || 80;
        out.seatHeight = +s.getAttribute('seatHeight') || 80;
      }
      d.querySelectorAll('seat').forEach(function (e) {
        out.seats.push({
          number: +e.getAttribute('number'), x: +e.getAttribute('x'), y: +e.getAttribute('y')
        });
      });
      d.querySelectorAll('label').forEach(function (e) {
        out.labels.push({
          text: e.getAttribute('text'), x: +e.getAttribute('x'), y: +e.getAttribute('y'), width: +e.getAttribute('width'), height: +e.getAttribute('height')
        });
      });
      out.seats.sort(function (a, b) {
        return a.number - b.number;
      });
    } catch (e) {
    }
    return out;
  }
  async function loadPlanList() {
    var r = await loadFrame(BASE + 'SeatingPlansByGroup.aspx', function (w) {
      return w.sp_man && w.sp_man.m_groups && w.sp_man.m_groups.length ? w.sp_man : null;
    });
    try {
      var m = r.val, plans = [], layouts = {};
      m.m_groups.forEach(function (g) {
        var sub = g.m_subject || {}, dep = sub.m_department || {};
        var yg = sub.m_yearGroup;
        if (yg && typeof yg === 'object') yg = yg.m_name || yg.m_id;
        (g.m_seatingPlans || []).forEach(function (p) {
          var rl = p.m_roomLayout || {};
          if (rl.m_id != null && !layouts[rl.m_id]) {
            var L = parseLayout(rl.m_layoutData);
            layouts[rl.m_id] = {
              layoutId: rl.m_id, layoutName: rl.m_name, room: rl.m_room || '(no room)', isMaster: !!rl.m_master, author: rl.m_author ? (rl.m_author.m_displayName || ((rl.m_author.m_firstName || '') + ' ' + (rl.m_author.m_lastName || '')).trim()) : null, created: rl.m_createdTimestamp || null, numSeats: rl.m_numSeats, seatWidth: L.seatWidth, seatHeight: L.seatHeight, seats: L.seats, labels: L.labels
            };
          }
          plans.push({
            planId: p.m_id, planName: p.m_name, isQuickPick: !!p.m_isQuickPick, studentsInSeats: p.m_studentsInSeats, groupId: g.m_id, group: g.m_name, isMyGroup: !!g.m_isTeacher, studentsInGroup: g.m_studentsInGroup, subject: sub.m_name || null, department: dep.m_name || null, yearGroup: yg != null ? String(yg) : null, room: rl.m_room || '(no room)', layoutId: rl.m_id
          });
        });
      });
      return {
        plans: plans, layouts: layouts, groupsTotal: m.m_groups.length
      };
    } finally {
      killFrame(r.frame);
    }
  }
  async function extractPlan(p) {
    var r = await loadFrame(BASE + 'SeatingPlan.aspx?spid=' + encodeURIComponent(p.planId), function (w) {
      return w.s_spMan && w.s_dataset && w.s_dataset.m_keyFieldGroup && Array.isArray(w.s_spMan.m_students) ? true : null;
    });
    var win = r.win;
    try {
      await sleep(300);
      var sp = win.s_spMan, ds = win.s_dataset;
      var subjectName = sp.m_subjectName || p.subject || '';
      var seatOf = {};
      try {
        var x = new DOMParser().parseFromString(sp.ToXml(), 'text/xml');
        x.querySelectorAll('student').forEach(function (e) {
          seatOf[e.getAttribute('id')] = +e.getAttribute('seatNumber');
        });
      } catch (e) {
      }
      var ids = sp.m_students.map(function (s) {
        return s.m_id;
      });
      var sFields = [];
      for (var i = 0; i < STUDENT_FIELDS.length; i++) {
        var spec = STUDENT_FIELDS[i];
        var g = spec.group === '@core' ? ds.m_keyFieldGroup : ds.m_fieldGroups.filter(function (x) {
          return x.m_displayName === spec.group;
        })[0];
        if (!g) continue;
        await onceLoaded(g, 'defs');
        g.m_fields.forEach(function (f) {
          if (f.m_name === 'studentID' || !spec.fields.test(f.m_displayName || '')) return;
          var last = String(f.m_displayName).split(': ').pop();
          var key = spec.prefix + last;
          if (sFields.some(function (o) {
            return o.key === key;
          })) return;
          sFields.push({
            key: key, f: f, g: g
          });
        });
      }
      var noteGroups = [ds.m_keyFieldGroup].concat(ds.m_fieldGroups.filter(function (x) {
        return NOTE_GROUP_RE.test((x.m_displayName || '') + ' ' + (x.m_name || ''));
      }));
      for (var ng = 0; ng < noteGroups.length; ng++) {
        var gN = noteGroups[ng];
        if (!gN) continue;
        await onceLoaded(gN, 'defs');
        (gN.m_fields || []).forEach(function (f) {
          var dn = String(f.m_displayName || f.m_name || ''), last = dn.split(': ').pop();
          if (f.m_name === 'studentID' || !NOTE_FIELD_RE.test(dn) || NOT_NOTE_RE.test(last)) return;
          var key = 'Note: ' + last;
          if (sFields.some(function (o) { return o.key === key; })) return;
          sFields.push({ key: key, f: f, g: gN });
        });
      }
      var cFields = [];
      var token = '_' + String(p.group || '').replace(/[^A-Za-z0-9]/g, '_');
      var beh = ds.m_fieldGroups.filter(function (x) {
        return x.m_name === 'Behaviour';
      })[0];
      var rawTok = '_' + String(p.group || '');
      if (beh) beh.m_fields.forEach(function (f) {
        var n = f.m_name || '';
        if (n.slice(-token.length) === token || n.slice(-rawTok.length) === rawTok) {
          var dn = f.m_displayName || n;
          dn = dn.indexOf(p.group + ': ') === 0 ? dn.slice(p.group.length + 2) : dn.replace(/^[^:]+:\s*/, '');
          cFields.push({
            key: 'Class behaviour: ' + dn, f: f, g: beh
          });
        }
      });
      var subjG = ds.m_fieldGroups.filter(function (x) {
        return x.m_name === 'Subjects';
      })[0];
      if (subjG && subjectName) {
        await onceLoaded(subjG, 'defs');
        var re = SUBJECT_FIELD_RE(subjectName);
        subjG.m_fields.forEach(function (f) {
          if (re.test(f.m_name)) cFields.push({
            key: 'Subject: ' + f.m_displayName.replace(subjectName + ': ', '').replace(subjectName, '').trim(), f: f, g: subjG
          });
        });
      }
      var groups = [];
      sFields.concat(cFields).forEach(function (o) {
        if (groups.indexOf(o.g) < 0 && o.g !== ds.m_keyFieldGroup) groups.push(o.g);
      });
      await Promise.all(groups.map(function (g) {
        return onceLoaded(g, 'data');
      }));
      var students = {}, placements = [];
      sp.m_students.forEach(function (s) {
        var id = s.m_id, rec = {
          studentId: id, firstName: s.m_firstName, lastName: s.m_lastName, upn: s.m_upn || null
        };
        sFields.forEach(function (o) {
          var v = val(o.f, id);
          if (!(o.key in rec) || v !== null) rec[o.key] = v;
        });
        students[id] = rec;
        var cls = {};
        cFields.forEach(function (o) {
          cls[o.key] = val(o.f, id);
        });
        var seat = seatOf[id] != null ? seatOf[id] : (s.m_seat ? s.m_seat.m_number : null);
        placements.push({
          studentId: id, seat: seat, classData: cls
        });
      });
      placements.sort(function (a, b) {
        return (a.seat == null) - (b.seat == null) || (a.seat - b.seat) || 0;
      });
      return {
        plan: Object.assign({}, p, {
          subjectDataName: subjectName, planNameOnPage: sp.m_planName || p.planName, studentCount: ids.length, seatedCount: placements.filter(function (q) {
            return q.seat != null;
          }).length, placements: placements
        }), students: students, fieldKeys: {
          student: sFields.map(function (o) {
            return o.key;
          }), cls: cFields.map(function (o) {
            return o.key;
          })
        }
      };
    } finally {
      killFrame(r.frame);
    }
  }
  function num(v) {
    if (v === null || v === undefined || v === '') return null;
    var n = Number(String(v).replace(/[^\d.\-]/g, ''));
    return isNaN(n) ? null : n;
  }
  function findKey(obj, re) {
    for (var k in obj) if (re.test(k)) return k;
    return null;
  }
  function round2(n) {
    return Math.round(n * 100) / 100;
  }
  function addBehaviourMeasures(out, sKeys, cKeys) {
    var K = {
      negEv: 'Class behaviour: Negative events', negSc: 'Class behaviour: Negative score', negSev: 'Class behaviour: Negative severity (score per event)', posEv: 'Class behaviour: Positive events', posSc: 'Class behaviour: Positive score', posAvg: 'Class behaviour: Positive score per event'
    };
    var S = {
      negEv: 'All classes: Negative events', negSc: 'All classes: Negative score', negSev: 'All classes: Negative severity (score per event)', negWorst: 'All classes: Worst class severity', posEv: 'All classes: Positive events', posSc: 'All classes: Positive score', posAvg: 'All classes: Positive score per event', n: 'All classes: Classes counted'
    };
    var tot = {};
    out.plans.forEach(function (p) {
      p.placements.forEach(function (q) {
        var c = q.classData || {};
        var ne = num(c[findKey(c, /negative behaviour events$/i)]), ns = num(c[findKey(c, /negative behaviour score$/i)]);
        var pe = num(c[findKey(c, /positive behaviour events$/i)]), ps = num(c[findKey(c, /positive behaviour score$/i)]);
        if (ne === null && ns === null && pe === null && ps === null) return;
        c[K.negEv] = ne;
        c[K.negSc] = ns === null ? null : Math.abs(ns);
        c[K.negSev] = ne ? round2(Math.abs(ns || 0) / ne) : (ne === 0 ? 0 : null);
        c[K.posEv] = pe;
        c[K.posSc] = ps;
        c[K.posAvg] = pe ? round2((ps || 0) / pe) : (pe === 0 ? 0 : null);
        var t = tot[q.studentId] || (tot[q.studentId] = {
          ne: 0, ns: 0, pe: 0, ps: 0, n: 0, worst: 0
        });
        t.ne += ne || 0;
        t.ns += Math.abs(ns || 0);
        t.pe += pe || 0;
        t.ps += ps || 0;
        t.n++;
        if (c[K.negSev] > t.worst) t.worst = c[K.negSev];
      });
    });
    for (var id in tot) {
      var t = tot[id], s = out.students[id];
      if (!s) continue;
      s[S.negEv] = t.ne;
      s[S.negSc] = t.ns;
      s[S.negSev] = t.ne ? round2(t.ns / t.ne) : 0;
      s[S.negWorst] = t.worst;
      s[S.posEv] = t.pe;
      s[S.posSc] = t.ps;
      s[S.posAvg] = t.pe ? round2(t.ps / t.pe) : 0;
      s[S.n] = t.n;
    }
    for (var sid in out.students) {
      var st = out.students[sid];
      var on = findKey(st, /^Overall behaviour: Negative/i), op = findKey(st, /^Overall behaviour: Positive/i);
      st['Overall negative score'] = on && num(st[on]) !== null ? Math.abs(num(st[on])) : null;
      st['Overall positive score'] = op ? num(st[op]) : null;
    } ['Overall positive score', 'Overall negative score'].concat(Object.keys(S).map(function (k) {
      return S[k];
    })).forEach(function (k) {
      if (sKeys.indexOf(k) < 0) sKeys.push(k);
    });
    Object.keys(K).forEach(function (k) {
      if (cKeys.indexOf(K[k]) < 0) cKeys.push(K[k]);
    });
  }
  async function run(selected, layouts, log, progress) {
    var out = {
      meta: {
        tool: 'G4S Seating Plan Extractor', version: VERSION, school: (document.title.split(':')[2] || '').trim() || null, academicYear: (document.title.split(':')[1] || '').trim() || null, extractedAt: new Date().toISOString(), planCount: selected.length, errors: [], studentFields: [], classFields: []
      }, rooms: {}, layouts: {}, plans: [], students: {}
    };
    var sKeys = [], cKeys = [], idx = 0, done = 0;
    async function worker() {
      while (idx < selected.length) {
        var p = selected[idx++], res = null;
        for (var attempt = 1; attempt <= 2 && !res; attempt++) {
          try {
            res = await extractPlan(p);
          } catch (e) {
            if (attempt === 2) {
              out.meta.errors.push({
                planId: p.planId, group: p.group, error: String(e && e.message || e)
              });
              log('⚠ ' + p.group + ': ' + (e && e.message || e));
            }
          }
        }
        if (res) {
          out.plans.push(res.plan);
          for (var id in res.students) {
            var cur = out.students[id] || {};
            var n = res.students[id];
            for (var k in n) if (n[k] !== null || !(k in cur)) cur[k] = n[k];
            out.students[id] = cur;
          }
          res.fieldKeys.student.forEach(function (k) {
            if (sKeys.indexOf(k) < 0) sKeys.push(k);
          });
          res.fieldKeys.cls.forEach(function (k) {
            if (cKeys.indexOf(k) < 0) cKeys.push(k);
          });
          log('✓ ' + p.room + ' · ' + p.group + ' · ' + res.plan.seatedCount + '/' + res.plan.studentCount + ' seated');
        }
        progress(++done, selected.length);
      }
    }
    var ws = [];
    for (var i = 0; i < CONCURRENCY; i++) ws.push(worker());
    await Promise.all(ws);
    out.plans.sort(function (a, b) {
      return natCmp(a.room, b.room) || natCmp(a.group, b.group) || natCmp(a.planName, b.planName);
    });
    out.plans.forEach(function (p) {
      var L = layouts[p.layoutId];
      if (L) out.layouts[p.layoutId] = L;
      var R = out.rooms[p.room] || (out.rooms[p.room] = {
        room: p.room, layoutIds: [], planIds: [], groups: []
      });
      if (R.layoutIds.indexOf(p.layoutId) < 0) R.layoutIds.push(p.layoutId);
      R.planIds.push(p.planId);
      if (R.groups.indexOf(p.group) < 0) R.groups.push(p.group);
      if (L) {
        var byN = {};
        L.seats.forEach(function (s) {
          byN[s.number] = s;
        });
        p.placements.forEach(function (q) {
          var s = byN[q.seat];
          q.seatX = s ? s.x : null;
          q.seatY = s ? s.y : null;
        });
      }
    });
    addBehaviourMeasures(out, sKeys, cKeys);
    out.meta.studentFields = sKeys;
    out.meta.classFields = cKeys;
    out.meta.studentCount = Object.keys(out.students).length;
    return out;
  }
  function csvCell(v) {
    if (v === null || v === undefined) return '';
    v = String(v);
    return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  }
  function toCSV(rows, cols) {
    return '﻿' + [cols.map(csvCell).join(',')].concat(rows.map(function (r) {
      return cols.map(function (c) {
        return csvCell(r[c]);
      }).join(',');
    })).join('\r\n');
  }
  function placementsCSV(d) {
    var base = ['Room', 'Layout', 'Group', 'Subject', 'Year group', 'Plan', 'Plan ID', 'Seat', 'Seat X', 'Seat Y', 'Student ID'];
    var cols = base.concat(d.meta.studentFields.filter(function (k) {
      return k !== 'studentId';
    }), d.meta.classFields);
    var rows = [];
    d.plans.forEach(function (p) {
      var L = d.layouts[p.layoutId] || {};
      p.placements.forEach(function (q) {
        var r = {
          'Room': p.room, 'Layout': L.layoutName, 'Group': p.group, 'Subject': p.subject, 'Year group': p.yearGroup, 'Plan': p.planName, 'Plan ID': p.planId, 'Seat': q.seat, 'Seat X': q.seatX, 'Seat Y': q.seatY, 'Student ID': q.studentId
        };
        var s = d.students[q.studentId] || {};
        d.meta.studentFields.forEach(function (k) {
          r[k] = s[k];
        });
        d.meta.classFields.forEach(function (k) {
          r[k] = q.classData[k];
        });
        rows.push(r);
      });
    });
    return toCSV(rows, cols);
  }
  function layoutsCSV(d) {
    var rows = [];
    Object.keys(d.layouts).forEach(function (id) {
      var L = d.layouts[id];
      L.seats.forEach(function (s) {
        rows.push({
          'Room': L.room, 'Layout ID': id, 'Layout': L.layoutName, 'Type': 'seat', 'Seat / label': s.number, 'X': s.x, 'Y': s.y, 'Width': L.seatWidth, 'Height': L.seatHeight
        });
      });
      L.labels.forEach(function (s) {
        rows.push({
          'Room': L.room, 'Layout ID': id, 'Layout': L.layoutName, 'Type': 'label', 'Seat / label': s.text, 'X': s.x, 'Y': s.y, 'Width': s.width, 'Height': s.height
        });
      });
    });
    return toCSV(rows, ['Room', 'Layout ID', 'Layout', 'Type', 'Seat / label', 'X', 'Y', 'Width', 'Height']);
  }
  function download(name, text, type) {
    var b = new Blob([text], {
      type: type
    }), a = document.createElement('a');
    a.href = URL.createObjectURL(b);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 2000);
  }
  var css = '#g4sspx{position:fixed;top:12px;right:12px;bottom:12px;width:430px;z-index:2147483000;background:#fff;color:#1d2433;font:13px/1.4 system-ui,Segoe UI,Arial,sans-serif;border-radius:12px;box-shadow:0 12px 40px rgba(0,0,0,.28);display:flex;flex-direction:column;overflow:hidden}' + '#g4sspx header{background:#14324f;color:#fff;padding:12px 14px;display:flex;align-items:center;gap:8px}#g4sspx header b{flex:1;font-size:15px}' + '#g4sspx header button{background:none;border:0;color:#fff;font-size:20px;cursor:pointer}' + '#g4sspx .bd{padding:12px 14px;overflow:auto;flex:1}#g4sspx h4{margin:12px 0 6px;font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:#5b6577}' + '#g4sspx .rooms{display:grid;grid-template-columns:repeat(3,1fr);gap:4px;max-height:230px;overflow:auto;border:1px solid #e3e7ee;border-radius:8px;padding:6px}' + '#g4sspx .rooms label{display:flex;gap:4px;align-items:center;padding:2px 4px;border-radius:4px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}#g4sspx .rooms label:hover{background:#f1f4f9}' + '#g4sspx .rooms small{color:#8a93a3}#g4sspx .row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:6px 0}' + '#g4sspx a.lk{color:#1f6fd1;cursor:pointer;text-decoration:underline}' + '#g4sspx button.pri{background:#1f6fd1;color:#fff;border:0;border-radius:8px;padding:9px 14px;font-weight:600;cursor:pointer}#g4sspx button.pri:disabled{background:#a8b8cf;cursor:default}' + '#g4sspx button.sec{background:#eef3fa;color:#14324f;border:1px solid #cdd8e8;border-radius:8px;padding:7px 10px;cursor:pointer}' + '#g4sspx .bar{height:8px;background:#e8edf4;border-radius:4px;overflow:hidden}#g4sspx .bar i{display:block;height:100%;width:0;background:#2e9e6b;transition:width .2s}' + '#g4sspx .log{font:11px/1.45 ui-monospace,Consolas,monospace;background:#f6f8fb;border-radius:8px;padding:8px;max-height:200px;overflow:auto;white-space:pre-wrap}' + '#g4sspx .note{color:#5b6577;font-size:12px}#g4sspx .sum{background:#eef7f1;border:1px solid #cde6d7;border-radius:8px;padding:8px 10px}';
  var state = {
    list: null, data: null
  };
  var panel, roomsBox, myOnly, selInfo, goBtn, bar, logBox, resBox, statusLine;
  function build() {
    document.head.appendChild(el('style', {}, [css]));
    panel = el('div', {
      id: 'g4sspx'
    });
    var hdr = el('header', {}, [el('b', {}, ['Seat Planner – get classes']), el('span', {
      style: 'opacity:.7;font-size:11px'
    }, ['v' + VERSION]), el('button', {
      title: 'Close', onclick: function () {
        panel.style.display = 'none';
      }
    }, ['×'])]);
    var bd = el('div', {
      class: 'bd'
    });
    statusLine = el('div', {
      class: 'note'
    }, ['Reading the school’s seating plan list…']);
    roomsBox = el('div', {
      class: 'rooms'
    });
    myOnly = el('input', {
      type: 'checkbox', checked: 'checked', onchange: refreshCount
    });
    selInfo = el('b', {}, ['0 plans selected']);
    goBtn = el('button', {
      class: 'pri', disabled: 'disabled', onclick: start
    }, ['Extract']);
    bar = el('i');
    logBox = el('div', {
      class: 'log', style: 'display:none'
    });
    resBox = el('div');
    bd.appendChild(statusLine);
    bd.appendChild(el('h4', {}, ['Rooms']));
    bd.appendChild(el('div', {
      class: 'row'
    }, [ el('a', {
      class: 'lk', onclick: function () {
        setRooms('all');
      }
    }, ['All']), el('a', {
      class: 'lk', onclick: function () {
        setRooms('none');
      }
    }, ['None']), el('a', {
      class: 'lk', onclick: function () {
        setRooms('mine');
      }
    }, ['Rooms my classes use']) ]));
    bd.appendChild(roomsBox);
    bd.appendChild(el('h4', {}, ['Options']));
    bd.appendChild(el('label', {
      class: 'row'
    }, [myOnly, 'Only my classes']));
    bd.appendChild(el('div', {
      class: 'note'
    }, ['Untick to include other teachers’ classes taught in these rooms – only if you need them.']));
    bd.appendChild(el('div', {
      class: 'row'
    }, [el('a', {
      class: 'lk', onclick: listFields, title: 'Shows every data field GO 4 Schools offers on a seating plan page – useful to find where student notes are kept'
    }, ['List the data fields'])]));
    bd.appendChild(el('div', {
      class: 'row'
    }, [selInfo, el('span', {
      style: 'flex:1'
    }), goBtn]));
    bd.appendChild(el('div', {
      class: 'bar', style: 'margin:8px 0'
    }, [bar]));
    bd.appendChild(logBox);
    bd.appendChild(resBox);
    bd.appendChild(el('p', {
      class: 'note'
    }, ['Read-only: plans are opened in hidden frames and nothing is saved back to GO 4 Schools. The export contains personal student data — keep it on school storage.']));
    panel.appendChild(hdr);
    panel.appendChild(bd);
    document.body.appendChild(panel);
  }
  function roomChecks() {
    return Array.prototype.slice.call(roomsBox.querySelectorAll('input'));
  }
  function selectedPlans() {
    if (!state.list) return [];
    var rooms = {};
    roomChecks().forEach(function (c) {
      if (c.checked) rooms[c.value] = 1;
    });
    return state.list.plans.filter(function (p) {
      return rooms[p.room] && (!myOnly.checked || p.isMyGroup);
    });
  }
  function refreshCount() {
    var n = selectedPlans().length;
    selInfo.textContent = n + ' plan' + (n === 1 ? '' : 's') + ' selected';
    if (n) goBtn.removeAttribute('disabled');
    else goBtn.setAttribute('disabled', 'disabled');
  }
  function setRooms(mode) {
    var mine = {};
    if (state.list) state.list.plans.forEach(function (p) {
      if (p.isMyGroup) mine[p.room] = 1;
    });
    roomChecks().forEach(function (c) {
      c.checked = mode === 'all' ? true : mode === 'none' ? false : !!mine[c.value];
    });
    refreshCount();
  }
  function log(s) {
    logBox.style.display = 'block';
    logBox.textContent += s + '\n';
    logBox.scrollTop = logBox.scrollHeight;
  }
  async function init() {
    try {
      state.list = await loadPlanList();
      var counts = {};
      state.list.plans.forEach(function (p) {
        counts[p.room] = (counts[p.room] || 0) + 1;
      });
      Object.keys(counts).sort(natCmp).forEach(function (room) {
        var cb = el('input', {
          type: 'checkbox', value: room, onchange: refreshCount
        });
        roomsBox.appendChild(el('label', {
          title: room
        }, [cb, room + ' ', el('small', {}, ['(' + counts[room] + ')'])]));
      });
      statusLine.textContent = state.list.plans.length + ' seating plans · ' + state.list.groupsTotal + ' classes · ' + Object.keys(counts).length + ' rooms. Pick rooms, then Extract.';
      setRooms('mine');
    } catch (e) {
      statusLine.textContent = 'Could not read the seating plan list: ' + (e.message || e);
    }
  }
  // Diagnostics: open the first selected plan and list every field group and field (names only, no student data).
  async function listFields() {
    var p = selectedPlans()[0] || (state.list && state.list.plans[0]);
    if (!p) return;
    logBox.textContent = '';
    log('Data fields on the seating plan page for ' + p.group + ' (names only):');
    var r;
    try {
      r = await loadFrame(BASE + 'SeatingPlan.aspx?spid=' + encodeURIComponent(p.planId), function (w) {
        return w.s_dataset && w.s_dataset.m_keyFieldGroup ? true : null;
      });
      var ds = r.win.s_dataset, groups = [ds.m_keyFieldGroup].concat(ds.m_fieldGroups || []);
      for (var i = 0; i < groups.length; i++) {
        var g = groups[i];
        await onceLoaded(g, 'defs');
        var names = (g.m_fields || []).map(function (f) { return String(f.m_displayName || f.m_name); }).filter(function (n) { return n !== 'studentID'; });
        var picked = names.filter(function (n) { return NOTE_FIELD_RE.test(n) && !NOT_NOTE_RE.test(n.split(': ').pop()); });
        log('• ' + (g.m_displayName || g.m_name) + ' (' + names.length + ')' + (NOTE_GROUP_RE.test((g.m_displayName || '') + ' ' + (g.m_name || '')) || i === 0 ? ' – searched for notes' : ''));
        names.slice(0, 40).forEach(function (n) { log('    ' + (picked.indexOf(n) >= 0 ? '✓ ' : '  ') + n); });
        if (names.length > 40) log('    … and ' + (names.length - 40) + ' more');
      }
      log('✓ = read as notes. If your notes are in a field without a ✓, tell whoever maintains Seat Planner its name.');
    } catch (e) {
      log('Could not list the fields: ' + (e && e.message || e));
    } finally {
      if (r) killFrame(r.frame);
    }
  }
  async function start() {
    var sel = selectedPlans();
    if (!sel.length) return;
    goBtn.setAttribute('disabled', 'disabled');
    roomChecks().forEach(function (c) {
      c.disabled = true;
    });
    logBox.textContent = '';
    resBox.innerHTML = '';
    var t0 = Date.now();
    log('Extracting ' + sel.length + ' plans…');
    state.data = await run(sel, state.list.layouts, log, function (d, n) {
      bar.style.width = (100 * d / n) + '%';
      selInfo.textContent = d + ' / ' + n + ' done';
    });
    window.__g4sSPX.data = state.data;
    var d = state.data, secs = Math.round((Date.now() - t0) / 1000);
    log('Finished in ' + secs + 's.');
    var stamp = today();
    resBox.appendChild(el('div', {
      class: 'sum'
    }, [ el('b', {}, [d.plans.length + ' plans, ' + Object.keys(d.rooms).length + ' rooms, ' + d.meta.studentCount + ' students']), el('div', {
      class: 'note'
    }, [d.meta.errors.length ? d.meta.errors.length + ' plan(s) failed — see log.' : 'No errors.']), el('div', {
      class: 'note'
    }, [(function () {
      var nf = d.meta.studentFields.filter(function (k) { return /^Note: /.test(k); });
      var withText = 0;
      Object.keys(d.students).forEach(function (id) {
        var r = d.students[id];
        if (nf.some(function (k) { return r[k] != null && String(r[k]).trim() !== ''; })) withText++;
      });
      return nf.length ? 'Seating codes looked for in: ' + nf.map(function (k) { return k.slice(6); }).join(', ') + ' and Educational needs (' + withText + ' students have notes).' : 'No notes field was found – seating codes are only looked for in Educational needs. Use “List the data fields” to see what GO 4 Schools offers here.';
    })()]) ]));
    var sendBtn = el('button', {
      class: 'pri', onclick: function () {
        sendToPlanner(d, sendBtn);
      }
    }, ['Send to Seat Planner']);
    resBox.appendChild(el('div', {
      class: 'row', style: 'margin-top:8px'
    }, [sendBtn].concat([ el('button', {
      class: 'sec', onclick: function () {
        download('seating-plans-' + stamp + '.json', JSON.stringify(d, null, 1), 'application/json');
      }
    }, ['Download JSON']), el('button', {
      class: 'sec', onclick: function () {
        download('seating-plans-' + stamp + '.csv', placementsCSV(d), 'text/csv');
      }
    }, ['Seats CSV']), el('button', {
      class: 'sec', onclick: function () {
        download('room-layouts-' + stamp + '.csv', layoutsCSV(d), 'text/csv');
      }
    }, ['Layouts CSV']) ])));
    resBox.appendChild(el('p', {
      class: 'note'
    }, ['Send to Seat Planner opens the planner in a new tab with these classes ready to import. Download JSON keeps a copy instead – it contains personal data, so store it on school storage only.']));
    roomChecks().forEach(function (c) {
      c.disabled = false;
    });
    refreshCount();
  }
  function sendToPlanner(d, btn) {
    var id = 'sp' + Date.now() + Math.random().toString(36).slice(2), done = false;
    btn.textContent = 'Sending…';
    btn.setAttribute('disabled', 'disabled');
    function finish(text, err) {
      done = true;
      window.removeEventListener('message', onMsg);
      btn.textContent = text;
      btn.removeAttribute('disabled');
      if (err) alert(err);
    }
    var heard = false;
    function onMsg(e) {
      if (e.source !== window || !e.data || e.data.source !== 'seatplanner-bridge' || e.data.id !== id) return;
      if (e.data.type === 'received') {
        heard = true;
        btn.textContent = 'Opening Seat Planner…';
      } else if (e.data.type === 'sent') {
        finish('Sent ✓ – send again');
        log('Sent to Seat Planner – it opened in a new tab.');
      } else if (e.data.type === 'error') {
        finish('Send to Seat Planner', 'Seat Planner could not be opened: ' + e.data.message + ' Use Download JSON instead.');
      }
    }
    window.addEventListener('message', onMsg);
    window.postMessage({ source: 'seatplanner-extractor', type: 'send', id: id, version: VERSION, data: d }, location.origin);
    setTimeout(function () {
      if (!done && !heard) finish('Send to Seat Planner', 'The Seat Planner extension did not answer. Reload this page and click the Seat Planner button again, or use Download JSON.');
    }, 5000);
    setTimeout(function () {
      if (!done) finish('Send to Seat Planner', 'Seat Planner took too long to open. Check the new tab, or use Download JSON.');
    }, 90000);
  }
  window.__g4sSPX = {
    version: VERSION, loadPlanList: loadPlanList, extractPlan: extractPlan, run: run, placementsCSV: placementsCSV, layoutsCSV: layoutsCSV, download: download
  };
  build();
  window.__g4sSPX.panel = panel;
  init();
})();
