# Publishing Seat Planner privately – submission pack

Everything the Chrome Web Store and Edge Add-ons ask for is in this folder:

| File | Used for |
| --- | --- |
| `seat-planner-extension-1.2.0.zip` | the package to upload (store build: no development key, no testing or "any website" permissions) |
| `images\icon-128x128.png` | Chrome store icon |
| `images\logo-300x300.png` | Edge store logo |
| `images\small-promo-tile-440x280.png` | small promo tile (both stores) |
| `images\screenshot-*-1280x800.png` | screenshots. They show an invented class: no real students. Chrome takes at most 5: use 1, 5, 6, 2, 4 in that order. Edge takes all 6 |
| `sample-class-8B-Science.csv` | invented class for the reviewers to test with |
| `privacy-policy.html` | the privacy policy (also at `wwwroot\privacy.html`) |

**Privacy policy URL:** https://claude.ai/artifact/NGijq7Hpkx2NEU8B76idbd
It is private until you share it. Open it, choose **Share**, then **anyone with the link** (public).
If you host the website, you can use `https://<your site>/privacy.html` instead.

To make a new package after changes: `extension\build.ps1 -Version 1.2.1` (the version must go up for each upload), then copy it from `extension\dist`.

---

## Which store, and what "private" means

| | Chrome Web Store | Edge Add-ons |
| --- | --- | --- |
| Cost | US$5 once | free |
| Private option | **Private**: only your Google Workspace domain, or named "trusted testers". **Unlisted**: anyone with the link | **Hidden**: only people with the link |
| Review | usually 1–3 days | up to 7 working days |
| Force-install for staff | Google Admin console, or Chrome policy | Intune / Group Policy (Edge policy) |

* If your school uses **Google Workspace**, publish to Chrome from a **school** account. Then *Private* means "only people at this school".
* From a personal account, *Private* only lets in the testers you name. For a whole school, use *Unlisted*.
* If your school runs **Edge on Microsoft 365 / Intune**, Edge *Hidden* plus an Intune policy is the simplest route.
* Doing both is fine: same zip, same text.

---

## A. Chrome Web Store (≈ 30 minutes, plus review)

