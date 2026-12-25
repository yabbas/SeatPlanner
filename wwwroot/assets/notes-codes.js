/* Seat Planner \u2013 seating codes written in student notes (e.g. in GO 4 Schools).
   SLT or SENCo write short, regular phrases in a student's notes; Seat Planner turns them into
   constraints whenever the class is imported, so needs are recorded once, centrally.

     Seat away from [Madison Lee, Charlotte Timbers]. Should be sat near the front.

   Names go in square brackets, separated by commas, written as they appear in GO 4 Schools.
   Everything else in the notes is left alone. Used by the planner and by the extension's popup. */
(function () {
  "use strict";

  // what can be written \u2013 also drives the reference list in the planner and the extension popup
  var REFERENCE = [
    { type: "apart", label: "Keep apart from named students", examples: ["Seat away from [Madison Lee, Charlotte Timbers]", "Not next to [Ryan Patel]", "Keep apart from [Ellie Shaw]"] },
    { type: "together", label: "Sit with a named student", examples: ["Seat with [Amira Khan]", "Sit next to [Tom Price] (buddy)"] },
    { type: "front", label: "At the front", examples: ["Seat near the front", "Should be sat at the front"] },
    { type: "back", label: "At the back", examples: ["Seat at the back"] },
    { type: "teacher", label: "Near the teacher's desk", examples: ["Seat near the teacher", "Sit close to the teacher's desk"] },
    { type: "door", label: "Near the door", examples: ["Seat near the door", "Sit near the exit"] },
    { type: "edge", label: "End of a row / aisle", examples: ["Seat on the end of a row", "Needs an aisle seat"] },
    { type: "alone", label: "On their own (no partner)", examples: ["Seat on their own", "Sit alone"] },
    { type: "lefty", label: "Left-handed (left of a pair)", examples: ["Left-handed"] }
  ];

  var SEAT_WORD = /\b(seat|seats|seated|seating|sit|sits|sitting|sat|place|placed|position|positioned|desk)\b/i;
  var PAIR = [
    // "not next to" etc. must be tried before "next to"
    { type: "apart", re: /\b(?:do\s*n[o']t|don[\u2019']t|never|must\s+not|should\s+not|shouldn[\u2019']t)\s+(?:be\s+)?(?:seat(?:ed)?|sit|sat|place(?:d)?|put)\s+(?:\w+\s+)?(?:with|next\s+to|near|beside|by)\s*\[([^\]]*)\]/gi },
    { type: "apart", re: /\b(?:away|apart)\s+from\s*\[([^\]]*)\]/gi },
    { type: "apart", re: /\bnot\s+(?:next\s+to|near|with|beside|by)\s*\[([^\]]*)\]/gi },
    { type: "apart", re: /\bseparate(?:d)?\s+from\s*\[([^\]]*)\]/gi },
    { type: "together", re: /\b(?:seat(?:ed)?|sit|sat|place(?:d)?|pair(?:ed)?|put)\s+(?:\w+\s+)?(?:with|next\s+to|beside|alongside)\s*\[([^\]]*)\]/gi }
  ];
  var PLACE = [
    { type: "front", re: /\b(?:near|at|towards?|to|in)\s+(?:the\s+)?front\b/i },
    { type: "back", re: /\b(?:near|at|towards?|to|in)\s+(?:the\s+)?back\b(?!\s+(?:pain|problem|injur))/i },
    { type: "teacher", re: /\b(?:near|close\s+to|next\s+to|by)\s+(?:the\s+|my\s+)?(?:teacher|teacher[\u2019']?s(?:\s+desk)?|staff\s+desk)\b/i },
    { type: "door", re: /\b(?:near|close\s+to|next\s+to|by)\s+(?:the\s+|a\s+)?(?:door|exit)\b/i },
    { type: "edge", re: /\b(?:aisle\s+seat|end\s+of\s+(?:a\s+|the\s+)?row|on\s+the\s+end|on\s+an?\s+aisle)\b/i },
    { type: "alone", re: /\b(?:on\s+(?:their|his|her)\s+own|alone|by\s+(?:themselves|himself|herself)|without\s+a\s+partner|no\s+partner|own\s+desk|single\s+desk)\b/i }
  ];
  var LEFTY = /\bleft[\s-]?handed\b/i;

  // Split into sentences (newline, ; or a full stop followed by a space), ignoring separators inside [ ].
  function sentences(text) {
    var out = [], cur = "", depth = 0;
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      if (ch === "[") depth++;
      if (ch === "]") depth = Math.max(0, depth - 1);
      if (!depth && (ch === "\n" || ch === ";" || (ch === "." && /\s|$/.test(text.charAt(i + 1) || "")))) { if (cur.trim()) out.push(cur.trim()); cur = ""; continue; }
      cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }
  function splitNames(s) {
    return s.split(/\s*(?:,|;|\/|&|\band\b)\s*/i).map(function (n) { return n.replace(/\s+/g, " ").trim(); }).filter(Boolean);
  }

  // Short form on one line: "Seating: front, aisle, away from [A, B], with [C]"
  var SHORT_PAIR = [
    { type: "apart", re: /^(?:away\s+from|apart\s+from|not\s+(?:next\s+to|near|with|beside)|separate(?:d)?\s+from)\s*\[([^\]]*)\]$/i },
    { type: "together", re: /^(?:with|next\s+to|beside|alongside)\s*\[([^\]]*)\]$/i }
  ];
  var SHORT_PLACE = [
    { type: "front", re: /^(?:the\s+)?front(?:\s+row)?$/i }, { type: "back", re: /^(?:the\s+)?back(?:\s+row)?$/i },
    { type: "teacher", re: /^(?:near\s+)?(?:the\s+)?teacher(?:'?s\s+desk)?$/i }, { type: "door", re: /^(?:near\s+)?(?:the\s+)?(?:door|exit)$/i },
    { type: "edge", re: /^(?:aisle|end\s+of\s+(?:a\s+)?row|aisle\s+seat)$/i }, { type: "alone", re: /^(?:alone|on\s+(?:their|his|her)\s+own|own\s+desk)$/i },
    { type: "lefty", re: /^left[\s-]?handed$/i }
  ];
  function splitParts(s) { // split on , ; outside [ ]
    var out = [], cur = "", depth = 0;
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i);
      if (ch === "[") depth++;
      if (ch === "]") depth = Math.max(0, depth - 1);
      if (!depth && (ch === "," || ch === ";")) { if (cur.trim()) out.push(cur.trim()); cur = ""; continue; }
      cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }
  function parseShort(body, codes, unknown) {
    splitParts(body.replace(/\.\s*$/, "")).forEach(function (part) {
      var p = part.replace(/\.$/, "").trim(), hit = false;
      SHORT_PAIR.forEach(function (sp) { var m = !hit && sp.re.exec(p); if (m) { var l = splitNames(m[1]); if (l.length) { codes.push({ type: sp.type, names: l, source: p }); hit = true; } } });
      SHORT_PLACE.forEach(function (sp) { if (!hit && sp.re.test(p)) { codes.push({ type: sp.type, source: p }); hit = true; } });
      if (!hit) unknown.push(p);
    });
  }

  // text -> { codes: [{ type, names?, source }], unknown: [sentence] }
  function parse(text) {
    var codes = [], unknown = [];
    if (!text) return { codes: codes, unknown: unknown };
    text = String(text).replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\r/g, "");
    // lines in the short form are read separately
    // ("Seating: …" runs to the end of its sentence; anything after that is read normally)
    text = text.split("\n").map(function (line) {
      var m = /^\s*(?:seating|sp)\s*:\s*(.*)$/i.exec(line);
      if (!m) return line;
      var depth = 0, end = m[1].length;
      for (var i = 0; i < m[1].length; i++) {
        var ch = m[1].charAt(i);
        if (ch === "[") depth++;
        if (ch === "]") depth = Math.max(0, depth - 1);
        if (!depth && ch === "." && /\s|$/.test(m[1].charAt(i + 1) || "")) { end = i; break; }
      }
      parseShort(m[1].slice(0, end), codes, unknown);
      return m[1].slice(end + 1);
    }).join("\n");
    sentences(text).forEach(function (sent) {
      var rest = sent, found = 0, hadBracket = /\[[^\]]*\]/.test(sent);
      PAIR.forEach(function (p) {
        rest = rest.replace(p.re, function (m, names) {
          var list = splitNames(names);
          if (list.length) { codes.push({ type: p.type, names: list, source: m.trim() }); found++; }
          return " ";
        });
      });
      var seatContext = SEAT_WORD.test(sent) || /^(seating|sp)\s*:/i.test(sent);
      if (seatContext) PLACE.forEach(function (p) {
        var m = p.re.exec(rest);
        if (m) { codes.push({ type: p.type, source: m[0].trim() }); found++; rest = rest.replace(m[0], " "); }
      });
      if (LEFTY.test(sent)) { codes.push({ type: "lefty", source: "Left-handed" }); found++; }
      if (!found && (/\[[^\]]*\]/.test(rest) || /^(seat|seating|sit)\b/i.test(sent))) unknown.push(sent);
      else if (found && /\[[^\]]*\]/.test(rest) && hadBracket) unknown.push(sent);
    });
    return { codes: codes, unknown: unknown };
  }

  // ---------------------------------------------------------------- matching names to students
  function norm(s) {
    return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/['\u2019`.]/g, "").replace(/[^a-z]+/g, " ").trim();
  }
  // all the ways a student's name might be written: "Robert (Bob) Sample" -> robert bob sample, robert sample, bob sample
  function nameKeys(name) {
    var keys = {}, paren = /\(([^)]+)\)/.exec(name || ""), plain = String(name || "").replace(/\([^)]*\)/g, " ");
    var full = norm(name), base = norm(plain), parts = base.split(" ");
    if (full) keys[full] = 1;
    if (base) keys[base] = 1;
    if (parts.length > 1) keys[parts[0] + " " + parts[parts.length - 1]] = 1;
    if (paren && parts.length) keys[norm(paren[1]) + " " + parts[parts.length - 1]] = 1;
    return Object.keys(keys);
  }
  function index(students) {
    var ix = {};
    students.forEach(function (s) { nameKeys(s.name).forEach(function (k) { (ix[k] = ix[k] || []).push(s.id); }); });
    return ix;
  }
  // -> { id } | { ambiguous: [ids] } | null
  function lookup(ix, name) {
    var k = norm(name), hit = ix[k];
    if (!hit) { var p = k.split(" "); if (p.length > 2) hit = ix[p[0] + " " + p[p.length - 1]]; }
    if (!hit) return null;
    var uniq = hit.filter(function (x, i) { return hit.indexOf(x) === i; });
    return uniq.length === 1 ? { id: uniq[0] } : { ambiguous: uniq };
  }

  // Constraints for one class from its students' notes.
  // textOf(s) gives the note text. Returns { cons: [...], warnings: [{ student, text }], names: [{ student, name, found }] }
  function constraintsFor(students, textOf) {
    var ix = index(students), cons = [], seen = {}, warnings = [], mentions = [];
    students.forEach(function (s) {
      var r = parse(textOf(s));
      r.unknown.forEach(function (u) { warnings.push({ student: s.id, text: "Not understood: \u201c" + u + "\u201d" }); });
      r.codes.forEach(function (c) {
        if (c.type === "lefty") return;
        if (!c.names) {
          var k1 = c.type + "|" + s.id;
          if (!seen[k1]) { seen[k1] = 1; cons.push({ type: c.type, a: s.id, note: true, key: k1, source: c.source }); }
          return;
        }
        c.names.forEach(function (n) {
          var hit = lookup(ix, n);
          mentions.push({ student: s.id, name: n, found: !!(hit && hit.id) });
          if (!hit) return;
          if (hit.ambiguous) { warnings.push({ student: s.id, text: "\u201c" + n + "\u201d matches more than one student in this class \u2013 add their middle name or check the spelling." }); return; }
          if (hit.id === s.id) return;
          var pair = [s.id, hit.id].sort(), k2 = c.type + "|" + pair[0] + "|" + pair[1];
          if (!seen[k2]) { seen[k2] = 1; cons.push({ type: c.type, a: s.id, b: hit.id, note: true, key: k2, source: c.source }); }
        });
      });
    });
    return { cons: cons, warnings: warnings, mentions: mentions };
  }
  function isLefty(text) { return parse(text).codes.some(function (c) { return c.type === "lefty"; }); }

  // ---------------------------------------------------------------- the reference list (planner + extension popup)
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function referenceHtml() {
    return '<table class="codes"><thead><tr><th>To get</th><th>Write, for example</th></tr></thead><tbody>' + REFERENCE.map(function (r) {
      return "<tr><td>" + esc(r.label) + "</td><td>" + r.examples.map(function (x) { return '<code class="ex" title="Click to copy">' + esc(x) + "</code>"; }).join(" ") + "</td></tr>";
    }).join("") + "</tbody></table>" +
      '<p class="hint">Short form, on one line: <code class="ex">Seating: front, aisle, away from [Madison Lee, Charlotte Timbers]</code></p>';
  }
  var TYPE_TEXT = { apart: "Keep apart from", together: "Sit with", front: "At the front", back: "At the back", teacher: "Near the teacher's desk", door: "Near the door", edge: "End of a row / aisle", alone: "On their own", lefty: "Left-handed" };
  function describe(code) { return TYPE_TEXT[code.type] + (code.names ? " " + code.names.join(", ") : ""); }

  window.SeatNotes = { REFERENCE: REFERENCE, parse: parse, constraintsFor: constraintsFor, isLefty: isLefty, nameKeys: nameKeys, norm: norm, referenceHtml: referenceHtml, describe: describe };
})();
