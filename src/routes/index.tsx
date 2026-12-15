import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import {
  Building2,
  GraduationCap, Grid3X3, Search,
  LogOut,
  Plus,
  ArrowRight,
} from "lucide-react";
import { call, message, yearStart, type Company } from "../erp/model";
import { FormCard } from "../erp/controls";
import { RoleCenter } from "../erp/workspace";
import erpCss from "../erp/erp.css?url";
import { registerEmail, resendConfirmation } from "../erp/confirmation";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "School ERP · Finance" },
      {
        name: "description",
        content: "Accounting, journals, cash, bank and financial reports.",
      },
    ],
    links: [{ rel: "stylesheet", href: erpCss }],
  }),
  component: Index,
});

function Index() {
  const [user, setUser] = useState<User | null | undefined>();
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true,
      stop = () => {};
    import("../integrations/supabase/client")
      .then(({ supabase }) => {
        if (!live) return;
        const { data } = supabase.auth.onAuthStateChange((_, session) => {
          if (live) setUser(session?.user ?? null);
        });
        stop = () => data.subscription.unsubscribe();
      })
      .catch((err) => {
        if (live) setError(message(err));
      });
    return () => {
      live = false;
      stop();
    };
  }, []);
  return (
    <div className="erp">
      {error ? (
        <p role="alert">{error}</p>
      ) : user ? (
        <Companies key={user.id} user={user} />
      ) : (
        <Login loading={user === undefined} />
      )}
    </div>
  );
}

