import type { Body } from "./model";
export async function operations<T>(op: string, c: string, p: Body) {
  const { supabase } = await import("../integrations/supabase/client");
  const api = supabase as unknown as {
    rpc: (
      name: "school_operations",
      args: { op: string; c: string; p: Body },
    ) => Promise<{ data: T; error: { message: string; code: string } | null }>;
  };
  const { data, error } = await api.rpc("school_operations", { op, c, p });
  if (error)
    throw new Error(
      error.code === "23505" ? "This entry already exists. Refresh the register." : error.message,
    );
  return data;
}
