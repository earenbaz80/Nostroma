// A fixed element wider than the window, to see that the keyboard walk reports it
// and fails. It does not touch the page: the walk adds this file to the page after
// it loads, only when it runs with --inject.
//
//   node serve/web/scripts/capture-keyboard.mjs --width 320 --theme light \
//     --inject serve/web/scripts/test-overflow-fixed.js --out .shots/kbd-inject
//
// The report must show a failure, and the offender must be this element.
const bar = document.createElement("div");
bar.id = "ns-test-fixed-too-wide";
bar.style.cssText = [
  "position:fixed", "left:0", "top:0", "width:calc(100vw + 80px)", "height:6px",
  "background:#f00", "z-index:9999", "pointer-events:none",
].join(";");
document.body.append(bar);