1. **Turn on 2-Step Verification** on the Google account you'll publish with. Publishing requires it.
2. **Register:** go to https://chrome.google.com/webstore/devconsole, accept the developer agreement and pay the US$5 fee.
   * Fill in the account page: publisher name (e.g. *Seat Planner* or your school's name) and a contact email (it is shown to users).
   * Verify the email.
   * **Trader status (EU):** choose *non-trader* unless you sell it.
3. **New item:** click **+ New item** and upload `seat-planner-extension-1.2.0.zip`.
4. **Store listing tab:**
   * Description: paste [Detailed description](#detailed-description) below.
   * Category: *Education* (if it isn't offered: *Productivity → Tools*). Language: *English (United Kingdom)*.
   * Store icon: `images\icon-128x128.png`.
   * Screenshots, in this order: `screenshot-1-plan`, `screenshot-5-lesson-start`, `screenshot-6-projector-safe`, `screenshot-2-constraints`, `screenshot-4-popup` (Chrome allows 5). Small promo tile: `images\small-promo-tile-440x280.png`.
   * Homepage / support URL: optional. Leave blank or use your school site.
5. **Privacy tab:** paste from [Privacy answers](#privacy-answers): single purpose, a justification for each permission, *remote code: No*, the data usage boxes and the privacy policy URL.
6. **Test instructions tab** (if shown): paste [Notes for the reviewer](#notes-for-the-reviewer).
7. **Distribution tab:**
   * Payments: free.
   * Visibility: **Private**, then either:
     * **your domain**, if you're on a school Workspace account; or
     * **trusted testers**: add their Google account emails on the **Account** page.

     Use **Unlisted** for anyone-with-the-link.
   * Regions: United Kingdom, or all.
8. Press **Submit for review**. Once it's approved, it publishes automatically (or untick that and publish yourself).
9. Note the **item ID** (32 letters) from the dashboard. IT needs it, below.

## B. Edge Add-ons (≈ 30 minutes, plus review)

1. Go to https://partner.microsoft.com/dashboard/microsoftedge and sign in with a Microsoft account (school or personal).
   * Register as a developer: **Individual** is fastest; **Company** needs verification.
   * Fill in the contact details.
2. **Create new extension.** Upload `seat-planner-extension-1.2.0.zip`.
3. **Availability:** **Hidden**. Markets: all, or United Kingdom.
4. **Properties:**
   * Category: *Education* (or *Productivity*).
   * Privacy policy: *Yes*, with the URL above.
   * Website / support: optional.
   * Mature content: *No*.
5. **Store listings → English (UK):**
   * Description: [Detailed description](#detailed-description).
   * Short description: the [Summary](#summary).
   * Logo: `images\logo-300x300.png`. Small promotional tile: `images\small-promo-tile-440x280.png`.
   * Screenshots: all six `screenshot-*` files.
   * Search terms: *seating plan, seating chart, classroom, teacher, register, GO 4 Schools*.
6. **Submit**, with **Notes for certification:** [Notes for the reviewer](#notes-for-the-reviewer).
7. Once it's published, copy the **Extension ID** and the store link from the dashboard. Only people with the link can find it.

## C. Getting it to staff

* **Teachers install it themselves:** send them the store link. They click *Add to Chrome* / *Get*, then pin the green SP button.
* **IT installs it for them, pinned.** Give IT the ID from A9 or B7. They add a policy:
  * **Edge (Intune / Group Policy):** *ExtensionSettings*:
    `{"<id>": {"installation_mode": "force_installed", "update_url": "https://edge.microsoft.com/extensionwebstorebase/v1/crx", "toolbar_state": "force_shown"}}`
  * **Chrome (Google Admin console):** Devices → Chrome → Apps & extensions → Users & browsers. Add it by ID, then set it to *Force install + pin to browser toolbar*.
  * **Chrome (Group Policy / Intune):** *ExtensionSettings*:
    `{"<id>": {"installation_mode": "force_installed", "update_url": "https://clients2.google.com/service/update2/crx", "toolbar_pin": "force_pinned"}}`
* **Warn staff that removal deletes their classes.** If they are later moved out of the policy, or uninstall it, their classes are deleted. They should use *Help → Back up all data* now and then.
* **The new ID means a fresh start.** The store version has a new ID, so classes saved in the test (unpacked) copy don't carry over. Back up there, then *Help → Restore from a backup* in the store version.

## Updating later

1. Change `wwwroot` (and/or `extension`).
2. Run `extension\build.ps1 -Version 1.2.1`.
3. Upload the new zip: **Package → Upload new package** in Chrome; **Update** in Edge.
4. Submit. Installed copies update themselves within a day or so of approval.

---

## Summary
(Chrome takes this from the manifest; 132 characters at most.)

Seating plans and a seat-by-seat register for teachers, worked out in your browser. Uses GO 4 Schools or a spreadsheet.

## Detailed description

Seat Planner makes classroom seating plans from the class information you already have, and it does all its work privately in your browser.

GET YOUR CLASSES IN SECONDS
• On GO 4 Schools, click the SP button and choose "Get classes from this page". Seat Planner reads your seating plans (read-only), with each room's layout, the current seats and the class data, and opens them in the planner.
• No GO 4 Schools? Open a spreadsheet or CSV export from any MIS instead.

A PLAN THAT EXPLAINS ITSELF
• Press Suggest seating. The planner weighs behaviour, attainment, attendance, pupil premium, SEND, EAL and gender, and keeps your rules.
• Click any student to see why they sit where they do.
• Answer a few quick questions to refine the plan. Drag students to swap them, lock seats, and keep desks empty.
• Save versions, undo, print, or copy the class list to a spreadsheet.

LESSON START: TAKE THE REGISTER BY SEAT
• Open the register from your GO 4 Schools timetable, click the SP button and choose "Lesson start". The seating plan for the room you teach in opens with this lesson's class.
• Click seats to mark who is here, absent or late, then press "Fill in the GO 4 Schools register". Check the marks and press Save in GO 4 Schools: Seat Planner never saves for you.
• See who has missed recent lessons and who is often late. Press "Load behaviour" to see today's events and recent ones in this class.
• Projector-safe view: a small plan with first names and initials only, with no notes, codes or behaviour.

RECORD SEATING NEEDS ONCE
• Staff can write short seating codes in a student's notes, for example "Seat away from [Name, Name]. Should be sat near the front."
• Every teacher who imports that student gets the codes as constraints, in every class.
• The SP button lists every code with examples, and checks a note before you save it.

PRIVATE BY DESIGN
• No account, no server, no analytics. Nothing is uploaded: your classes stay in this browser on this device.
• Seating plans are never written back to GO 4 Schools. The register form is filled in only when you press the button, and nothing is saved until you press Save there yourself.
• Back up and restore your classes from the Help menu. Removing the extension deletes its data.

Seat Planner is an independent tool and is not made by, affiliated with or endorsed by GO 4 Schools.

## Privacy answers

**Single purpose:**
Classroom seating plans for teachers: make plans from class data the teacher already has (GO 4 Schools or a spreadsheet), and use them at the start of a lesson to take the register by seat.

**Permission justifications:**
* **activeTab:** When the teacher chooses "Get classes from this page" in the popup, the extension needs temporary access to that GO 4 Schools tab to show its import panel there. It gets no access to other tabs.
* **scripting:** Runs the extension's own scripts (packaged in the extension) in the GO 4 Schools tab, only when the teacher asks. They read the seating plans, or on a register page they read the class list and put in the marks the teacher chose, without saving. No remote code.
* **storage:** Saves the teacher's settings (where classes open).
* **unlimitedStorage:** The built-in planner keeps the teacher's classes, rooms and saved plans locally in IndexedDB. A full timetable of classes can go beyond the default storage limit.
* **Host permission (https://\*.go4schools.com/\*):** Reads the GO 4 Schools pages the teacher already has access to (seating plans, their timetable, the register and, on request, their class's behaviour events), using their own logged-in session. The only change it makes there is filling in the register form when the teacher presses the button; the teacher saves it. No other sites are accessed.

**Remote code:** No, I am not using remote code. All scripts are packaged in the extension.

**Data usage.** Tick these, because the extension handles them, even though they never leave the device:
* Personally identifiable information: student names and student numbers.
* Health information: SEND and medical indicators in the class data.
* Website content: GO 4 Schools seating plans, registers, timetable and behaviour events.

Leave *Authentication information* unticked: Lesson start uses the GO 4 Schools page's own session inside that tab, and the extension never reads out, stores or sends login details.

Then tick all three certifications:
* not sold to third parties;
* not used or transferred for purposes unrelated to the item's single purpose;
* not used to determine creditworthiness or for lending.

(You could argue nothing is "collected", because nothing leaves the browser. Declaring it does no harm and avoids a rejection for under-disclosure.)

**Privacy policy URL:** https://claude.ai/artifact/NGijq7Hpkx2NEU8B76idbd (make it public first, see the top of this page).

## Notes for the reviewer

GO 4 Schools needs a school login, so the import from GO 4 Schools can't be tried without a school account. That part only reads the seating plan pages the user can already see, and only after they click "Get classes from this page" and then "Extract". "Lesson start" (shown only on a GO 4 Schools register page) reads that register and fills in its form when the teacher asks; GO 4 Schools only saves it when the teacher presses its own Save button.

Everything else can be tested without an account:
1. Click the SP toolbar button and choose "Open Seat Planner". The planner is packaged in the extension, and the page makes no network requests.
2. Save the text below as `class.csv`. In the planner choose "Open file(s)", pick the file, then press "Create class". A seating plan appears; click a student to see why they sit there.
3. The Constraints tab shows constraints read from the Notes column, e.g. "Seat away from [Ben Carter]".
4. The popup's "Check a note" box shows how a note is read.

```
First name,Surname,Gender,PP,SEN,Notes
Aisha,Rahman,F,N,,
Ben,Carter,M,N,,"Seat away from [Jayden Okafor]. Should be sat near the front."
Chloe,Evans,F,Y,K,
Daniel,Osei,M,N,,
Ella,Thompson,F,N,,Needs to sit near the door.
Finn,Walsh,M,Y,,
Grace,Liu,F,N,E,
Jayden,Okafor,M,N,,
```

All names are invented. The extension stores data only locally (IndexedDB) and sends nothing anywhere.
