import { useEffect, useState } from "react";
import { Rows3, Rows4, Pause, Play } from "lucide-react";
export function Brand() {
  return (
    <span className="brand">
      <img alt="" src="/school.svg" width="36" height="36" />
      School ERP
    </span>
  );
}
export function Loading({ session = false }: { session?: boolean }) {
  return (
    <div className={session ? "loader sessionLoader" : "loader"} role="status">
      <div className="loadLabel">
        <img alt="" src="/school.svg" width="36" height="36" />
        {session ? "Connecting to School ERP" : "Loading workspace…"}
        <i />
      </div>
      {!session && (
        <div className="skeleton" aria-hidden="true">
          {Array.from({ length: 8 }, (_, i) => (
            <div key={i} />
          ))}
        </div>
      )}
    </div>
  );
}
export type Theme = "light" | "dark" | "system";
export type Display = ReturnType<typeof useDisplay>;
export function useDisplay() {
  const [settings, set] = useState({ still: false, compact: false });
  const [theme, chooseTheme] = useState<Theme>("system");
  const [night, setNight] = useState(false);
  useEffect(() => {
    try {
      set({
        still: localStorage.getItem("school:still") === "1",
        compact: localStorage.getItem("school:compact") === "1",
      });
      const saved = localStorage.getItem("school:theme");
      if (saved === "light" || saved === "dark") chooseTheme(saved);
    } catch {
      /* Storage may be unavailable. */
    }
  }, []);
  useEffect(() => {
    const device = window.matchMedia("(prefers-color-scheme: dark)");
    const follow = () => setNight(device.matches);
    follow();
    device.addEventListener("change", follow);
    return () => device.removeEventListener("change", follow);
  }, []);
  function setTheme(next: Theme) {
    chooseTheme(next);
    try {
      localStorage.setItem("school:theme", next);
    } catch {
      /* Private browsing can restrict local preferences. */
    }
  }
  const dark = theme === "dark" || (theme === "system" && night);
  function toggle(option: keyof typeof settings) {
    const next = { ...settings, [option]: !settings[option] };
    set(next);
    try {
      localStorage.setItem("school:" + option, next[option] ? "1" : "0");
    } catch {
      /* Private browsing can restrict local preferences. */
    }
  }
  const motion = (
    <button
      type="button"
      className="motionSwitch"
      aria-label="Reduce motion"
      aria-pressed={settings.still}
      title={settings.still ? "Restore motion" : "Reduce motion"}
      onClick={() => toggle("still")}
    >
      {settings.still ? <Play /> : <Pause />}
      <span>Reduce motion</span>
    </button>
  );
  const density = (
    <button
      type="button"
      aria-label="Compact tables"
      aria-pressed={settings.compact}
      title={settings.compact ? "Comfortable tables" : "Compact tables"}
      onClick={() => toggle("compact")}
    >
      {settings.compact ? <Rows3 /> : <Rows4 />}
      <span>Compact tables</span>
    </button>
  );
  return {
    motion,
    density,
    theme,
    setTheme,
    className:
      "erp" +
      (dark ? " night" : "") +
      (settings.still ? " still" : "") +
      (settings.compact ? " dense" : ""),
  };
}
