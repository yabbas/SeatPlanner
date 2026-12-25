# Seat Planner – browser extension

A Chrome / Edge extension (Manifest V3) that **contains the whole Seat Planner**, so nothing has to be
hosted. The website version in `..\wwwroot` still works on its own and runs the same code.

The green **SP** button opens a popup with three things:
- **Get classes from this page** (on GO 4 Schools): a panel lists your seating plans; **Extract** reads them (read-only); **Send to Seat Planner** opens the planner with the classes ready to import.
- **Open Seat Planner**: the planner, packaged in the extension (`planner.html`).
- **Seating codes for student notes**: what staff can write in GO 4 Schools notes (e.g. `Seat away from [Madison Lee]. Should be sat near the front.`), with examples to copy and a checker.

## One planner, two ways to run it

| | Inside the extension (default) | Website (`wwwroot`) |
| --- | --- | --- |
| Hosting | none | any static web server over https |
| Where classes are kept | the extension's storage in that browser | that website's storage in that browser |
| Getting G4S classes | popup → Send to Seat Planner | the extension sends to the website (options: *A Seat Planner website*), or open a downloaded file |
| Spreadsheet / other MIS import | yes | yes |
| Removing the extension | **deletes the classes** – back up first | no effect |

The planner code lives **only in `wwwroot`**. `sync-planner.ps1` copies it into the extension
(`planner.html`, `assets\`); `build.ps1` runs it for you. Never edit the copies.

## How the data moves

```
GO 4 Schools tab                                       Seat Planner (planner.html in the extension)
extractor.js (page world)                                 ▲ asks for the hand-off by its one-off token
   │ window.postMessage (same window only)                │
   ▼                                                      │
g4s-bridge.js ──runtime message──► background.js ── opens/focuses planner.html#from-extension=<token>
                                        └─ or, in website mode, opens the website and posts the data into it
```

* The data never leaves the browser. There's no server and no upload, and the planner page's CSP blocks all network requests.
* Permissions:
  * `activeTab` + `scripting`: run the extractor only when you ask.
  * `*.go4schools.com`: read seating plans.
  * `storage` + `unlimitedStorage`: settings, and room for a whole school's classes.
  * A website address is only added if you choose website mode.
* *Only my classes* is ticked by default.

## Files

| File | What it does |
| --- | --- |
| `manifest.json` | permissions, popup. `key` keeps the development ID fixed (so saved classes survive moving the folder); `build.ps1` removes it for the stores |
| `popup.*` | the toolbar popup, including the seating-codes reference and checker |
| `background.js` | starts the extractor, opens the planner, passes the hand-off |
| `extractor.js` | the GO 4 Schools panel and reader, including note fields and *List the data fields* |
| `g4s-bridge.js` | passes *Send* from the page to `background.js` |
| `planner.html`, `assets\` | **copies** of the planner from `wwwroot` (`sync-planner.ps1`) |
| `options.*` | built-in planner or website; testing mode |
| `help.*`, `pages.css` | help page |
| `config.js` | defaults (set by `build.ps1`) |
| `test\` | mock GO 4 Schools and the testing guide – **start with `test\README.md`** |
