// A test for the walk's focus retry, for the monitor page. It is not part of the
// page: the walk adds it with --inject. It refuses the first two times something
// enables "Load model", so the walk's first focus attempt lands on a disabled
// button and the retry has to take over. The ring must still be measured.
//
//   node serve/web/scripts/capture-keyboard.mjs --width 320 --theme dark \
//     --inject serve/web/scripts/test-focus-retry.js --out .shots/kbd-retry
(() => {
  const button = document.getElementById("load");
  if (!button) return;
  const native = Object.getOwnPropertyDescriptor(HTMLButtonElement.prototype, "disabled");
  let refusals = 2;
  Object.defineProperty(button, "disabled", {
    configurable: true,
    get() { return native.get.call(button); },
    set(value) {
      native.set.call(button, value);
      if (value === false && refusals > 0) {
        refusals -= 1;
        native.set.call(button, true);
      }
    },
  });
  button.disabled = true;
})();
