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
      if (window.innerWidth > 820) closeMenu();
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
