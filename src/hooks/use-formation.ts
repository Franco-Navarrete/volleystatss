import { useMemo } from "react";
import type { Match, Team } from "@/lib/volley-store";
import { useVolley } from "@/lib/volley-store";
import {
  getRotationFromCourt,
  inferLineupFromPlayers,
  resolveFormation,
  type FormationPhase,
  type ResolvedFormation,
} from "@/lib/formations/engine";
import type { TacticalSystem } from "@/lib/formations/types";

/**
 * Devuelve la formación resuelta para un equipo en su rotación actual.
 * `phase` define qué plantilla usar:
 *   - "reception" → formación en W para recibir el saque
 *   - "attack"    → formación natural de ataque (opp@2 / mid@3 / out@4)
 * Retorna `null` si no se puede determinar (sin armadora en cancha).
 */
export function useFormation(
  match: Match | undefined | null,
  team: Team | undefined | null,
  side: "A" | "B",
  system: TacticalSystem = "5-1",
  phase: FormationPhase = "attack",
): ResolvedFormation | null {
  const customs = useVolley((s) => s.customReceptionFormations);
  return useMemo(() => {
    if (!match || !team) return null;
    const onCourt = side === "A" ? match.onCourtA : match.onCourtB;
    if (!onCourt || onCourt.length === 0) return null;
    const designatedLiberoIds = (side === "A"
      ? [match.liberoA1Id, match.liberoA2Id]
      : [match.liberoB1Id, match.liberoB2Id]
    ).filter(Boolean) as string[];
    const setRoles = match.setPlayerRoles?.[match.currentSet] ?? {};
    const lineup = inferLineupFromPlayers(team.players, onCourt, designatedLiberoIds, setRoles);
    const rotation = getRotationFromCourt(onCourt, lineup.setter);
    if (!rotation) return null;
    const liberoOnCourt = !!lineup.libero && onCourt.includes(lineup.libero);
    return resolveFormation({
      system,
      rotation,
      lineup,
      phase,
      onCourt,
      liberoOnCourt,
      setRoles,
      receptionPlan: phase === 'reception' ? team.receptionPlans?.[rotation] : undefined,
      customs: phase === "reception" ? customs : undefined,
    });
  }, [match, team, side, system, phase, customs]);
}
