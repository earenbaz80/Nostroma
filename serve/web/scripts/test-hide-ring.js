// Turns one ring control off and keeps it off, so the walk finds two switches instead
// of three and measures nine rings, with no other check changed. It does not touch the
// page file: the walk adds this file after it loads, only when it runs with --inject.
//
//   node serve/web/scripts/capture-keyboard.mjs --width 320 --theme light \
//     --inject serve/web/scripts/test-hide-ring.js --out .shots/kbd-inject
//
// The report must show 9 rings, no failures, and the run must exit with code 1.
const switches = document.querySelectorAll('.ns-drawer .ns-toggle[aria-checked="true"]');
if (switches.length > 1) {
  const el = switches[switches.length - 1];
  const off = () => { if (el.getAttribute("aria-checked") !== "false") el.setAttribute("aria-checked", "false"); };
  off();
  new MutationObserver(off).observe(el, {attributes: true, attributeFilter: ["aria-checked"]});
}
