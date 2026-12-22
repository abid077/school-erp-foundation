# School ERP

A clean web-app foundation for a school ERP. The ERP screens, workflows, and data model are left
for you to build with Codex.

## Supabase connection

- Supabase is already connected to this project.
- The app client is available from `@/integrations/supabase/client`.
- The client reads `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` from the environment.
- No ERP tables or row access policies were added; the public schema was empty during setup.
- Never expose a service-role key in browser code.

## Interface

- Colours, light and dark, are tokens at the top of `src/erp/design.css`. Use a token, not a hex
  value, so both themes stay correct.
- `src/erp/shell.tsx` and `shell.css` hold the frame: top bar, menu bar, favourites, recent pages,
  confirmations and keyboard help. The menus come from `src/erp/navigation.ts`.
- Each page has its own address, such as `#/trial-balance`. New pages get one from
  `src/erp/navigation.ts`.

## Development

Use Bun to install and run the project locally:

```sh
bun install
bun run dev
```

Run the test suite with `bun run test`.

## Stack

- TanStack Start
- TypeScript
- React
- Tailwind CSS
- Supabase
