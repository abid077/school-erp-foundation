import deskCss from "../erp/desk.css?url";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import {
  Building2,
  Eye,
  EyeOff,
  Mail,
  LockKeyhole,
  LoaderCircle,
  Grid3X3,
  LogOut,
  ArrowRight,
} from "lucide-react";
import { call, message, yearStart, type Company } from "../erp/model";
import { FormCard } from "../erp/controls";
import { RoleCenter } from "../erp/workspace";
import { Brand, Loading, useDisplay } from "../erp/experience";
import { Campus } from "../erp/campus";
import design from "../erp/design.css?url";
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
    links: [
      { rel: "stylesheet", href: erpCss },
      { rel: "stylesheet", href: design },
      { rel: "stylesheet", href: deskCss },
    ],
  }),
  component: Index,
});

function Index() {
  const display = useDisplay();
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
    <div className={display.className}>
      {error ? (
        <p role="alert">{error}</p>
      ) : user ? (
        <Companies key={user.id} user={user} display={display} />
      ) : user === undefined ? (
        <Loading session />
      ) : (
        <Login motion={display.motion} />
      )}
    </div>
  );
}

function Login({ motion }: { motion: React.ReactNode }) {
  const [visible, reveal] = useState(false);
  const [caps, showCaps] = useState(false);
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
      <section className="access">
        <header>
          <Brand />
          {motion}
        </header>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy) return;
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
                reveal(false);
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
          <h1 key={String(register)}>
            {register ? "Create account" : "Welcome back"}
            <em>.</em>
          </h1>
          <p>
            {register
              ? "Use your school email to get started."
              : "Sign in to your school’s finance workspace."}
          </p>
          <label>
            Email address
            <span className="fieldIcon">
              <Mail />
              <input
                name="email"
                type="email"
                autoComplete="email"
                required
                placeholder="name@school.edu"
              />
            </span>
          </label>
          <label htmlFor="school-password">Password</label>
          <div className="fieldIcon secret">
            <LockKeyhole />
            <input
              id="school-password"
              placeholder={
                register ? "At least 8 characters" : "Enter your password"
              }
              onKeyUp={(e) => showCaps(e.getModifierState("CapsLock"))}
              onBlur={() => showCaps(false)}
              name="password"
              type={visible ? "text" : "password"}
              required
              minLength={register ? 8 : 1}
              autoComplete={register ? "new-password" : "current-password"}
            />
            <button
              type="button"
              aria-label={visible ? "Hide password" : "Show password"}
              onClick={() => reveal(!visible)}
            >
              {visible ? <EyeOff /> : <Eye />}
            </button>
          </div>
          {caps && <small>Caps Lock is on</small>}
          {error && <p role="alert">{error}</p>}
          {notice && <p role="status">{notice}</p>}
          <button disabled={busy} className="primary" aria-busy={busy}>
            {busy ? (
              <>
                <LoaderCircle className="spin" />
                Please wait…
              </>
            ) : (
              <>
                {register ? "Create account" : "Sign in"}
                <ArrowRight />
              </>
            )}
          </button>
          <button
            className="link"
            type="button"
            onClick={() => {
              setRegister(!register);
              reveal(false);
              setShowResend(false);
              setError("");
              setNotice("");
            }}
            disabled={busy}
          >
            {register ? "Already registered?" : "New to School ERP?"}{" "}
            <strong>{register ? "Sign in" : "Create an account"}</strong>
          </button>
          {showResend && !register && (
            <button
              className="link"
              type="button"
              disabled={busy || cooldown}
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
        <span className="accessFoot">
          School ERP <i /> Finance &amp; administration
        </span>
      </section>
      <Campus />
    </main>
  );
}

function Companies({
  user,
  display,
}: {
  user: User;
  display: ReturnType<typeof useDisplay>;
}) {
  const [companies, setCompanies] = useState<Company[]>();
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let live = true;
    call<Company[]>("companies")
      .then((items) => {
        if (live) {
          setCompanies(items);
        }
      })
      .catch((err) => {
        if (live) setError(message(err));
      });
    return () => {
      live = false;
    };
  }, [reload]);
  const active = companies?.[0];
  return (
    <>
      <header className="appbar">
        {active && (
          <button
            aria-label="Explore pages"
            onClick={() => window.dispatchEvent(new Event("erp:search"))}
          >
            <Grid3X3 />
          </button>
        )}
        <Brand />

        <span className="user">
          <i aria-hidden="true" />
          {window.location.hostname === "school-erp-foundation.vercel.app" ||
          window.location.hostname ===
            "school-erp-foundation-abidnasim2016-7349.vercel.app"
            ? "Production"
            : "Preview"}
        </span>
        {active && display.density}
        {display.motion}
        <span className="badgeUser" title={user.email}>
          {user.email?.slice(0, 2).toUpperCase()}
        </span>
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
        <RoleCenter
          company={active}
          key={active.id}
          userId={user.id}
          userName={String(
            user.user_metadata?.["full_name"] ||
              user.email?.split("@")[0] ||
              "",
          )
            .replace(/[0-9]+$/, "")
            .replace(/[._-]/g, " ")
            .replace(/\b\w/g, (c) => c.toUpperCase())}
        />
      ) : companies ? (
        <section className="first">
          <Building2 />
          <h1>Set up your school</h1>
          <p>
            Set up your books in Indian rupees. If you’re joining a school, ask
            its owner to add your verified email under User Setup.
          </p>
          <button className="primary" onClick={() => setAdding(true)}>
            Set up school
          </button>
          <button onClick={() => setReload((r) => r + 1)}>
            Refresh access
          </button>
        </section>
      ) : (
        !error && <Loading />
      )}
      {adding && (
        <FormCard
          title="School setup"
          description="Set up the financial year and opening chart of accounts."
          fields={[
            { name: "name", label: "School name" },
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
            setCompanies([{ id, name: values["name"]! }]);

            setAdding(false);
          }}
        />
      )}
    </>
  );
}
