/** Light / dark / follow-the-phone, for the Android app. Kept on the phone. */
import { SystemBars, SystemBarsStyle } from "@capacitor/core";

export type Theme = "system" | "light" | "dark";
const KEY = "ld.theme";
const media = window.matchMedia("(prefers-color-scheme: dark)");

export function savedTheme(): Theme {
  try {
    const t = localStorage.getItem(KEY);
    return t === "light" || t === "dark" ? t : "system";
  } catch {
    return "system";
  }
}

/** Sets the page colours (styles.css reads data-theme) and the status bar icons to match. */
export function applyTheme(t: Theme) {
  const root = document.documentElement;
  if (t === "system") delete root.dataset.theme;
  else root.dataset.theme = t;
  const dark = t === "dark" || (t === "system" && media.matches);
  void SystemBars.setStyle({ style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => {});
}

export function setTheme(t: Theme) {
  try {
    if (t === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, t);
  } catch {
    /* still applies for this session */
  }
  applyTheme(t);
}

media.addEventListener("change", () => applyTheme(savedTheme()));
