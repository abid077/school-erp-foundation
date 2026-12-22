import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  BookOpen,
  Calculator,
  ChevronDown,
  CircleCheck,
  Clock3,
  FileInput,
  FilePlus2,
  GraduationCap,
  Keyboard,
  LayoutDashboard,
  LayoutGrid,
  List,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Plus,
  Search,
  ShoppingBag,
  Star,
  Sun,
  Truck,
  UserPlus,
  Wallet,
  X,
} from "lucide-react";
import { Brand, type Display } from "./experience";
import { Dialog } from "./controls";
import { commands, home, navigation } from "./navigation";
import { desk, journalLinks } from "./desk";
import { titleFor } from "./accounting";
import type { Workspace } from "./model";

/* Each page has its own address, so Back, Forward, refresh and bookmarks work. */
export const pagePath = (page: string) =>
  page === home
    ? "#/"
    : "#/" +
      page
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
export const pagesFor = (role: Workspace["role"]) => [
  home,
  ...new Set(
    navigation(role)
      .flatMap((m) => m.sections.flatMap((s) => s.pages))
      .filter((p) => !commands.includes(p)),
  ),
];
export function pageAt(hash: string) {
  if (!hash.startsWith("#/")) return undefined;
  return pagesFor("Owner").find((p) => pagePath(p) === hash);
}
export function moduleOf(page: string) {
  return navigation("Owner").find((m) => m.sections.some((s) => s.pages.includes(page)))?.name;
}

/* Favourites and recent pages stay on this device, per person and company. */
export function useShortcuts(scope: string, page: string) {
  const read = (key: string): string[] => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
      return Array.isArray(saved) ? saved.filter((x) => typeof x === "string") : [];
    } catch {
      return [];
    }
  };
  const write = (key: string, value: string[]) => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* Private browsing can restrict local preferences. */
    }
  };
  const starKey = "school:starred:" + scope,
    recentKey = "school:recent:" + scope;
  const [starred, setStarred] = useState(() => read(starKey));
  const [recent, setRecent] = useState(() => read(recentKey));
  useEffect(() => {
    if (page === home || page === desk) return;
    setRecent((previous) => {
      const next = [page, ...previous.filter((p) => p !== page)].slice(0, 8);
      write(recentKey, next);
      return next;
    });
  }, [page, recentKey]);
  function star(target: string) {
    const next = starred.includes(target)
      ? starred.filter((p) => p !== target)
      : [...starred, target];
    setStarred(next);
    write(starKey, next);
  }
  return { starred, recent, star };
}

const closeMenu = (el: HTMLElement) => {
  const menu = el.closest("details");
  if (menu) menu.open = false;
};
/* A small menu that closes on Escape, on choosing an item and on leaving it. */
function Popover({
  className,
  label,
  trigger,
  children,
}: {
  className: string;
  label: string;
  trigger: ReactNode;
  children: ReactNode;
}) {
  return (
    <details
      className={"popover " + className}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !e.currentTarget.open) return;
        e.stopPropagation();
        e.currentTarget.open = false;
        e.currentTarget.querySelector("summary")?.focus();
      }}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget))
          e.currentTarget.open = false;
      }}
    >
      <summary aria-label={label} title={label}>
        {trigger}
      </summary>
      <button
        type="button"
        className="popScrim"
        tabIndex={-1}
        aria-hidden="true"
        onClick={(e) => closeMenu(e.currentTarget)}
      />
      <div className="popPanel">{children}</div>
    </details>
  );
}

