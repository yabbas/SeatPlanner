/* Show an error passed in the address (from background.js), if any. Kept out of help.html: extension pages may not run inline scripts. */
(function () {
  var m = /#error=(.*)$/.exec(location.hash);
  if (!m) return;
  var el = document.getElementById("err");
  el.textContent = "The Seat Planner panel couldn't start on that page: " + decodeURIComponent(m[1]) + ". Reload the GO 4 Schools page and try again.";
  el.hidden = false;
})();
