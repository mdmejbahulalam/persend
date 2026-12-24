export const THEMES = [{ value: "system", label: "Same as device" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }] as const;
export type Theme = (typeof THEMES)[number]["value"];

/** Runs before the first paint, so a chosen theme never flashes the other one. */
export const themeScript = `try{var t=localStorage.getItem("theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`;

export function savedTheme(): Theme {
  try {
    const value = localStorage.getItem("theme");
    return value === "light" || value === "dark" ? value : "system";
  } catch {
    return "system";
  }
}

export function setTheme(theme: Theme) {
  if (theme === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  try {
    if (theme === "system") localStorage.removeItem("theme");
    else localStorage.setItem("theme", theme);
  } catch {
    // Private windows may refuse storage; the choice then lasts for this visit.
  }
}
