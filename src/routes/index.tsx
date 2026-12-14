import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "School ERP — Project Foundation" },
      {
        name: "description",
        content: "A clean starting point for a school operations system, with Supabase connected.",
      },
      { property: "og:title", content: "School ERP — Project Foundation" },
      {
        property: "og:description",
        content: "A clean starting point for a school operations system, with Supabase connected.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Index() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
          <span className="text-sm font-semibold tracking-[0.18em]">SCHOOL ERP</span>
          <div className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium text-muted-foreground">
            <span className="size-2 rounded-full bg-accent-foreground" aria-hidden="true" />
            Supabase connected
          </div>
        </div>
      </header>

      <main className="mx-auto flex min-h-[calc(100vh-69px)] w-full max-w-6xl flex-col justify-center px-6 py-20">
        <section className="max-w-3xl">
          <p className="inline-flex rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">
            Starter workspace
          </p>
          <h1 className="mt-7 text-5xl font-semibold leading-[1.06] tracking-[-0.045em] sm:text-6xl md:text-7xl">
            The foundation for <span className="text-primary">school operations.</span>
          </h1>
          <p className="mt-6 max-w-2xl text-lg leading-8 text-muted-foreground">
            Your School ERP project is ready for its next step. The app is scaffolded and its
            Supabase connection is in place; no school workflows or data tables have been added.
          </p>
        </section>

        <section aria-label="Project setup status" className="mt-14 grid max-w-4xl gap-4 md:grid-cols-2">
          <article className="rounded-3xl border border-border bg-card p-7 sm:p-8">
            <p className="text-xs font-semibold tracking-[0.16em] text-muted-foreground">01 / PROJECT</p>
            <h2 className="mt-8 text-2xl font-semibold tracking-tight">Starter project created</h2>
            <p className="mt-3 text-sm leading-6 text-muted-foreground">
              A web app foundation is ready for the ERP screens and workflows you plan to add with
              Codex.
            </p>
          </article>

          <article className="rounded-3xl border border-border bg-card p-7 sm:p-8">
            <p className="text-xs font-semibold tracking-[0.16em] text-muted-foreground">02 / DATABASE</p>
            <h2 className="mt-8 text-2xl font-semibold tracking-tight">Supabase connected</h2>
            <p className="mt-3 text-sm leading-6 text-muted-foreground">
              The database is ready to use. Its public schema has no ERP tables or access policies
              yet.
            </p>
          </article>
        </section>

        <div className="mt-10 flex max-w-4xl flex-col gap-2 border-t border-border pt-6 sm:flex-row sm:items-baseline sm:gap-6">
          <p className="shrink-0 text-xs font-semibold uppercase tracking-[0.16em] text-primary">
            Next step
          </p>
          <p className="text-sm leading-6 text-muted-foreground">
            Define your school’s data model and access rules when you begin the ERP work in Codex.
          </p>
        </div>
      </main>
    </div>
  );
}
