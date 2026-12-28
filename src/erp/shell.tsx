import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import {
  ArrowDownLeft,
  ArrowUpRight,
  BookOpen,
  BookSearch,
  ChartColumn,
  ChevronDown,
  CircleCheck,
  Clock3,
  FileInput,
  FilePlus2,
  Keyboard,
  Landmark,
  List,
  LogOut,
  Monitor,
  Moon,
  Plus,
  ReceiptIndianRupee,
  Search,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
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
function moduleOf(page: string) {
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

function erpNextDeskUrl() {
  const value = import.meta.env["VITE_ERPNEXT_ORIGIN"];
  if (!value) return;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return;
    if (url.protocol === "https:" ||
        (import.meta.env.DEV && url.protocol === "http:" && url.hostname === "school.localhost")) {
      return new URL("/app", url).href;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function TopBar({
  email,
  display,
  signOut,
  company,
  role,
  search,
  children,
}: {
  email: string;
  display: Display;
  signOut: () => void;
  company?: string;
  role?: string;
  search?: () => void;
  children?: ReactNode;
}) {
  const production = ["", "-abidnasim2016-7349"].some(
    (suffix) => window.location.hostname === "school-erp-foundation" + suffix + ".vercel.app",
  );
  return (
    <header className="appbar">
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
            {role && <small>{role}</small>}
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
          {erpNextDeskUrl() && (
            <button
              type="button"
              onClick={() => window.open(erpNextDeskUrl(), "_blank", "noopener,noreferrer")}
            >
              ERPNext · Separate login ↗
            </button>
          )}
          <button type="button" onClick={signOut}>
            <LogOut />
            Sign out
          </button>
        </Popover>
      </span>
    </header>
  );
}

const creations = [
  { page: "New Customer Invoice", label: "Customer invoice", icon: FilePlus2 },
  { page: "New Purchase Invoice", label: "Purchase invoice", icon: FileInput },
  { page: "Cash Receipt Journals", label: "Cash receipt journal", icon: Wallet, key: "F6" },
  { page: "Payment Journals", label: "Payment journal", icon: ArrowUpRight, key: "F5" },
  { page: "General Journals", label: "General journal", icon: BookOpen, key: "F7" },
  { page: "New Customer", label: "Customer", icon: UserPlus },
  { page: "New Vendor", label: "Vendor", icon: Truck },
];
export const CreateMenu = ({ page, go }: { page: string; go: (page: string) => void }) => (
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
          go(target);
        }}
      >
        <Icon />
        {label}
        {key && page === desk && <kbd>{key}</kbd>}
      </button>
    ))}
  </Popover>
);

const sectionIcons: Record<string, typeof List> = {
  "General ledger": BookOpen,
  "Cash & bank": Landmark,
  Reports: ChartColumn,
  Setup: SlidersHorizontal,
  Administration: ShieldCheck,
  Purchasing: ShoppingBag,
  Receivables: ArrowDownLeft,
  Payables: ArrowUpRight,
  "Student fees": ReceiptIndianRupee,
};

/* The menu bar. One menu is open at a time. While one is open, the pointer or
   the arrow keys move straight to the next. */
