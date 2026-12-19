import { useId, useState, useEffect } from "react";
import { ChevronDown } from "lucide-react";
import { named, money, paise, type Account, type Workspace } from "./model";

// Preserve strict paise precision. Only strip separators in complete Indian or international groupings.
export function voucherAmount(value: string) {
  const clean = value.trim().replace(/^₹\s*/, "");
  return /^(?:\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.\d{1,2})?$/.test(
    clean,
  )
    ? clean.replaceAll(",", "")
    : clean;
}
export function accountBalances(data: Workspace, day: string) {
  const amounts = new Map<string, number>();
  for (const doc of data.documents) {
    if (doc.posting_date > day) continue;
    for (const line of doc.lines) {
      const id = line.bank_no ?? line.account;
      amounts.set(
        id,
        (amounts.get(id) ?? 0) +
          (line.bank_no ? (line.bank_amount ?? line.paise) : line.paise),
      );
    }
  }
  return amounts;
}
export const balanceText = (n: number) =>
  "₹" + money(Math.abs(n)) + (n > 0 ? " Dr" : n < 0 ? " Cr" : "");
export function AccountPicker({
  label,
  items,
  value,
  set,
  balances,
  side,
  amount,
}: {
  label: string;
  items: readonly Account[];
  value: string;
  set: (v: string) => void;
  balances: Map<string, number>;
  side: "Dr" | "Cr";
  amount: string;
}) {
  const id = useId(),
    list = id + "-list";
  const [draft, write] = useState(""),
    [active, highlight] = useState(0),
    [open, toggle] = useState(false);

  const selected = items.find((x) => x.code === value);
  const q = draft.trim().toLowerCase();
  const matches = q
    ? items
        .filter((a) =>
          q.split(/\s+/).every((word) => named(a).toLowerCase().includes(word)),
        )
        .sort(
          (a, b) =>
            Number(b.code.toLowerCase() === q) -
            Number(a.code.toLowerCase() === q),
        )
    : items;
  const current = balances.get(value) ?? 0;
  let change = 0;
  try {
    change = paise(voucherAmount(amount)) * (side === "Dr" ? 1 : -1);
  } catch {
    /* Still entering amount. */
  }
  function pick(a: Account) {
    set(a.code);
    write("");
    toggle(false);
    highlight(0);
  }
  useEffect(() => {
    if (open)
      document
        .getElementById(list + "-" + active)
        ?.scrollIntoView?.({ block: "nearest" });
  }, [active, open, list]);
  return (
    <div className="ledgerPicker">
      <label htmlFor={id}>
        {label} <small>{side}</small>
      </label>
      <div className="comboWrap">
        <input
          id={id}
          type="text"
          autoComplete="off"
          required
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={list}
          aria-activedescendant={
            open && matches[active] ? list + "-" + active : undefined
          }
          value={selected ? named(selected) : draft}
          placeholder="Type a name or code"
          onFocus={(e) => {
            e.target.select();
            toggle(true);
            highlight(
              Math.max(
                0,
                matches.findIndex((x) => x.code === value),
              ),
            );
          }}
          onClick={(e) => {
            if (selected) e.currentTarget.select();
            toggle(true);
          }}
          onChange={(e) => {
            write(e.target.value);
            set("");
            toggle(true);
            highlight(0);
          }}
          onBlur={() => {
            toggle(false);
            if (!selected && q) {
              const exact = matches.filter((x) =>
                [x.code, x.name, named(x)].some((s) => s.toLowerCase() === q),
              );
              if (exact.length === 1) pick(exact[0]!);
            }
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape" && open) {
              e.preventDefault();
              e.stopPropagation();
              toggle(false);
            }
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              toggle(true);
              highlight(
                Math.max(
                  0,
                  Math.min(
                    matches.length - 1,
                    open ? active + (e.key === "ArrowDown" ? 1 : -1) : 0,
                  ),
                ),
              );
            }
            if (e.key === "Enter" && open) {
              e.preventDefault();
              if (e.repeat) return;
              if (matches[active]) pick(matches[active]!);
              else toggle(false);
            }
          }}
        />
        <ChevronDown />
        {open && (
          <div
            className="comboList"
            id={list}
            role="listbox"
            aria-label={label}
          >
            {matches.map((a, i) => (
              <button
                type="button"
                key={a.code}
                id={list + "-" + i}
                tabIndex={-1}
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(a)}
              >
                <span>
                  {a.name}
                  <small>{a.code}</small>
                </span>
                <small>{balanceText(balances.get(a.code) ?? 0)}</small>
              </button>
            ))}
            {!matches.length && <p>No matching posting account.</p>}
          </div>
        )}
      </div>
      {selected ? (
        <small>
          Balance {balanceText(current)}
          {change !== 0 && (
            <>
              {" "}
              → <strong>{balanceText(current + change)}</strong>
            </>
          )}
        </small>
      ) : draft && !open ? (
        <small role="alert">Select a matching account from the list.</small>
      ) : null}
    </div>
  );
}
