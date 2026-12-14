// A test for the walk's focus check, for the monitor page. It is not part of the
// page: the walk adds it with --inject. "Load model" can never be enabled, so the
// focus never lands, and the walk must report a failure instead of a measured ring.
//
//   node serve/web/scripts/capture-keyboard.mjs --width 320 --theme dark \
//     --inject serve/web/scripts/test-focus-stuck.js --out .shots/kbd-stuck
(() => {
  const button = document.getElementById("load");
  if (!button) return;
  const native = Object.getOwnPropertyDescriptor(HTMLButtonElement.prototype, "disabled");
  Object.defineProperty(button, "disabled", {
    configurable: true,
    get() { return native.get.call(button); },
    set(value) {
      native.set.call(button, value);
      if (value === false) native.set.call(button, true);
    },
  });
  button.disabled = true;
})();
