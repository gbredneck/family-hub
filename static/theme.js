"use strict";
const openWindow = window.open.bind(window);     // app.js has its own open()
/* Day, night, or whatever the phone or computer is set to. Remembered on each device. */
const Theme = {
  dark: matchMedia("(prefers-color-scheme: dark)"),
  pick() { try { return localStorage.getItem("theme") || "auto"; } catch { return Theme.now || "auto"; } },
  mode() { const p = Theme.pick(); return p === "auto" ? (Theme.dark.matches ? "night" : "day") : p; },
  set(v) { Theme.now = v; try { localStorage.setItem("theme", v); } catch { /* private window */ } Theme.apply(); },
  apply() {
    const m = Theme.mode(); document.documentElement.dataset.theme = m;
    document.querySelector("meta[name=theme-color]").content = m === "night" ? "#0d2a48" : "#bfe6ff";
    const b = document.querySelector("[data-act=theme]");
    if (b) { b.innerHTML = m === "night" ? Theme.sun : Theme.moon; b.setAttribute("aria-label", m === "night" ? "Switch to day mode" : "Switch to night mode"); }
  },
  sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.600 5.600l1.400 1.400M17 17l1.400 1.400M18.400 5.600L17 7M7 17l-1.400 1.400"/></svg>',
  moon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.500A8.500 8.500 0 0 1 9.500 4a8.500 8.500 0 1 0 10.500 10.500z"/></svg>'
};
Theme.dark.addEventListener("change", () => Theme.apply());
Theme.apply();
