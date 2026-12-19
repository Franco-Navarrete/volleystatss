import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useIsAdmin } from "@/hooks/use-auth";

import type { Match, Team, League } from "@/lib/volley-store";

interface AppStateData {
  teams?: Team[];
  matches?: Match[];
  leagues?: League[];
}

interface MergedAppState {
  matches: Match[];
  teams: Team[];
  leagues: League[];
}

/** Mínimo entre dos descargas provocadas por cambios de otras cuentas. */
const REFRESH_THROTTLE_MS = 60_000;

/**
 * Para administradores: trae los `app_state` de todos los usuarios y los une
 * por id. Es una lectura pesada (todas las cuentas), por eso solo se usa en
 * los listados, no se repite por reloj corto y los avisos en vivo se agrupan.
 * La pantalla de un partido usa `useAdminMatchState`, que trae solo ese partido.
 */
export function useAllUsersAppState(options: { enabled?: boolean } = {}) {
  const { isAdmin, user, checking } = useIsAdmin();
  const isSuperAdmin = user?.email === "franco.e.navarrete@gmail.com";
  const enabled = (options.enabled ?? true) && !checking && (isAdmin || isSuperAdmin);
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!enabled) return;
    let last = Date.now();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const refresh = () => {
      if (timer) return;
      const wait = Math.max(0, REFRESH_THROTTLE_MS - (Date.now() - last));
      timer = setTimeout(() => {
        timer = null;
        last = Date.now();
        void queryClient.invalidateQueries({ queryKey: ["admin-all-app-state"] });
      }, wait);
    };
    const channel = supabase
      .channel(`admin-app-state-live-${crypto.randomUUID()}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "app_state" }, refresh)
      .subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, [enabled, queryClient]);

  return useQuery<MergedAppState>({
    queryKey: ["admin-all-app-state"],
    enabled,
    staleTime: REFRESH_THROTTLE_MS,
    // Respaldo lento por si el canal en vivo se cae.
    refetchInterval: enabled ? 5 * 60_000 : false,
    refetchOnWindowFocus: true,

    queryFn: async () => {
      const { data, error } = await supabase.from("app_state").select("data");
      if (error) throw error;
      const matches = new Map<string, Match>();
      const teams = new Map<string, Team>();
      const leagues = new Map<string, League>();
      for (const row of data ?? []) {
        const d = (row.data as AppStateData | null) ?? {};
        for (const m of d.matches ?? []) if (m?.id && !matches.has(m.id)) matches.set(m.id, m);
        for (const t of d.teams ?? []) if (t?.id && !teams.has(t.id)) teams.set(t.id, t);
        for (const l of d.leagues ?? []) if (l?.id && !leagues.has(l.id)) leagues.set(l.id, l);
      }
      return {
        matches: [...matches.values()],
        teams: [...teams.values()],
        leagues: [...leagues.values()],
      };
    },
  });
}

/**
 * Para el super administrador que abre un partido de otra cuenta: trae solo
 * ese partido y sus dos equipos (la base valida el rol), en lugar de todas las cuentas.
 */
export function useAdminMatchState(matchId: string, wanted: boolean) {
  const { isAdmin, user, checking } = useIsAdmin();
  const isSuperAdmin = user?.email === "franco.e.navarrete@gmail.com";
  const enabled = wanted && !!matchId && !checking && (isAdmin || isSuperAdmin);
  return useQuery<MergedAppState>({
    queryKey: ["admin-match-state", matchId],
    enabled,
    staleTime: 5_000,
    refetchInterval: enabled ? 10_000 : false,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("admin_get_match", { _match: matchId });
      if (error) throw error;
      const found = data as unknown as { match?: Match; teams?: Team[] } | null;
      return { matches: found?.match ? [found.match] : [], teams: found?.teams ?? [], leagues: [] };
    },
  });
}
