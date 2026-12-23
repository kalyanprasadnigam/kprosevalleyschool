(() => {
  "use strict";

  const loader = document.getElementById("siteLoader");
  const menuToggle = document.getElementById("menuToggle");
  const mainNav = document.getElementById("mainNav");
  const year = document.getElementById("currentYear");

  const hideLoader = () => {
    if (!loader || loader.classList.contains("is-hidden")) return;
    loader.classList.add("is-hidden");
    loader.setAttribute("aria-hidden", "true");
  };

  if (document.readyState === "complete") {
    window.setTimeout(hideLoader, 250);
  } else {
    window.addEventListener("load", () => window.setTimeout(hideLoader, 250), { once: true });
  }
  // Keep the page usable even if an image or remote font is slow.
  window.setTimeout(hideLoader, 2200);

  if (year) year.textContent = String(new Date().getFullYear());

  // Accessible site-wide search: curated page index plus headings on the current page.
  const searchToggle = document.getElementById("siteSearchToggle");
  const searchPanel = document.getElementById("siteSearchPanel");
  const searchClose = document.getElementById("siteSearchClose");
  const searchForm = document.getElementById("siteSearchForm");
  const searchInput = document.getElementById("siteSearchInput");
  const searchResults = document.getElementById("siteSearchResults");
  const searchStatus = document.getElementById("siteSearchStatus");

  const searchPages = [
    { title: "Home", href: "index.html", keywords: "school K P Rose Valley Deoria overview nursery primary middle classes learning campus facilities", snippet: "School overview, learning approach, campus and key information." },
    { title: "About the School", href: "about.html", keywords: "about history vision mission values leadership school story education", snippet: "Our story, vision, values and approach to education." },
    { title: "Admissions", href: "admission.html", keywords: "admission admissions apply application nursery kindergarten class eligibility process documents school fees registration", snippet: "Admission information, application steps and fee guidance." },
    { title: "Gallery", href: "gallery.html", keywords: "gallery photos pictures campus classrooms activities events school life", snippet: "Photos of the campus, learning spaces and school activities." },
    { title: "Contact & Location", href: "contact.html", keywords: "contact phone address location directions map Deoria office hours visit school", snippet: "School address, phone number, directions and visit information." }
  ];

  const currentPage = window.location.pathname.split("/").pop() || "index.html";
  const localSearchEntries = Array.from(document.querySelectorAll("main h1, main h2, main h3")).map((heading) => {
    const section = heading.closest("section, article, [id]") || heading.parentElement;
    const text = (section?.innerText || heading.innerText || "").replace(/\s+/g, " ").trim();
    const id = section?.id || "";
    return {
      title: (heading.innerText || "").trim(),
      href: currentPage + (id ? "#" + id : ""),
      keywords: text,
      snippet: text.slice(0, 150)
    };
  }).filter((entry) => entry.title && entry.snippet);

  const renderSearchResults = (rawQuery) => {
    if (!searchResults || !searchStatus) return;
    const query = rawQuery.trim().toLocaleLowerCase();
    const terms = query.split(/\s+/).filter(Boolean);
    const entries = [...localSearchEntries, ...searchPages];
    const matches = terms.length
      ? entries.filter((entry) => {
          const haystack = (entry.title + " " + entry.keywords + " " + entry.snippet).toLocaleLowerCase();
          return terms.every((term) => haystack.includes(term));
        }).slice(0, 10)
      : searchPages.slice(0, 4);

    searchResults.replaceChildren();
    if (!matches.length) {
      searchStatus.textContent = "No matching pages found. Try a different word such as admissions, gallery or contact.";
      return;
    }
    searchStatus.textContent = terms.length
      ? matches.length + " result" + (matches.length === 1 ? "" : "s") + " found."
      : "Popular pages and information.";
    for (const entry of matches) {
      const item = document.createElement("li");
      const link = document.createElement("a");
      const title = document.createElement("strong");
      const detail = document.createElement("span");
      link.href = entry.href;
      title.textContent = entry.title;
      detail.textContent = entry.snippet;
      link.append(title, detail);
      item.append(link);
      searchResults.append(item);
    }
  };

  const closeSearch = (restoreFocus = false) => {
    if (!searchPanel || searchPanel.hidden) return;
    searchPanel.hidden = true;
    searchPanel.setAttribute("aria-hidden", "true");
    document.body.classList.remove("search-open");
    if (searchToggle) searchToggle.setAttribute("aria-expanded", "false");
    if (restoreFocus) {
      if (searchToggle && searchToggle.getClientRects().length) searchToggle.focus();
      else if (menuToggle) menuToggle.focus();
    }
  };

  if (searchToggle && searchPanel && searchForm && searchInput && searchClose) {
    searchToggle.addEventListener("click", () => {
      if (typeof closeMenu === "function") closeMenu();
      searchPanel.hidden = false;
      searchPanel.setAttribute("aria-hidden", "false");
      document.body.classList.add("search-open");
      searchToggle.setAttribute("aria-expanded", "true");
      renderSearchResults("");
      searchInput.focus();
    });

    searchPanel.addEventListener("keydown", (event) => {
      if (event.key !== "Tab") return;
      const focusable = Array.from(searchPanel.querySelectorAll('button:not([disabled]), input:not([disabled]), a[href]'))
        .filter((element) => element.getClientRects().length > 0);
      if (!focusable.length) { event.preventDefault(); return; }
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault(); first.focus();
      }
    });
    searchClose.addEventListener("click", () => closeSearch(true));
    searchPanel.addEventListener("click", (event) => {
      if (event.target === searchPanel) closeSearch(true);
    });
    searchForm.addEventListener("submit", (event) => {
      event.preventDefault();
      renderSearchResults(searchInput.value);
    });
    searchInput.addEventListener("input", () => renderSearchResults(searchInput.value));
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !searchPanel.hidden) closeSearch(true);
    });
  }


  const closeMenu = (returnFocus = false) => {
    if (!menuToggle || !mainNav) return;
    const wasOpen = menuToggle.getAttribute("aria-expanded") === "true";
    menuToggle.setAttribute("aria-expanded", "false");
    menuToggle.setAttribute("aria-label", "Open navigation");
    mainNav.classList.remove("is-open");
    document.body.classList.remove("menu-open");
    if (returnFocus && wasOpen) menuToggle.focus();
  };

  if (menuToggle && mainNav) {
    menuToggle.addEventListener("click", () => {
      const isOpen = menuToggle.getAttribute("aria-expanded") === "true";
      menuToggle.setAttribute("aria-expanded", String(!isOpen));
      menuToggle.setAttribute("aria-label", isOpen ? "Open navigation" : "Close navigation");
      mainNav.classList.toggle("is-open", !isOpen);
      document.body.classList.toggle("menu-open", !isOpen);
      if (!isOpen) {
        const firstLink = mainNav.querySelector("a");
        if (firstLink) firstLink.focus();
      } else {
        menuToggle.focus();
      }
    });

    mainNav.querySelectorAll("a").forEach((link) => {
      link.addEventListener("click", closeMenu);
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") closeMenu(true);
    });

    document.addEventListener("pointerdown", (event) => {
      if (menuToggle.getAttribute("aria-expanded") !== "true") return;
      if (!mainNav.contains(event.target) && !menuToggle.contains(event.target)) closeMenu();
    });

    window.addEventListener("resize", () => {
      if (window.innerWidth > 680) closeMenu();
    });
  }

  const revealItems = document.querySelectorAll(".reveal");
  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver((entries, currentObserver) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-visible");
          currentObserver.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12, rootMargin: "0px 0px -35px 0px" });

    revealItems.forEach((item) => observer.observe(item));
  } else {
    revealItems.forEach((item) => item.classList.add("is-visible"));
  }

  // Lightweight pointer depth: no WebGL, external runtime, or touch-device overhead.
  const motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)");
  const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");
  if (!motionPreference.matches && finePointer.matches) {
    document.querySelectorAll(".learning-card, .admissions-action").forEach((card) => {
      card.setAttribute("data-tilt", "");
      card.addEventListener("pointermove", (event) => {
        const bounds = card.getBoundingClientRect();
        const x = (event.clientX - bounds.left) / bounds.width;
        const y = (event.clientY - bounds.top) / bounds.height;
        card.style.setProperty("--tilt-y", `${(x - 0.5) * 4}deg`);
        card.style.setProperty("--tilt-x", `${(0.5 - y) * 3}deg`);
        card.style.setProperty("--spot-x", `${x * 100}%`);
        card.style.setProperty("--spot-y", `${y * 100}%`);
      });
      card.addEventListener("pointerleave", () => {
        card.style.setProperty("--tilt-x", "0deg");
        card.style.setProperty("--tilt-y", "0deg");
      });
    });

    document.querySelectorAll(".button").forEach((button) => {
      button.addEventListener("pointermove", (event) => {
        const bounds = button.getBoundingClientRect();
        const dx = (event.clientX - bounds.left - bounds.width / 2) * 0.045;
        const dy = (event.clientY - bounds.top - bounds.height / 2) * 0.07;
        button.style.setProperty("--magnetic-x", `${Math.max(-3, Math.min(3, dx))}px`);
        button.style.setProperty("--magnetic-y", `${Math.max(-4, Math.min(4, dy))}px`);
      });
      button.addEventListener("pointerleave", () => {
        button.style.setProperty("--magnetic-x", "0px");
        button.style.setProperty("--magnetic-y", "0px");
      });
    });
  }


  // Small pointer ripple on buttons; no external animation runtime or device APIs.
  if (!motionPreference.matches) {
    document.addEventListener("pointerdown", (event) => {
      const button = event.target.closest(".button");
      if (!button || button.disabled) return;
      const bounds = button.getBoundingClientRect();
      button.style.setProperty("--ripple-x", `${((event.clientX - bounds.left) / bounds.width) * 100}%`);
      button.style.setProperty("--ripple-y", `${((event.clientY - bounds.top) / bounds.height) * 100}%`);
      button.classList.remove("is-rippling");
      void button.offsetWidth;
      button.classList.add("is-rippling");
      window.setTimeout(() => button.classList.remove("is-rippling"), 620);
    }, { passive: true });
  }

  // Enable scroll-reveal styling only after all enhancement setup succeeds.
  document.documentElement.classList.add("js-ready");
})();
