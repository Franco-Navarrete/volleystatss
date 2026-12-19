import { supabase } from "@/integrations/supabase/client";

export type AppRole = "admin" | "coach" | "player";

let cache: { userId: string; role: AppRole; at: number } | null = null;

/** Rol de navegación del usuario actual (la seguridad real la aplican las políticas de la base). */
export async function getMyAppRole(userId: string): Promise<AppRole> {
  if (cache && cache.userId === userId && Date.now() - cache.at < 60_000) return cache.role;
  // Un corte breve del servicio no debe sacar a la persona de su pantalla: se reintenta
  // y, si sigue sin responder, se conserva el último rol verificado en esta sesión.
  let data: unknown = null;
  let error: unknown = null;
  for (const wait of [0, 500, 1500]) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    ({ data, error } = await supabase.rpc("get_my_app_role"));
    if (!error) break;
  }
  // Si nunca se pudo verificar, se asume el rol con menos permisos y no se guarda en caché.
  if (error) return cache && cache.userId === userId ? cache.role : "player";
  const role: AppRole = data === "admin" || data === "player" ? data : "coach";
  cache = { userId, role, at: Date.now() };
  return role;
}

export function clearAppRoleCache() {
  cache = null;
}