export function TopBar({
  email,
  display,
  signOut,
  company,
  search,
  toggle,
  children,
}: {
  email: string;
  display: Display;
  signOut: () => void;
  company?: string;
  search?: () => void;
  toggle?: () => void;
  children?: ReactNode;
}) {
  const production = ["", "-abidnasim2016-7349"].some(
    (suffix) => window.location.hostname === "school-erp-foundation" + suffix + ".vercel.app",
  );
  return (
    <header className="appbar">
      {toggle && (
        <button
          className="iconButton"
          aria-label="Show or hide navigation"
          title="Show or hide navigation"
          onClick={toggle}
        >
          <Menu />
        </button>
      )}
      <Brand />
      {company && (
        <strong className="schoolName" title={company}>
          {company}
        </strong>
      )}
      {search && (
        <button className="tell" title="Tell Me (Ctrl+K or Alt+Q)" onClick={search}>
          <Search />
          <span>Tell me what you want to do</span>
          <kbd>Ctrl K</kbd>
        </button>
      )}
      <span className="barEnd">
        {!production && <span className="envTag">Preview</span>}
        {children}
        <Popover
          className="accountMenu"
          label="Your account and display"
          trigger={<span className="badgeUser">{email.slice(0, 2).toUpperCase()}</span>}
        >
          <p className="menuWho">
            <small>Signed in as</small>
            {email}
          </p>
          <div className="themePick" role="group" aria-label="Theme">
            {(
              [
                ["light", "Light", Sun],
                ["dark", "Dark", Moon],
                ["system", "Auto", Monitor],
              ] as const
            ).map(([value, label, Icon]) => (
              <button
                key={value}
                type="button"
                aria-pressed={display.theme === value}
                onClick={() => display.setTheme(value)}
              >
                <Icon />
                {label}
              </button>
            ))}
          </div>
          {display.density}
          {display.motion}
          <hr />
          <button type="button" onClick={signOut}>
            <LogOut />
            Sign out
          </button>
        </Popover>
      </span>
    </header>
  );
}

const moduleIcons: Record<string, typeof List> = {
  Purchase: ShoppingBag,
  Accounting: Calculator,
  Receivable: ArrowDownLeft,
  Payable: ArrowUpRight,
  School: GraduationCap,
};
const creations = [
  { page: "New Customer Invoice", label: "Customer invoice", icon: FilePlus2 },
  { page: "New Purchase Invoice", label: "Purchase invoice", icon: FileInput },
  { page: "Cash Receipt Journals", label: "Cash receipt journal", icon: Wallet, key: "F6" },
  { page: "Payment Journals", label: "Payment journal", icon: ArrowUpRight, key: "F5" },
  { page: "General Journals", label: "General journal", icon: BookOpen, key: "F7" },
  { page: "New Customer", label: "Customer", icon: UserPlus },
  { page: "New Vendor", label: "Vendor", icon: Truck },
];