function Login({ loading }: { loading: boolean }) {
  const [register, setRegister] = useState(false),
    [busy, setBusy] = useState(false);
  const [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [showResend, setShowResend] = useState(false);
  const [cooldown, setCooldown] = useState(false);
  useEffect(() => {
    if (!cooldown) return;
    const timer = window.setTimeout(() => setCooldown(false), 60000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);
  return (
    <main className="welcome">
      <section className="identity">
        <div className="brand">
          <GraduationCap />
          School ERP
        </div>
        <div className="intro">
          <span>FINANCE &amp; ADMINISTRATION</span>
          <h1>Accounting &amp; finance</h1>
          <p>
            Manage transactions, banking and financial reports in one
            workspace.
          </p>
        </div>
        <svg
          aria-hidden="true"
          viewBox="0 0 660 210"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
        >
          <path d="M2 195H658M180 195v-8h300v8m-290-8v-9h280v9M200 178v-9h260v9M202 169V81h256v88M183 81h294L330 9Z M218 73h224L330 20Z" />
          <circle cx="330" cy="51" r="13" />
          <path d="M330 42v9l6 4M206 94h248M308 169v-40a22 22 0 0 1 44 0v40M330 108v61M44 195V106h158m256 0h158v89M34 106V96h168m256 0h168v10h-10M44 117h158m256 0h158" />
          {[216, 250, 284, 364, 398, 432].map((x) => (
            <path
              key={x}
              transform={"translate(" + x + " 94)"}
              d="M0 0h13v6H0zm3 6v63h7V6M0 69h13v6H0Z"
            />
          ))}
          {[60, 96, 132, 168, 472, 508, 544, 580].map((x) => (
            <path
              key={x}
              transform={"translate(" + x + " 128)"}
              d="M0 0h20v22H0Zm10 0v22M0 33h20v22H0Zm10 0v22"
            />
          ))}
        </svg>
      </section>
      <section className="access">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const values = new FormData(e.currentTarget);
            const credentials = {
              email: String(values.get("email")).trim(),
              password: String(values.get("password")),
            };
            setBusy(true);
            setError("");
            setNotice("");
            try {
              const { supabase } =
                await import("../integrations/supabase/client");
              const result = register
                ? await registerEmail(supabase.auth, credentials)
                : await supabase.auth.signInWithPassword(credentials);
              if (result.error) {
                if (result.error.code === "email_not_confirmed")
                  setShowResend(true);
                throw result.error;
              }
              if (register && !result.data.session) {
                setNotice(
                  "Check your email to confirm your account, then sign in here.",
                );
                setRegister(false);
                setShowResend(true);
                setCooldown(true);
              }
            } catch (err) {
              setError(message(err));
            } finally {
              setBusy(false);
            }
          }}
        >
          <h2>{register ? "Create account" : "Sign in"}</h2>
          <p>
            {register
              ? "Use your school email to get started."
              : "Enter your school account details."}
          </p>
          <label>
            Email address
            <input
              name="email"
              type="email"
              autoComplete="email"
              required
              placeholder="name@school.edu"
            />
          </label>
          <label>
            Password
            <input
              name="password"
              type="password"
              required
              minLength={register ? 8 : 1}
              autoComplete={register ? "new-password" : "current-password"}
            />
          </label>
          {error && <p role="alert">{error}</p>}
          {notice && <p role="status">{notice}</p>}
          <button disabled={loading || busy} className="primary">
            {loading
              ? "Connecting…"
              : busy
                ? "Please wait…"
                : register
                  ? "Create account"
                  : "Sign in"}
            <ArrowRight />
          </button>
          <button
            className="link"
            type="button"
            onClick={() => {
              setRegister(!register);
              setShowResend(false);
              setError("");
              setNotice("");
            }}
            disabled={busy}
          >
            {register ? "Already registered? Sign in" : "Create an account"}
          </button>
          {showResend && !register && (
            <button
              className="link"
              type="button"
              disabled={busy || loading || cooldown}
              onClick={async (e) => {
                const input = e.currentTarget.form?.elements.namedItem("email");
                if (
                  !(input instanceof HTMLInputElement) ||
                  !input.reportValidity()
                )
                  return;
                const email = input.value.trim();
                setBusy(true);
                setNotice("");
                setError("");
                try {
                  const { supabase } =
                    await import("../integrations/supabase/client");
                  const result = await resendConfirmation(supabase.auth, email);
                  if (result.error) throw result.error;
                  setNotice(
                    "If your email still needs confirmation, use the newest link in your inbox.",
                  );
                  setCooldown(true);
                } catch (err) {
                  setError(message(err));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {cooldown
                ? "Resend available after one minute"
                : "Resend confirmation email"}
            </button>
          )}
        </form>
      </section>
    </main>
  );
}

function Companies({ user }: { user: User }) {
  const [companies, setCompanies] = useState<Company[]>();
  const [selected, setSelected] = useState("");
  const companyKey = "erp.company." + user.id;
  function switchCompany(id:string) {
    if(document.querySelector('[data-unsaved="true"]') && !window.confirm("Switch companies and discard unsaved changes?")) return;
    setSelected(id);
    try { sessionStorage.setItem(companyKey,id); } catch { /* Browser storage disabled */ }
  }
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let live = true;
    call<Company[]>("companies")
      .then((items) => {
        if (live) {
          setCompanies(items);
          let previous: string | null = null;
          try { previous = sessionStorage.getItem(companyKey); } catch { /* Browser storage disabled */ }
          setSelected((id) => items.find(item=>item.id===(id||previous))?.id || items[0]?.id || "");
        }
      })
      .catch((err) => {
        if (live) setError(message(err));
      });
    return () => {
      live = false;
    };
  }, [reload,companyKey]);
  const active = companies?.find((x) => x.id === selected);
  return (
    <>
      <header className="appbar">
        {active && <button aria-label="Explore pages" onClick={()=>window.dispatchEvent(new Event("erp:search"))}><Grid3X3/></button>}
        <span className="brand"><GraduationCap />School ERP</span>
        {active && (
          <select
            aria-label="Company"
            value={selected}
            onChange={(e) => switchCompany(e.target.value)}
          >
            {companies?.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        )}
        {companies && (
          <button onClick={() => setAdding(true)} title="Create company">
            <Plus />
            <span>Company</span>
          </button>
        )}
        <span className="user"><small>Environment</small>{window.location.hostname==="school-erp-foundation.vercel.app" || window.location.hostname==="school-erp-foundation-abidnasim2016-7349.vercel.app" ? "Production" : "Preview"}</span>
        {active && <button title="Tell Me (Alt+Q)" onClick={()=>window.dispatchEvent(new Event("erp:search"))}><Search/></button>}
        <span className="badgeUser" title={user.email}>{user.email?.slice(0,2).toUpperCase()}</span>
        <button
          title="Sign out"
          aria-label="Sign out"
          onClick={async () => {
            const { supabase } =
              await import("../integrations/supabase/client");
            const { error } = await supabase.auth.signOut({ scope: "local" });
            if (error) setError(error.message);
          }}
        >
          <LogOut />
        </button>
      </header>
      {error && (
        <p role="alert">
          {error}{" "}
          <button
            onClick={() => {
              setError("");
              setReload((r) => r + 1);
            }}
          >
            Retry
          </button>
        </p>
      )}
      {active ? (
        <RoleCenter company={active} key={active.id} userId={user.id} userName={String(user.user_metadata?.["full_name"] || user.email?.split("@")[0] || "").replace(/[0-9]+$/,"").replace(/[._-]/g," ").replace(/\b\w/g,c=>c.toUpperCase())}/>
      ) : companies ? (
        <section className="first">
          <Building2 />
          <h1>Set up your school</h1>
          <p>
            Create a company to start its own books in Indian rupees. If you're
            joining a school, ask its owner to add your verified email under
            User Setup.
          </p>
          <button className="primary" onClick={() => setAdding(true)}>
            Create company
          </button>
          <button onClick={() => setReload((r) => r + 1)}>
            Refresh access
          </button>
        </section>
      ) : (
        !error && <p className="empty">Loading companies…</p>
      )}
      {adding && (
        <FormCard
          title="New Company"
          description="Creates a main campus, an initial 12-month accounting period, number series, a chart of accounts and four fee heads."
          fields={[
            { name: "name", label: "Company name" },
            {
              name: "starts",
              label: "Financial year starts",
              type: "date",
              initial: yearStart(),
            },
          ]}
          close={() => setAdding(false)}
          save={async (values) => {
            const { id } = await call<{ id: string }>("create", null, values);
            setCompanies((list) => [
              ...(list ?? []),
              { id, name: values["name"]! },
            ]);
            switchCompany(id);
            setAdding(false);
          }}
        />
      )}
    </>
  );
}
