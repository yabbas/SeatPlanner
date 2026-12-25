/* Seat Planner extension – defaults (build.ps1 can set them for a release).
   target:     "builtin" – classes open in the Seat Planner packaged inside this extension (no website needed)
               "hosted"  – classes open in a Seat Planner website at plannerUrl
   plannerUrl: the website, when target is "hosted". Teachers can change both in the extension's options.
   mockG4S:    the local mock GO 4 Schools used for testing (see test/README.md); only used in Testing mode. */
self.SP_CONFIG = {
  target: "builtin",
  plannerUrl: "",
  mockG4S: "http://localhost:8790/"
};
