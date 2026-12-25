"""Mock GO 4 Schools for testing the Seat Planner extension and extractor.

    python server.py --export path\\to\\seating-plans-YYYY-MM-DD.json [--notes notes.json] [--port 8790]

--notes (optional) adds a "Notes" field to every student, for testing seating codes. It is a JSON
object mapping a student's "First Last" name (or GO 4 Schools student id) to the note text, e.g.
    { "Ava Smith": "Seat away from [Leo Jones]. Should be sat near the front." }

Serves, on http://localhost:8790/ :
    /                                   a home page (title mimics GO 4 Schools)
    /schools/SeatingPlansByGroup.aspx   mocked class/plan list   } built by mock.js from the export
    /schools/SeatingPlan.aspx?spid=N    mocked seating plan page }
    /schools/Timetable.aspx             mocked timetable: links to registers        } register-mock.js,
    /schools/Attendance.aspx?grpid=&ttclid=  mocked register (s_attendanceManager)  } made-up marks
    /extractor.js                       the extension's extractor, for running it without the extension
    /selftest                           runs the extractor against the mock and compares it with the export
The export contains real student data: only run this on your own machine.
"""
import argparse, http.server, os, functools

HERE = os.path.dirname(os.path.abspath(__file__))
EXT = os.path.abspath(os.path.join(HERE, "..", ".."))
PAGE = """<!doctype html><html><head><meta charset="utf-8"><title>GO 4 Schools : 2027 : Mock School</title>
<style>body{font:15px/1.5 system-ui,sans-serif;margin:40px;max-width:760px}code{background:#eee;padding:1px 4px}</style></head>
<body><h1>Mock GO 4 Schools</h1>
<p>For testing the Seat Planner extension. Data comes from <code>%s</code>.</p>
<ol><li>With the extension: switch on <b>Testing mode</b> in its options, then click the Seat Planner toolbar button on this page.</li>
<li>Without the extension: <button id="run">Run the extractor here</button> (Send to Seat Planner needs the extension; Download JSON works).</li>
<li>Lesson start: open <a href="/schools/Timetable.aspx?tt_t=1&uid=77&hptkn=true">My timetable</a>, open a lesson&#39;s register, then click the toolbar button.</li></ol>
<script src="/mock/home.js"></script></body></html>"""
SELFTEST = """<!doctype html><html><head><meta charset="utf-8"><title>GO 4 Schools : 2027 : Mock School</title></head>
<body><h1>Extractor self-test</h1><pre id="out"></pre><script src="/mock/selftest.js"></script></body></html>"""
HOME_JS = "document.getElementById('run').onclick=function(){var s=document.createElement('script');s.src='/extractor.js';document.body.appendChild(s);};"
INNER = """<!doctype html><html><head><meta charset="utf-8"><title>GO 4 Schools : 2027 : Mock School</title></head>
<body><p>Mock GO 4 Schools page.</p><script src="/mock/mock.js"></script></body></html>"""


REGISTER = """<!doctype html><html><head><meta charset="utf-8"><title>GO 4 Schools : 2027 : Mock School</title>
<style>body{font:15px/1.5 system-ui,sans-serif;margin:30px}td,th{padding:2px 8px;border-bottom:1px solid #ddd}</style></head>
<body><p>Loading…</p><script src="/mock/register.js"></script></body></html>"""


class Handler(http.server.BaseHTTPRequestHandler):
    export = None
    notes = None

    def send(self, body, ctype, code=200):
        data = body.encode("utf-8") if isinstance(body, str) else body
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        path = self.path.split("?")[0]
        if path in ("/", "/index.html"):
            return self.send(PAGE % os.path.basename(self.export), "text/html; charset=utf-8")
        if path.lower() in ("/schools/seatingplansbygroup.aspx", "/schools/seatingplan.aspx"):
            return self.send(INNER, "text/html; charset=utf-8")
        if path.lower() == "/schools/timetable.aspx":
            return self.send(self.timetable(), "text/html; charset=utf-8")
        if path.lower() == "/schools/attendance.aspx":
            return self.send(REGISTER, "text/html; charset=utf-8")
        if path == "/mock/register.js":
            return self.send(open(os.path.join(HERE, "register-mock.js"), "rb").read(), "text/javascript")
        if path == "/lesson/register-reader.js":
            return self.send(open(os.path.join(EXT, "lesson", "register-reader.js"), "rb").read(), "text/javascript")
        if path == "/selftest":
            return self.send(SELFTEST, "text/html; charset=utf-8")
        if path == "/mock/selftest.js":
            return self.send(open(os.path.join(HERE, "selftest.js"), "rb").read(), "text/javascript")
        if path == "/mock/mock.js":
            return self.send(open(os.path.join(HERE, "mock.js"), "rb").read(), "text/javascript")
        if path == "/mock/home.js":
            return self.send(HOME_JS, "text/javascript")
        if path == "/mock/notes.json":
            return self.send(open(self.notes, "rb").read() if self.notes else b"{}", "application/json")
        if path == "/mock/export.json":
            return self.send(open(self.export, "rb").read(), "application/json")
        if path == "/extractor.js":
            return self.send(open(os.path.join(EXT, "extractor.js"), "rb").read(), "text/javascript")
        self.send("Not found", "text/plain", 404)

    def timetable(self):
        """This week's lessons (as server HTML, like the real page): each group's three weekly lessons."""
        import json, html
        D = json.load(open(self.export, encoding="utf-8"))
        groups = {}
        for p in D["plans"]:
            groups.setdefault(str(p["groupId"]), p["group"])
        # each lesson in a box like the real timetable: time, subject and group links, the room as plain text, then icons.
        # Lesson 7003 of each group is in room "B7", the others in "B6" (a group taught in two rooms).
        rows = "".join(('<div class="tt_margin"><div class="tt_time"><span class="left">11:30</span><span class="right">12:30</span></div>'
                        '<div class="tt_text"><a href="/schools/Subject.aspx?grpid=%s&amp;ttclid=%d">Sc</a></div>'
                        '<div class="tt_text"><a href="/schools/Group.aspx?grpid=%s&amp;ttclid=%d">%s</a></div><div class="tt_text">%s</div>'
                        '<div class="tt_icons"><a href="/schools/Attendance.aspx?ttclid=%d&amp;grpid=%s&amp;ttsbl=true">register</a></div></div>')
                       % (g, tt, g, tt, html.escape(n), "B7" if tt == 7003 else "B6", tt, g)
                       for g, n in list(groups.items())[:8] for tt in (7001, 7002, 7003))
        return "<!doctype html><html><head><meta charset=\"utf-8\"><title>GO 4 Schools : 2027 : Mock School</title></head><body><h2>My timetable</h2>%s</body></html>" % rows

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--export", required=True, help="seating-plans-*.json exported by the extractor")
    ap.add_argument("--notes", help="optional JSON of student notes, for testing seating codes")
    ap.add_argument("--port", type=int, default=8790)
    a = ap.parse_args()
    Handler.export = os.path.abspath(a.export)
    Handler.notes = os.path.abspath(a.notes) if a.notes else None
    print("Mock GO 4 Schools on http://localhost:%d/  (Ctrl+C to stop)" % a.port)
    http.server.ThreadingHTTPServer(("127.0.0.1", a.port), Handler).serve_forever()
