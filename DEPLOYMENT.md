# Going live – Seat Planner

Seat Planner can run in two ways, from the same code:

* **Extension only (simplest).** The planner is packaged in the browser extension, so there's nothing to host.
  * Build with `extension\build.ps1`, then publish to the Chrome Web Store / Edge Add-ons, or give it to IT. Step-by-step instructions and every listing text, image and answer are in `store\LISTING.md`.
  * The only web page you need is a privacy policy for the store listing.
  * Removing the extension deletes the teacher's classes, so tell teachers to back up.
* **Website as well.** Host `wwwroot` as below. Build the extension with `-PlannerUrl https://<site>/` so it can also send to the website. Schools that can't install extensions can then use the site's spreadsheet import.

## Before launch (website)

1. **Remove `wwwroot\data`.** It holds real student exports, and everything in `wwwroot` is served to anyone who can reach the site.
2. Serve the planner over **https** only.

## Security already built into the page

`index.html` has a Content-Security-Policy that:
* lets the page run only its own scripts;
* blocks all network requests (`connect-src 'none'`), so the planner can't send student data anywhere, even if a bug or a bad script tried to;
* blocks forms and `<base>` tricks.

It also sends no referrer. There are no third-party scripts, fonts or analytics, and there must never be any: one analytics tag would undo the privacy promise.

## Headers to add at the web server

Rebex Tiny Web Server can't add response headers. On the production host (IIS, nginx, Azure Static Web Apps, Netlify, …), add:

```
Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'none'; manifest-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'; frame-ancestors 'none'
Strict-Transport-Security: max-age=31536000; includeSubDomains
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Permissions-Policy: camera=(), microphone=(), geolocation=(), interest-cohort=()
Cross-Origin-Opener-Policy: same-origin
```

`frame-ancestors 'none'` stops other sites from showing the planner inside a frame (clickjacking). It only works as a header, not in the page's meta tag.

## Data protection – for your DPO

Ask the school's Data Protection Officer to sign this off, and record it in the school's DPIA, before launch.

* **What data:** student names, UPN and registration group. Behaviour points and severity, attendance, prior attainment / CAT4, grades, PP/FSM, looked-after status, SEND status and need, EAL and first language, and whether a quick note or medical note exists. Free-text note fields are read only if they appear on the seating plan page, and are used for seating codes such as "Seat away from [Name]". Those notes can contain sensitive information, and they are shown to the teacher in Seat Planner. SEND need and medical flags are special-category (health) data.
* **Seating codes in notes:** agree who may write them (e.g. SLT, SENCo, heads of year) and keep them factual. Every teacher who imports the class sees them in their class's constraints, with the student's name.
* **Where it goes:**
  * GO 4 Schools → the teacher's own browser (extension) → Seat Planner in the same browser (inside the extension, or the website).
  * Stored in that browser's IndexedDB on that device.
  * Never uploaded. The page's CSP makes uploading technically impossible.
* **Who can see it:** only someone using that browser profile on that device. Shared or classroom PCs need their own logins, and teachers should use **Help → Delete all my data** when they finish on a shared machine.
* **Copies teachers can make:**
  * backup files;
  * *Download JSON* from the extension;
  * *Copy for Sheets*;
  * the CSV export and printouts.
  The app warns each time that these hold personal data and should stay on school systems.
* **Data minimisation:** *Only my classes* is the default. The extension reads only the fields used for seating.
* **Retention:** the data stays until the teacher deletes it. Suggest a termly reminder to re-import (data goes stale) and to delete classes no longer taught.
* **Lawful basis:** the school's public task (education). This is the same data teachers already see in GO 4 Schools, used for the same purpose.
* **GO 4 Schools:** the extension reads pages the teacher is already allowed to see, in their own session. Check that the school's contract with GO 4 Schools allows this kind of browser-side tool, or ask GO 4 Schools about an official export or API.
