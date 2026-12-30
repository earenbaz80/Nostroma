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

  /* Header state, reading progress, active section and back to top */
  const progressBar = $("[data-scroll-progress]");
  const toTopButton = $("[data-to-top]");
  const sectionLinks = $$('.desktop-nav a[href^="#"], .mobile-menu nav a[href^="#"]');
  const sectionIds = [...new Set(sectionLinks.map((link) => link.getAttribute("href").slice(1)))];
  const sectionElements = sectionIds
    .map((id) => document.getElementById(id))
    .filter(Boolean)
    .sort((first, second) =>
      first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
    );

  function updateScrollUI() {
    const scrollY = window.scrollY || document.documentElement.scrollTop;
    if (header) header.classList.toggle("is-scrolled", scrollY > 8);
    if (progressBar) {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const ratio = max > 0 ? Math.min(1, Math.max(0, scrollY / max)) : 0;
      progressBar.style.transform = `scaleX(${ratio})`;
    }
    if (toTopButton) toTopButton.hidden = scrollY < 600;
    if (sectionElements.length) {
      const offset = (header ? header.offsetHeight : 0) + Math.min(window.innerHeight * 0.28, 220);
      let activeId = "";
      for (const section of sectionElements) {
        if (section.getBoundingClientRect().top <= offset) activeId = section.id;
      }
      sectionLinks.forEach((link) => {
        const isActive = activeId && link.getAttribute("href") === `#${activeId}`;
        link.classList.toggle("is-active", Boolean(isActive));
        if (isActive) link.setAttribute("aria-current", "location");
        else link.removeAttribute("aria-current");
      });
    }
  }

  function requestScrollUI() {
    updateScrollUI();
  }

  updateScrollUI();
  window.addEventListener("scroll", requestScrollUI, { passive: true });
  window.addEventListener("resize", requestScrollUI);

  if (toTopButton) {
    toTopButton.addEventListener("click", () => {
      window.scrollTo({ top: 0, behavior: reducedMotion ? "auto" : "smooth" });
    });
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

  /* Models catalog: search, family filter and collapsible pack groups */
  const catalog = $(".catalog");
  const catalogSearch = $("[data-catalog-search]");
  const catalogEmpty = $("[data-catalog-empty]");
  const catalogFilters = $$("[data-catalog-filter]");
  const catalogFamilies = catalog ? $$(":scope > .family", catalog) : [];
  const catalogDetails = catalog ? $$("details", catalog) : [];
  const initialDetailsOpen = new Map();
  catalogDetails.forEach((detail) => initialDetailsOpen.set(detail, detail.open));
  let activeCatalogFilter = "all";

  function normaliseSearch(value) {
    return String(value || "")
      .toLocaleLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim();
  }

  function updateCatalog() {
    if (!catalog) return;
    const query = normaliseSearch(catalogSearch?.value || "");
    const filtering = activeCatalogFilter !== "all" || query !== "";
    let visibleGroups = 0;

    catalogFamilies.forEach((family) => {
      const familyMatch = activeCatalogFilter === "all" || family.dataset.family === activeCatalogFilter;
      const familyName = normaliseSearch(family.querySelector(".family-name")?.textContent || "");
      let familyVisible = false;

      $$(".pack-group", family).forEach((group) => {
        const haystack = `${familyName} ${normaliseSearch(group.textContent)}`;
        const matches = familyMatch && (!query || haystack.includes(query));
        group.hidden = !matches;
        if (matches) {
          visibleGroups += 1;
          familyVisible = true;
          group.open = filtering ? true : Boolean(initialDetailsOpen.get(group));
        } else {
          group.open = Boolean(initialDetailsOpen.get(group));
        }
      });

      family.hidden = !familyVisible;
      family.open = filtering ? true : Boolean(initialDetailsOpen.get(family));
    });

    if (catalogEmpty) catalogEmpty.hidden = visibleGroups > 0;
    updateAllToggles();
  }

  function resetCatalog() {
    activeCatalogFilter = "all";
    catalogFilters.forEach((chip) => {
      chip.setAttribute("aria-pressed", String(chip.dataset.catalogFilter === "all"));
    });
    if (catalogSearch) catalogSearch.value = "";
    updateCatalog();
  }

  catalogFilters.forEach((chip) => {
    chip.addEventListener("click", () => {
      activeCatalogFilter = chip.dataset.catalogFilter || "all";
      catalogFilters.forEach((item) => {
        item.setAttribute("aria-pressed", String(item === chip));
      });
      updateCatalog();
    });
  });

  catalogSearch?.addEventListener("input", updateCatalog);

  /* Expand or collapse all details in the catalog or the FAQ */
  const toggleAllButtons = $$("[data-expand-all]");

  function detailsInScope(button) {
    const scopeName = button.dataset.expandAll;
    const scope = scopeName === "catalog" ? catalog : button.closest(".faq-main") || $("#faq");
    if (!scope) return [];
    return $$("details", scope).filter((detail) => !detail.hidden && !detail.closest("[hidden]"));
  }

  function updateAllToggles() {
    toggleAllButtons.forEach((button) => {
      const list = detailsInScope(button);
      const allOpen = list.length > 0 && list.every((detail) => detail.open);
      const expandLabel = $("[data-expand-label]", button);
      const collapseLabel = $("[data-collapse-label]", button);
      if (expandLabel) expandLabel.hidden = allOpen;
      if (collapseLabel) collapseLabel.hidden = !allOpen;
      button.setAttribute("aria-expanded", String(allOpen));
    });
  }

  toggleAllButtons.forEach((button) => {
    button.addEventListener("click", () => {
      const list = detailsInScope(button);
      const allOpen = list.length > 0 && list.every((detail) => detail.open);
      list.forEach((detail) => {
        detail.open = !allOpen;
      });
      updateAllToggles();
    });
  });

  document.addEventListener(
    "toggle",
    (event) => {
      if (event.target instanceof HTMLDetailsElement) updateAllToggles();
    },
    true,
  );

  /* Jump from a memory recommendation to its pack row */
  $$("[data-pack-jump]").forEach((card) => {
    card.addEventListener("click", (event) => {
      const family = document.getElementById(card.dataset.packJump || "");
      const packName = (card.dataset.packName || "").trim();
      if (!family || !packName) return;
      event.preventDefault();
      resetCatalog();
      family.hidden = false;
      family.open = true;

      let targetRow = null;
      $$(".pack-group", family).forEach((group) => {
        if (targetRow) return;
        const row = $$(".pack-row", group).find(
          (item) => item.querySelector(".pack-name")?.textContent.trim() === packName,
        );
        if (!row) return;
        targetRow = row;
        group.hidden = false;
        group.open = true;
        $$(".pack-row.is-highlighted", family).forEach((item) => item.classList.remove("is-highlighted"));
        row.classList.add("is-highlighted");
        row.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "center" });
        window.setTimeout(() => row.classList.remove("is-highlighted"), 2600);
      });

      if (!targetRow) {
        family.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
      }
      updateAllToggles();
    });
  });

  /* Fit advisor: RAM and GPU to a recommended pack and memory status */
  const advisor = $("[data-advisor]");
  if (advisor) {
    const ramSelect = $("[data-advisor-ram]", advisor);
    const gpuSelect = $("[data-advisor-gpu]", advisor);
    const resultPack = $("[data-advisor-pack]", advisor);
    const resultModel = $("[data-advisor-model]", advisor);
    const resultMemory = $("[data-advisor-memory]", advisor);
    const resultSpeed = $("[data-advisor-speed]", advisor);
    const resultDownload = $("[data-advisor-download]", advisor);
    const resultNote = $("[data-advisor-note]", advisor);
    const resultLink = $("[data-advisor-link]", advisor);
    const advisorTexts = new Map(
      $$("[data-advisor-text]", advisor).map((node) => [node.dataset.advisorText, node.textContent.trim()]),
    );
    const advisorText = (key) => advisorTexts.get(key) || "";
    const qwen38 = "Qwen3.8-Flash-Next";
    const qwen36 = "Qwen3.6-35B-A3B";

    function advise(ram, gpu) {
      const notApplicable = advisorText("not-applicable");
      const packResult = (family, provider, pack, memory, speed, download, note = "") => ({
        pack,
        model: `${family === "qwen38" ? qwen38 : qwen36} · ${provider}`,
        family,
        packName: pack,
        memory: advisorText(memory),
        speed: advisorText(speed),
        download: advisorText(download),
        note,
      });
      const qwen38Pack = (provider, pack, memory, speed, download, note = "") =>
        packResult("qwen38", provider, pack, memory, speed, download, note);
      const qwen36Pack = (pack, memory, speed, download, note = "") =>
        packResult("qwen36", "Unsloth", pack, memory, speed, download, note);
      const noPack = (memory, note) => ({
        pack: advisorText("pack-none"),
        model: "",
        memory,
        speed: notApplicable,
        download: notApplicable,
        note,
      });

      if (gpu === "none") return noPack(notApplicable, advisorText("note-none"));
      if (gpu === "apple") {
        if (ram < 32) return noPack(advisorText("memory-not-enough"), `${advisorText("note-low-memory")} ${advisorText("note-apple")}`);
        if (ram >= 64) {
          return qwen38Pack("ISTA-DASLab", "Q2_0", "memory-fits", "speed-normal", "download-default", advisorText("note-apple-build"));
        }
        const streaming = ram < 48;
        return qwen38Pack(
          "Gyro",
          "Gyro-S",
          streaming ? "memory-stream" : "memory-fits",
          streaming ? "speed-stream" : "speed-slower",
          "download-gyro",
          advisorText("note-apple"),
        );
      }

      const [vendor, rawVram] = gpu.split(":");
      const vram = Number(rawVram) || 0;
      if (ram < 32) return noPack(advisorText("memory-not-enough"), advisorText("note-low-memory"));

      const vendorNote = vendor === "amd" ? advisorText("note-amd") : vendor === "intel" ? advisorText("note-intel") : "";
      const withNote = (...parts) => parts.filter(Boolean).join(" ");
      const qwen4Note = vendor === "nvidia" && vram === 16 ? advisorText("note-qwen4") : "";

      if (ram >= 64) {
        return qwen38Pack(
          "ISTA-DASLab",
          "IQ3_S",
          "memory-fits",
          "speed-normal",
          "download-not-stated",
          withNote(vendorNote, qwen4Note),
        );
      }

      if (ram >= 48) {
        return qwen38Pack("ISTA-DASLab", "Q2_0", "memory-fits", "speed-normal", "download-default", vendorNote);
      }

      if (vendor === "intel") {
        const lowVram = vram < 24;
        return qwen38Pack(
          "ISTA-DASLab",
          lowVram ? "IQ1_M" : "Q2_0",
          "memory-lowram",
          "speed-lowram",
          lowVram ? "download-not-stated" : "download-default",
          withNote(advisorText("note-lowram"), advisorText("note-intel")),
        );
      }

      if (vram >= 24) {
        return qwen38Pack(
          "ISTA-DASLab",
          "Q2_0",
          "memory-lowram",
          "speed-lowram",
          "download-default",
          withNote(advisorText("note-lowram"), vendorNote),
        );
      }

      return qwen36Pack(
        "UD-Q4_K_XL",
        "memory-fits",
        "speed-normal",
        "download-qwen36",
        withNote(advisorText("note-qwen36"), vendorNote),
      );
    }

    function renderAdvisor() {
      const result = advise(Number(ramSelect?.value || 0), gpuSelect?.value || "none");
      if (resultPack) resultPack.textContent = result.pack;
      if (resultModel) {
        resultModel.textContent = result.model;
        resultModel.hidden = !result.model;
      }
      if (resultMemory) resultMemory.textContent = result.memory;
      if (resultSpeed) resultSpeed.textContent = result.speed;
      if (resultDownload) resultDownload.textContent = result.download;
      if (resultNote) {
        resultNote.textContent = result.note || "";
        resultNote.hidden = !result.note;
      }
      document.dispatchEvent(new CustomEvent("nostroma:advisor", { detail: { fits: Boolean(result.family && result.packName) } }));
      if (resultLink) {
        const hasPack = Boolean(result.family && result.packName);
        resultLink.hidden = !hasPack;
        if (hasPack) {
          resultLink.href = `#${result.family}`;
          resultLink.dataset.packJump = result.family;
          resultLink.dataset.packName = result.packName;
        }
      }
    }

    ramSelect?.addEventListener("change", renderAdvisor);
    gpuSelect?.addEventListener("change", renderAdvisor);
    renderAdvisor();
  }


  /* Download bar: match the visitor's system and the hardware check */
  const downloadBar = $("[data-download-bar]");
  if (downloadBar) {
    const barCta = $("[data-download-bar-cta]", downloadBar);
    const barMeta = $("[data-download-bar-meta]", downloadBar);
    const barTexts = new Map(
      $$("[data-download-bar-text]").map((node) => [node.dataset.downloadBarText, node.textContent.trim()]),
    );
    const platform = navigator.userAgentData?.platform || navigator.platform || navigator.userAgent || "";
    const system = /win/i.test(platform) ? "windows" : /linux/i.test(platform) && !/android/i.test(navigator.userAgent) ? "linux" : "other";
    let advisorFits = null;
    function renderDownloadBar() {
      if (!barCta) return;
      if (advisorFits === false) {
        barCta.href = "#check";
        barCta.innerHTML = `${barTexts.get("check") || "Check your hardware first"} <span aria-hidden="true">↑</span>`;
      } else {
        barCta.href = barCta.dataset[`${system}Href`] || "#install";
        const label = barTexts.get(system) || barTexts.get("other") || "Download";
        barCta.innerHTML = `${label} <span aria-hidden="true">↓</span>`;
      }
      if (barMeta) barMeta.textContent = barTexts.get(`meta-${system}`) || barTexts.get("meta-other") || barMeta.textContent;
    }
    document.addEventListener("nostroma:advisor", (event) => {
      advisorFits = Boolean(event.detail?.fits);
      renderDownloadBar();
    });
    renderDownloadBar();
    /* Show the fixed bar only after the hardware checker. */
    const check = document.getElementById("check");
    if (check) {
      const updateBar = () => downloadBar.classList.toggle("is-visible", check.getBoundingClientRect().bottom < 0);
      window.addEventListener("scroll", updateBar, { passive: true });
      updateBar();
    } else {
      downloadBar.classList.add("is-visible");
    }
  }

  function revealHashTarget() {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (!id) return;
    const target = document.getElementById(id);
    if (!target) return;
    let detail = target.tagName === "DETAILS" ? target : target.closest("details");
    while (detail) {
      detail.open = true;
      detail = detail.parentElement?.closest("details") || null;
    }
    updateAllToggles();
  }

  window.addEventListener("hashchange", revealHashTarget);
  updateCatalog();
  revealHashTarget();

  /* Local installer SHA-256 check against release.json */
  const verifyPanel = $("[data-verify]");
  if (verifyPanel) {
    const verifyInput = $("[data-verify-file]", verifyPanel);
    const verifyExpected = $("[data-verify-expected]", verifyPanel);
    const verifyComputed = $("[data-verify-computed]", verifyPanel);
    const verifyReference = $("[data-verify-reference]", verifyPanel);
    const verifyFilename = $("[data-verify-filename]", verifyPanel);
    const verifyStatus = $("[data-verify-status]", verifyPanel);
    const verifyResult = $("[data-verify-result]", verifyPanel);
    const releaseLink = $("[data-release-link]", verifyPanel) || $("[data-release-link]");
    const verifyTexts = new Map(
      $$("[data-verify-text]", verifyPanel).map((node) => [node.dataset.verifyText, node.textContent.trim()]),
    );
    const verifyText = (key) => verifyTexts.get(key) || "";
    let releaseInfo = null;
    let releaseRequest = null;

    function setVerifyStatus(message, state) {
      if (!verifyStatus) return;
      verifyStatus.textContent = message;
      if (state) verifyStatus.dataset.state = state;
      else delete verifyStatus.dataset.state;
    }

    async function loadRelease() {
      if (releaseInfo) return releaseInfo;
      if (releaseRequest) return releaseRequest;
      const releaseUrl = releaseLink?.getAttribute("href") || "release.json";
      releaseRequest = (async () => {
        const response = await fetch(releaseUrl, { cache: "no-store" });
        if (!response.ok) throw new Error(`release.json: ${response.status}`);
        const data = await response.json();
        const hashes = {};
        for (const platform of ["windows", "linux"]) {
          const value = data?.[platform]?.sha256;
          if (typeof value !== "string" || !/^[a-f0-9]{64}$/i.test(value)) {
            throw new Error("Invalid release.json");
          }
          hashes[platform] = value.toLowerCase();
        }
        if (verifyExpected) verifyExpected.textContent = hashes.windows;
        releaseInfo = { hashes };
        return releaseInfo;
      })();
      try {
        return await releaseRequest;
      } catch (error) {
        releaseRequest = null;
        throw error;
      }
    }

    async function verifyFile(file) {
      if (!file) return;
      if (verifyResult) verifyResult.hidden = true;
      if (!releaseInfo) setVerifyStatus(verifyText("loading"), "busy");
      let info;
      try {
        info = await loadRelease();
      } catch {
        setVerifyStatus(verifyText("load-error"), "error");
        return;
      }
      if (!window.crypto?.subtle?.digest) {
        setVerifyStatus(verifyText("crypto-error"), "error");
        return;
      }
      setVerifyStatus(verifyText("hashing"), "busy");
      try {
        const buffer = await file.arrayBuffer();
        const digest = await window.crypto.subtle.digest("SHA-256", buffer);
        const computed = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
        const platform = /\.appimage$/i.test(file.name) ? "linux" : "windows";
        const expected = info.hashes[platform];
        const isMatch = computed === expected;
        if (verifyComputed) verifyComputed.textContent = computed;
        if (verifyReference) verifyReference.textContent = expected;
        if (verifyFilename) verifyFilename.textContent = file.name;
        if (verifyResult) verifyResult.hidden = false;
        setVerifyStatus(verifyText(isMatch ? "match" : "mismatch"), isMatch ? "match" : "mismatch");
      } catch {
        setVerifyStatus(verifyText("read-error"), "error");
      }
    }

    verifyInput?.addEventListener("change", () => {
      verifyFile(verifyInput.files?.[0]);
    });

    loadRelease().catch(() => {
      if (!verifyInput?.files?.length) setVerifyStatus(verifyText("load-error"), "error");
    });
  }

  /* App gallery lightbox */
  const lightboxDialog = $("[data-lightbox-dialog]");
  const lightboxImage = $("[data-lightbox-image]");
  const lightboxCaption = $("[data-lightbox-caption]");
  const lightboxCount = $("[data-lightbox-count]");
  const lightboxLinks = $$("[data-lightbox]");
  let lightboxIndex = 0;
  let lightboxTrigger = null;

  function showLightbox(index) {
    if (!lightboxDialog || !lightboxImage || !lightboxLinks.length) return;
    lightboxIndex = (index + lightboxLinks.length) % lightboxLinks.length;
    const link = lightboxLinks[lightboxIndex];
    const caption = link.querySelector(".app-gallery__caption")?.textContent.trim() || "";
    lightboxImage.src = link.getAttribute("href") || "";
    lightboxImage.alt = caption;
    if (lightboxCaption) lightboxCaption.textContent = caption;
    if (lightboxCount) lightboxCount.textContent = `${lightboxIndex + 1} / ${lightboxLinks.length}`;
  }

  if (lightboxDialog && lightboxImage && lightboxLinks.length && typeof lightboxDialog.showModal === "function") {
    lightboxLinks.forEach((link, index) => {
      link.addEventListener("click", (event) => {
        event.preventDefault();
        lightboxTrigger = link;
        showLightbox(index);
        lightboxDialog.showModal();
        $("[data-lightbox-close]", lightboxDialog)?.focus();
      });
    });

    $("[data-lightbox-close]", lightboxDialog)?.addEventListener("click", () => lightboxDialog.close());
    $("[data-lightbox-prev]", lightboxDialog)?.addEventListener("click", () => showLightbox(lightboxIndex - 1));
    $("[data-lightbox-next]", lightboxDialog)?.addEventListener("click", () => showLightbox(lightboxIndex + 1));

    lightboxDialog.addEventListener("click", (event) => {
      if (event.target === lightboxDialog) lightboxDialog.close();
    });

    lightboxDialog.addEventListener("keydown", (event) => {
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        showLightbox(lightboxIndex - 1);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        showLightbox(lightboxIndex + 1);
      }
    });

    lightboxDialog.addEventListener("close", () => {
      lightboxTrigger?.focus();
      lightboxTrigger = null;
    });
  }


  /* Share without third-party trackers: native share sheet, else copy. */
  const shareButton = $("[data-share]");
  if (shareButton) {
    shareButton.addEventListener("click", async () => {
      const url = "https://earenbaz80.github.io/Nostroma/";
      const text = "Nostroma: powerful AI on your own computer. Free, open source, no account, no subscription.";
      if (navigator.share) {
        try { await navigator.share({ title: "Nostroma", text, url }); } catch { /* user cancelled */ }
        return;
      }
      try {
        await navigator.clipboard.writeText(`${text} ${url}`);
        const status = $("[data-share-status]");
        if (status) status.hidden = false;
      } catch { /* clipboard unavailable */ }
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
