(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const header = $("[data-header]");

  /* Mobile menu */
  const menuButton = $("[data-menu-toggle]");
  const menu = $("[data-menu]");
  const menuLabel = $(".menu-button__label", menuButton);
  let returnFocus = null;

  const openLabel = menuButton?.dataset.menuOpenLabel || "Menu";
  const closeLabel = menuButton?.dataset.menuCloseLabel || "Close";
  const openAria = menuButton?.dataset.menuOpenAria || "Open menu";
  const closeAria = menuButton?.dataset.menuCloseAria || "Close menu";

  function setMenu(open) {
    if (!menuButton || !menu) return;
    menuButton.setAttribute("aria-expanded", String(open));
    menuButton.setAttribute("aria-label", open ? closeAria : openAria);
    menu.hidden = !open;
    menuLabel.textContent = open ? closeLabel : openLabel;
    document.body.classList.toggle("menu-open", open);

    if (open) {
      returnFocus = document.activeElement;
      $("main")?.setAttribute("inert", "");
      $(".site-footer")?.setAttribute("inert", "");
      window.requestAnimationFrame(() => {
        if (!menu.hidden) menu.querySelector("a[href]")?.focus();
      });
    } else {
      $("main")?.removeAttribute("inert");
      $(".site-footer")?.removeAttribute("inert");
      if (returnFocus && returnFocus !== document.body) returnFocus.focus();
      returnFocus = null;
    }
  }

  if (menuButton && menu) {
    menuButton.addEventListener("click", () => {
      setMenu(menuButton.getAttribute("aria-expanded") !== "true");
    });

    $$("a", menu).forEach((link) => {
      link.addEventListener("click", () => setMenu(false));
    });

    document.addEventListener("keydown", (event) => {
      if (menuButton.getAttribute("aria-expanded") !== "true") return;
      if (event.key === "Escape") {
        event.preventDefault();
        setMenu(false);
        return;
      }
      if (event.key !== "Tab") return;

      const items = [menuButton, ...$$("a[href], button:not([disabled]), select:not([disabled])", menu)];
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !items.includes(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !items.includes(active))) {
        event.preventDefault();
        first.focus();
      }
    });

    window.matchMedia("(min-width: 1021px)").addEventListener("change", (event) => {
      if (event.matches) setMenu(false);
    });
  }

  /* Header state */
  if (header) {
    const setHeaderState = () => header.classList.toggle("is-scrolled", window.scrollY > 8);
    setHeaderState();
    window.addEventListener("scroll", setHeaderState, { passive: true });
  }

  /* Language preference */
  const languageStorageKey = "nostroma-language";
  const supportedLanguages = new Set(["en", "zh", "ja", "de", "fr", "es", "ru", "pt", "ko"]);

  function normaliseLanguage(value) {
    const code = String(value || "").toLowerCase().split("-")[0];
    return supportedLanguages.has(code) ? code : "";
  }

  function storedLanguage() {
    try {
      const raw = window.localStorage.getItem(languageStorageKey);
      const code = normaliseLanguage(raw);
      if (raw && !code) window.localStorage.removeItem(languageStorageKey);
      return code;
    } catch {
      return "";
    }
  }

  function rememberLanguage(value) {
    const code = normaliseLanguage(value);
    if (!code) return;
    try {
      window.localStorage.setItem(languageStorageKey, code);
    } catch {
      // Storage can be blocked. Language detection still runs on the next visit.
    }
  }

  function browserLanguage() {
    const candidates = navigator.languages?.length
      ? navigator.languages
      : [navigator.language];
    for (const candidate of candidates) {
      const code = normaliseLanguage(candidate);
      if (code) return code;
    }
    return "en";
  }

  function languageTarget(code) {
    const url = new URL(window.location.href);
    let pathname = url.pathname.replace(/index\.html$/i, "");
    if (!pathname.endsWith("/")) pathname += "/";
    url.pathname = `${pathname}${code}/`;
    return url.href;
  }

  const pageLanguage = normaliseLanguage(document.documentElement.lang);
  if (pageLanguage === "en") {
    const saved = storedLanguage();
    const choice = saved || browserLanguage();
    if (!saved) rememberLanguage(choice);
    if (choice !== "en") window.location.replace(languageTarget(choice));
  }

  /* Language selector */
  $$("[data-language]").forEach((select) => {
    select.addEventListener("change", () => {
      const option = select.options[select.selectedIndex];
      rememberLanguage(option?.lang || option?.value);
      if (select.value) window.location.assign(select.value + window.location.hash);
    });
  });

  $$("a[hreflang]").forEach((link) => {
    link.addEventListener("click", () => {
      rememberLanguage(link.getAttribute("lang") || link.getAttribute("hreflang"));
    });
  });

  /* Copy the launch command */
  const copyButton = $("[data-copy]");
  const copyStatus = $("[data-copy-status]");
  let copyTimer;

  async function writeClipboard(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return;
      } catch {
        // A browser can refuse the async clipboard even on localhost. Try the selection path.
      }
    }
    const field = document.createElement("textarea");
    field.value = text;
    field.setAttribute("readonly", "");
    field.style.position = "fixed";
    field.style.top = "-1000px";
    document.body.append(field);
    field.select();
    const copied = document.execCommand("copy");
    field.remove();
    if (!copied) throw new Error("Clipboard unavailable");
  }

  if (copyButton && copyStatus) {
    copyButton.addEventListener("click", async () => {
      const text = copyButton.dataset.copy || "";
      try {
        await writeClipboard(text);
        copyStatus.textContent = copyButton.dataset.copyOk || "Copied to clipboard.";
      } catch {
        copyStatus.textContent = copyButton.dataset.copyFail || "Select the command and copy it manually.";
      }
      window.clearTimeout(copyTimer);
      copyTimer = window.setTimeout(() => {
        copyStatus.textContent = "";
      }, 2400);
    });
  }

  /* Reveal once, only when motion is welcome. */
  const revealNodes = $$("[data-reveal]");
  if (reducedMotion || !("IntersectionObserver" in window)) {
    revealNodes.forEach((node) => node.classList.add("is-visible"));
  } else {
    revealNodes.forEach((node) => node.classList.add("will-reveal"));
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("is-visible");
        observer.unobserve(entry.target);
      });
    }, { rootMargin: "0px 0px -9% 0px", threshold: 0.08 });

    revealNodes.forEach((node) => observer.observe(node));
  }
})();
