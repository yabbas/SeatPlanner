# Testing the Seat Planner extension

There are four levels of testing. Start at the top: each one needs a bit more set up than the last.

## 1. Load the extension (2 minutes)

1. Run `.\sync-planner.ps1` in the `extension` folder. It copies the planner in from `wwwroot`. Run it again after every change to `wwwroot`.
2. Open `edge://extensions` (or `chrome://extensions`) and switch on **Developer mode**.
3. Click **Load unpacked** and choose the `extension` folder (the one with `manifest.json`).
   Its ID should be `gaelieoolinebppjgmleijbjomnbblnf`. The fixed `key` in the manifest keeps it the
   same, so your saved classes survive moving the folder.
4. Pin the green **SP** button: click the puzzle-piece icon, then the pin next to *Seat Planner*.
5. Click **SP → Open Seat Planner**. The planner opens from inside the extension: the address starts with
   `chrome-extension://` (`extension://` in Edge). It has no links to a main site.

After you change any file, press **↻ reload** on the extension's card, then reload any GO 4 Schools tab.
Errors show on the card as an **Errors** button. The background's console is under **service worker**.
To inspect the popup, right-click the **SP** button and choose **Inspect**.

## 2. The mock GO 4 Schools (no login, no real school data needed)

`mock-g4s/server.py` rebuilds the GO 4 Schools pages the extension reads, from an export made
earlier (with the extension's *Download JSON*, or the old bookmarklet).

```
python extension\test\mock-g4s\server.py --export wwwroot\data\seating-plans-2026-12-08.json [--notes notes.json]
```

`--notes` adds a *Notes* field so you can test seating codes. It takes a JSON object that maps
`"First Last"` to the note, e.g. `{ "Ava Smith": "Seat away from [Leo Jones]. Should be sat near the front." }`.
Keep that file outside the project: it names real students.

* **Self-test:** open <http://localhost:8790/selftest>. It should say
  `RESULT: PASSED – the extractor reproduces the export exactly`.
* **Full test:**
  1. In the extension's options, tick **Testing mode** and allow `localhost`.
  2. Open <http://localhost:8790/> and click **SP → Get classes from this page**.
  3. Press **Extract**, then **Send to Seat Planner**. Seat Planner opens (or comes to the front, if
     it's already open) with the classes ticked.
  4. Press **Import**.
  5. With `--notes`, open the **Constraints** tab for that class. The codes appear under *From the
     students' notes*.

| Check | Expected |
| --- | --- |
| **SP** on a page that isn't GO 4 Schools | *Get classes* is greyed out; *Open Seat Planner* works |
| Run *Get classes* twice | The panel just comes back; you don't get a second one |
| Send while Seat Planner is already open | The same tab comes to the front with the new classes – no second tab |
| Send twice in a row | Each send imports once (the hand-off token is single-use) |
| The panel after extracting | Says which fields were searched for seating codes |
| *List the data fields* in the panel | Lists every field group and field name (no student data); note fields are ticked |
| Popup → *Check a note* | Type `Seat away from [A B]. Seat by the window.` – one code, one "Not understood" |
| Options → *A Seat Planner website* + `http://localhost:1180/` (Rebex running) | Send opens the website instead and imports there |
| Remove and re-add the extension | The classes are gone. Restore them from a backup (*Help → Restore from a backup*) |

## Lesson start (register check)

**On the mock:**
1. Start the mock server as above.
2. Open <http://localhost:8790/>, then **My timetable**, then any lesson's **register**.
3. Click **SP → Lesson start**. A new tab opens with the room. It uses the class from Seat Planner if you've imported it; otherwise it falls back to register order.

The mock invents marks: the first student (by ID) is absent all day, the second was in this morning, the third missed the last lesson, and the fourth is often late.

| Check | Expected |
| --- | --- |
| Click a student | Marked here (✓) |
| Click again / right-click / long-press | Menu: Late (minutes filled in), Absent (N), other codes, Sitting elsewhere, Clear |
| Mark the second student absent | Red alert: was in earlier today but isn't here |
| Show sensitive info / press S | PP, SEND, EAL, medical, notes, detention and behaviour appear with a red banner, then hide after 30 s or when you switch window |
| Projector-safe / press P | Names and marks only |
| Fill in the GO 4 Schools register | On the mock, the form fills in and says "unsaved changes". Nothing is saved until you press Save |

**On real GO 4 Schools:**
1. Open the register **from the lesson in your timetable** (the attendance icon). Lesson start only fills in a register opened that way; a register opened by date can include other teachers' lessons.
2. Take the register in Lesson start and press **Fill in the GO 4 Schools register**. The marks go in through GO 4 Schools' own functions, which also apply its rules, such as which codes you're allowed to enter.
3. Go back to the register and check it. **Nothing is saved until you press Save.** To abandon the marks, reload the register without saving.

The first few times, compare the filled-in register with your Lesson start screen before saving. If something looks wrong, click **SP**, then **Describe this register** in the popup's footer. It copies how the page is built (field names, types and counts, no student data) for whoever maintains the extension.

## 3. Real GO 4 Schools (read-only)

The extension only *reads*: it opens each seating plan in a hidden frame, exactly as you would by
clicking through. Nothing is saved back.

1. Log in to GO 4 Schools in the same browser profile. Click **SP → Get classes from this page**.
   Try one room first.
2. **Find where your notes live.** Press **List the data fields**.
   * If the field your staff write in is listed with a ✓, codes in it will be read.
   * If it's listed without a ✓, note its exact name: the extractor's `NOTE_FIELD_RE` needs that name added.
   * If it isn't listed at all, GO 4 Schools doesn't put it on the seating plan page. GO 4 Schools
     quick-note *text* may not be there: only the "has a quick note" yes/no flags appeared in the
     exports so far. Then write the codes in a field that is listed, or one your MIS sends to GO 4
     Schools.
3. Put a test code on one student, e.g. `Seat away from [<classmate>]. Should be sat near the front.`
   Re-extract, send, and check the Constraints tab.
4. Compare a class with GO 4 Schools: room shape, seat numbers, *Current plan (from data)*, and a few students' data.

## 4. Before release

* `.\build.ps1` makes `dist\seat-planner-extension-<version>.zip` with the planner built in. Add
  `-PlannerUrl https://…` to also allow a website, or `-Target hosted` to send to the website by
  default.
* Load the zip's contents unpacked once more and repeat step 3.
* Publish it as *unlisted* on the Chrome Web Store and Edge Add-ons, or have IT force-install it
  (`ExtensionInstallForcelist`). The store listing needs a privacy policy link: one small static page
  is enough, and it never sees student data.

**Behaviour (on request):** in Lesson start, press **Load behaviour**. For each student on the register it reads their behaviour events from GO 4 Schools (about half a second for a class), using your own GO 4 Schools sign-in. It shows positive and negative events from today on each seat, and lists repeated negative events in this class over the last two weeks under *Know this lesson*. Behaviour notes only show with **Show sensitive info** on, and the projector view never shows behaviour. Home notes and the names of other students involved aren't read into Lesson start. Nothing is sent anywhere except GO 4 Schools.