export function MenuBar({
  data,
  page,
  go,
  starred,
  recent,
  star,
  children,
}: {
  data: Workspace;
  page: string;
  go: (page: string) => void;
  starred: string[];
  recent: string[];
  star: (page: string) => void;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState<string>();
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const leave = (e: PointerEvent) => {
      if (e.target instanceof Node && !bar.current?.contains(e.target)) setOpen(undefined);
    };
    document.addEventListener("pointerdown", leave);
    return () => document.removeEventListener("pointerdown", leave);
  }, [open]);

  function visit(target: string) {
    setOpen(undefined);
    go(target);
  }
  function keys(e: KeyboardEvent<HTMLDivElement>) {
    const from = e.target as HTMLElement;
    const menu = from.closest("details");
    const tab = menu?.querySelector("summary") ?? from;
    if (e.key === "Escape" && open) {
      e.stopPropagation();
      setOpen(undefined);
      tab.focus();
      return;
    }
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step || e.altKey || e.ctrlKey || e.metaKey) return;
    const next = (list: HTMLElement[], item: HTMLElement) =>
      list[(list.indexOf(item) + step + list.length) % list.length];
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      const tabs = e.currentTarget.querySelectorAll<HTMLElement>("nav > button, summary");
      const target = next([...tabs], tab);
      e.preventDefault();
      target?.focus();
      if (open) setOpen(target?.closest("details")?.dataset["menu"]);
    } else if (menu) {
      e.preventDefault();
      flushSync(() => setOpen(menu.dataset["menu"]));
      next([tab, ...menu.querySelectorAll<HTMLElement>(".menuPanel button")], from)?.focus();
    }
  }

  const link = (target: string, icon?: ReactNode) => (
    <button
      key={target}
      className={page === target ? "active" : undefined}
      aria-current={page === target ? "page" : undefined}
      onClick={() => visit(target)}
    >
      {icon}
      {titleFor(target, data)}
    </button>
  );
  const allowed = pagesFor(data.role);
  const favourites = starred.filter((p) => allowed.includes(p));
  const latest = recent
    .filter((p) => allowed.includes(p) && p !== page && !favourites.includes(p))
    .slice(0, 5);
  const isStarred = favourites.includes(page);
  const shared = { open, setOpen };
  return (
    <div
      ref={bar}
      className="menuBar"
      onKeyDown={keys}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(undefined);
      }}
    >
      {open && (
        <button
          type="button"
          className="popScrim"
          tabIndex={-1}
          aria-hidden="true"
          onClick={() => setOpen(undefined)}
        />
      )}
      <div className="menuTrack">
        <nav aria-label="Departments">
          {link(home)}
          {link(desk)}
          {navigation(data.role).map((m) => {
            // The desk and the ledger search are always in the bar itself.
            const lists = m.sections
              .filter((s) => s.type !== "Actions")
              .map((s) => ({
                ...s,
                pages: s.pages.filter((p) => p !== desk && p !== "Find a ledger"),
              }));
            const actions = m.sections.filter((s) => s.type === "Actions");
            return (
              <Menu
                key={m.name}
                {...shared}
                name={m.name}
                current={page !== desk && m.name === moduleOf(page)}
                trigger={m.name}
                size={lists.length}
              >
                <div className="menuColumns">
                  {lists.map((s) => {
                    const Icon = sectionIcons[s.label] ?? List;
                    return (
                      <section key={s.label} aria-label={s.label}>
                        {lists.length > 1 && (
                          <strong>
                            <Icon />
                            {s.label}
                          </strong>
                        )}
                        {s.pages.map((p) => link(p))}
                      </section>
                    );
                  })}
                </div>
                {actions.length > 0 && (
                  <div className="menuActions">
                    {actions.flatMap((s) => s.pages).map((p) => link(p, <Plus />))}
                  </div>
                )}
              </Menu>
            );
          })}
        </nav>
        <div className="menuTools">
          <button title="Find a ledger (Alt+L)" onClick={() => visit("Find a ledger")}>
            <BookSearch />
            <span>Find a ledger</span>
          </button>
          <Menu
            {...shared}
            name="Favourites"
            current={false}
            trigger={
              <>
                <Star className={isStarred ? "starred" : undefined} />
                <span>Favourites</span>
              </>
            }
          >
            {page !== home && (
              <button aria-pressed={isStarred} onClick={() => star(page)}>
                <Star className={isStarred ? "starred" : undefined} />
                {isStarred ? "Remove this page" : "Add this page"}
              </button>
            )}
            {favourites.length > 0 ? (
              <section aria-label="Favourites">
                <strong>Favourites</strong>
                {favourites.map((p) => link(p))}
              </section>
            ) : (
              <p>Open a page and add it here to reach it in one click.</p>
            )}
            {latest.length > 0 && (
              <section aria-label="Recent">
                <strong>Recent</strong>
                {latest.map((p) => link(p, <Clock3 />))}
              </section>
            )}
          </Menu>
          {children}
        </div>
      </div>
    </div>
  );
}
function Menu({
  name,
  open,
  setOpen,
  current,
  trigger,
  size = 1,
  children,
}: {
  name: string;
  open: string | undefined;
  setOpen: (name?: string) => void;
  current: boolean;
  trigger: ReactNode;
  size?: number;
  children: ReactNode;
}) {
  const entered = useRef(-Infinity);
  return (
    <details
      data-menu={name}
      open={open === name}
      onToggle={(e) => {
        // The browser opens a menu by itself when Find on page matches inside it.
        if (e.currentTarget.open) setOpen(name);
      }}
    >
      <summary
        className={current ? "active" : undefined}
        aria-current={current ? "true" : undefined}
        title={typeof trigger === "string" ? undefined : name}
        onPointerEnter={(e) => {
          if (!open || open === name || e.pointerType !== "mouse") return;
          entered.current = e.timeStamp;
          setOpen(name);
        }}
        onClick={(e) => {
          e.preventDefault();
          e.currentTarget.focus();
          // A click that follows the pointer in must not close what it just opened.
          if (open === name && e.timeStamp - entered.current < 400) return;
          setOpen(open === name ? undefined : name);
        }}
      >
        {trigger}
        <ChevronDown />
      </summary>
      <div className="menuPanel" data-size={Math.min(size, 3)}>
        {children}
      </div>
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
