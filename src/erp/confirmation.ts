import type { SupabaseClient } from "@supabase/supabase-js";

// Preview and team aliases can require Vercel authentication.
// Keep this URL aligned with the public production domain in Supabase Auth.
const emailRedirectTo = "https://school-erp-foundation.vercel.app/";
type Auth = SupabaseClient["auth"];

export function registerEmail(
  auth: Pick<Auth, "signUp">,
  credentials: { email: string; password: string },
) {
  return auth.signUp({ ...credentials, options: { emailRedirectTo } });
}

export function resendConfirmation(auth: Pick<Auth, "resend">, email: string) {
  return auth.resend({ type: "signup", email, options: { emailRedirectTo } });
}