export function Sidebar({
  data,
  page,
  go,
  starred,
  recent,
  open,
  close,
}: {
  data: Workspace;
  page: string;
  go: (page: string) => void;
  starred: string[];
  recent: string[];
  open: boolean;
  close: () => void;
}) {
  const allowed = new Set(pagesFor(data.role));
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Keep the current page in view inside a long, open group.
    const links = list.current?.querySelectorAll<HTMLElement>(".modules .active[aria-current]");
    links?.[0]?.scrollIntoView?.({ block: "nearest" });
  }, [page]);
  const visit = (target: string) => {
    close();
    go(target);
  };
  const link = (target: string, icon?: ReactNode, hint?: string) => (
    <button
      key={target}
      className={page === target ? "active" : undefined}
      aria-current={page === target ? "page" : undefined}
      onClick={() => visit(target)}
    >
      {icon}
      <span>{titleFor(target, data)}</span>
      {hint && <kbd>{hint}</kbd>}
    </button>
  );
  const favourites = starred.filter((p) => allowed.has(p));
  const latest = recent
    .filter((p) => allowed.has(p) && p !== page && !favourites.includes(p))
    .slice(0, 4);
  return (
    <>
      {open && (
        <button className="navScrim" aria-label="Close navigation" tabIndex={-1} onClick={close} />
      )}
      <div ref={list} className={open ? "side open" : "side"}>
        {data.role !== "Viewer" && (
          <Popover
            className="createMenu"
            label="Create"
            trigger={
              <>
                <Plus />
                <span>New</span>
              </>
            }
          >
            {creations.map(({ page: target, label, icon: Icon, key }) => (
              <button
                key={target}
                onClick={(e) => {
                  closeMenu(e.currentTarget);
                  visit(target);
                }}
              >
                <Icon />
                {label}
                {key && page === desk && <kbd>{key}</kbd>}
              </button>
            ))}
          </Popover>
        )}
        <nav aria-label="Departments">
          <div className="sideGroup">
            {link(home, <LayoutDashboard />)}
            {link(desk, <LayoutGrid />, "Alt A")}
            <button onClick={() => visit("Find a ledger")}>
              <Search />
              <span>Find a ledger</span>
              <kbd>Alt L</kbd>
            </button>
          </div>
          {favourites.length > 0 && (
            <div className="sideGroup">
              <h2>Favourites</h2>
              {favourites.map((p) => link(p, <Star className="starred" />))}
            </div>
          )}
          {latest.length > 0 && (
            <div className="sideGroup">
              <h2>Recent</h2>
              {latest.map((p) => link(p, <Clock3 />))}
            </div>
          )}
          <div className="sideGroup modules">
            <h2>All pages</h2>
            {navigation(data.role).map((m) => {
              const Icon = moduleIcons[m.name] ?? List;
              const current = m.name === moduleOf(page);
              return (
                <Module key={m.name} name={m.name} current={current} icon={<Icon />}>
                  {m.sections
                    .map((s) => ({
                      ...s,
                      pages: s.pages.filter((p) => allowed.has(p) && p !== desk),
                    }))
                    .filter((s) => s.pages.length)
                    .map((s, _, all) => (
                      <section key={s.label}>
                        {all.length > 1 && <strong>{s.label}</strong>}
                        {s.pages.map((p) => link(p))}
                      </section>
                    ))}
                </Module>
              );
            })}
          </div>
        </nav>
      </div>
    </>
  );
}
function Module({
  name,
  current,
  icon,
  children,
}: {
  name: string;
  current: boolean;
  icon: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(current);
  // Reveal the page a person lands on, and leave their other groups alone.
  useEffect(() => {
    if (current) setOpen(true);
  }, [current]);
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className={current ? "active" : undefined}>
        {icon}
        {name}
        <ChevronDown />
      </summary>
      <div className="moduleMenu">{children}</div>
    </details>
  );
}

/* Confirms saved work without moving the page, then leaves by itself. */
export function Toast({
  note,
  dismiss,
  action,
  covered,
}: {
  covered: boolean;
  note: string;
  dismiss: () => void;
  action?: ReactNode;
}) {
  const [held, hold] = useState(false);
  useEffect(() => {
    // A window hides this message, so wait until the person can read it.
    if (held || covered) return;
    const timer = window.setTimeout(dismiss, 9000);
    return () => window.clearTimeout(timer);
  }, [note, held, covered]);
  return (
    <div
      role="status"
      className="toast"
      onMouseEnter={() => hold(true)}
      onMouseLeave={() => hold(false)}
      onFocus={() => hold(true)}
      onBlur={() => hold(false)}
    >
      <CircleCheck />
      <span>{note}</span>
      {action}
      <button aria-label="Dismiss" onClick={dismiss}>
        <X />
      </button>
    </div>
  );
}

export function ShortcutHelp({ close, canPost }: { close: () => void; canPost: boolean }) {
  const rows: [string, string][] = [
    ["Tell Me: find any page or action", "Ctrl K"],
    ["Find a ledger or balance", "Alt L"],
    ["Accounting Desk", "Alt A"],
    ...(canPost
      ? journalLinks.map((j): [string, string] => [j.page + " (from the desk)", j.key])
      : []),
    ["Page Inspection", "Ctrl Alt F1"],
    ["Close a window", "Esc"],
    ["This list", "?"],
  ];
  return (
    <Dialog title="Keyboard shortcuts" close={close}>
      <dl className="shortcutList">
        {rows.map(([label, keys]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              {keys.split(" ").map((k) => (
                <kbd key={k}>{k}</kbd>
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}
export const HelpButton = ({ open }: { open: () => void }) => (
  <button
    className="iconButton helpButton"
    aria-label="Keyboard shortcuts"
    title="Keyboard shortcuts (?)"
    onClick={open}
  >
    <Keyboard />
  </button>
);
