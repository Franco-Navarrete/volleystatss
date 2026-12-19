import { useVolley, type AttackDirection, type AttackSubzone, type AttackZone } from "./volley-store";

type Side = "A" | "B";
const other = (side: Side): Side => (side === "A" ? "B" : "A");

/**
 * Bloqueo ganador del rival: la atacante suma un intento (no un error) y el
 * punto de bloqueo queda a nombre de la bloqueadora del equipo contrario.
 */
export function recordRivalBlock(matchId: string, attackingSide: Side, data: {
  attackerId: string | null;
  blockerId?: string | null;
  attackZone?: AttackZone;
  attackDirection?: AttackDirection;
  attackSubzone?: AttackSubzone;
  isCounter?: boolean;
}) {
  const store = useVolley.getState();
  store.recordAttackAttempt(matchId, attackingSide, data.attackerId, {
    ...(data.attackZone !== undefined ? { attackZone: data.attackZone } : {}),
    ...(data.attackDirection !== undefined ? { attackDirection: data.attackDirection } : {}),
    ...(data.attackSubzone !== undefined ? { attackSubzone: data.attackSubzone } : {}),
    ...(data.isCounter ? { isCounter: true } : {}),
    ...(data.blockerId ? { rivalBlockerId: data.blockerId } : {}),
  });
  useVolley.getState().recordPoint(matchId, other(attackingSide), "block", data.blockerId ?? null);
}

/**
 * Pelota enviada directo al campo rival (sin armado ni ataque): la posesión
 * pasa al rival, la jugada sigue abierta y no se cuenta ataque ni punto.
 */
export function recordDirectBall(matchId: string, side: Side, isCounter = false) {
  useVolley.getState().recordAttackAttempt(matchId, side, null, { freeBall: true, ...(isCounter ? { isCounter: true } : {}) });
}

/** Finta desde la acción rápida: punto de ataque de la jugadora, nunca bloqueo. */
export function recordQuickFinta(matchId: string, side: Side, playerId: string | null) {
  useVolley.getState().recordPoint(matchId, side, "attack", playerId, undefined, undefined, undefined, undefined, "tip");
}
