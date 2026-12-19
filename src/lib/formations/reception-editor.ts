import type { Player, PlayerPosition } from "@/lib/volley-store";
import { getRotationFromCourt, inferLineupFromPlayers, resolveFormation } from "./engine";
import type { Rotation, TacticalRole } from "./types";

export const MIN_RECEIVERS_MESSAGE = "La recepción necesita al menos una receptora.";

/** Devuelve la nueva lista de receptoras o `null` si quedaría vacía (no se guarda). */
export function toggleReceiver(receivers: TacticalRole[], role: TacticalRole, checked: boolean): TacticalRole[] | null {
  const next = checked
    ? (receivers.includes(role) ? receivers : [...receivers, role])
    : receivers.filter((r) => r !== role);
  return next.length === 0 ? null : next;
}

export interface EditorCourtInput {
  players: Player[];
  /** Seis en cancha en orden de rotación real [P1..P6]. */
  onCourt: string[];
  liberoIds?: string[];
  setRoles?: Record<string, PlayerPosition>;
}

/** Rotación 5-1 real del equipo (posición de su armadora), o null si no se puede determinar. */
export function currentEditorRotation(input: EditorCourtInput): Rotation | null {
  if (input.onCourt.length !== 6) return null;
  const lineup = inferLineupFromPlayers(input.players, input.onCourt, input.liberoIds ?? [], input.setRoles ?? {});
  return getRotationFromCourt(input.onCourt, lineup.setter);
}

/**
 * Jugadora real en cancha para cada ficha del editor en la rotación pedida.
 * Usa siempre a las seis que están jugando; nunca números de referencia del plantel.
 */
export function editorPlayersByRole(input: EditorCourtInput, rotation: Rotation, roles: TacticalRole[]): Partial<Record<TacticalRole, Player>> {
  const { players, onCourt } = input;
  if (onCourt.length !== 6 || new Set(onCourt).size !== 6) return {};
  const setRoles = input.setRoles ?? {};
  const lineup = inferLineupFromPlayers(players, onCourt, input.liberoIds ?? [], setRoles);
  const court = [...onCourt];
  for (let i = 0; i < 6 && getRotationFromCourt(court, lineup.setter) !== rotation; i++) court.push(court.shift()!);
  const resolved = resolveFormation({
    system: "5-1", rotation, lineup, phase: "reception", onCourt: court,
    liberoOnCourt: !!lineup.libero && court.includes(lineup.libero), setRoles,
  });
  const byId = new Map(players.map((p) => [p.id, p]));
  const out: Partial<Record<TacticalRole, Player>> = {};
  const used = new Set<string>();
  for (const role of roles) {
    const id = resolved.slots.find((s) => s.role === role)?.playerId;
    const player = id ? byId.get(id) : undefined;
    if (player && onCourt.includes(player.id) && !used.has(player.id)) { out[role] = player; used.add(player.id); }
  }
  // Fichas sin jugadora resuelta: completar con las que están en cancha y aún no se mostraron.
  for (const role of roles) {
    if (out[role]) continue;
    const id = onCourt.find((pid) => !used.has(pid) && byId.has(pid));
    const player = id ? byId.get(id) : undefined;
    if (player) { out[role] = player; used.add(player.id); }
  }
  return out;
}
