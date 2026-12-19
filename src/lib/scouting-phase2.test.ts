import { describe, expect, it } from "vitest";
import { resolveAction } from "./rally-result";
import { recordDirectBall, recordQuickFinta, recordRivalBlock } from "./rally-records";
import { computeMatchStats, useVolley, type Match } from "./volley-store";
import { computeRallyContext } from "./rally-phase";
import { currentEditorRotation, editorPlayersByRole, toggleReceiver } from "./formations/reception-editor";
import type { Rotation, TacticalRole } from "./formations/types";

/** Partido de prueba aislado (no toca datos reales); restaura el estado al terminar. */
function withLiveMatch(run: (id: string, match: Match) => void) {
  const previous = useVolley.getState();
  try {
    useVolley.setState({ teams: [], matches: [], leagues: [] });
    const id = useVolley.getState().seedDemoMatch()!;
    const source = useVolley.getState().matches.find((m) => m.id === id)!;
    const match: Match = { ...source, status: "live", events: [], currentSet: 1, sets: [{ number: 1, scoreA: 0, scoreB: 0, finished: false }], initialServingSide: "B", servingSide: "B" };
    useVolley.setState({ matches: [match] });
    run(id, match);
  } finally { useVolley.setState(previous); }
}
const current = () => useVolley.getState().matches[0]!;

describe("C · Bloqueo ganador del rival", () => {
  it("is a rival block result, not an attack error", () => {
    expect(resolveAction("blocked_by_rival", false)).toBe("rival_block");
    expect(resolveAction("blocked_by_rival", true)).toBe("rival_block");
    expect(resolveAction("attack_error", false)).toBe("attack_error");
  });
  it("gives the point and the block to the blocker and no attack error to the attacker", () => {
    withLiveMatch((id, match) => {
      const attacker = match.onCourtA[3]!; const blocker = match.onCourtB[2]!;
      useVolley.getState().recordReception(id, "A", match.onCourtA[0]!, "positive");
      recordRivalBlock(id, "A", { attackerId: attacker, blockerId: blocker, attackZone: 4 });
      const result = current();
      expect(result.sets[0]).toMatchObject({ scoreA: 0, scoreB: 1 });
      const points = result.events.filter((e) => "scoringSide" in e);
      expect(points).toHaveLength(1);
      expect(points[0]).toMatchObject({ type: "block", scoringSide: "B", playerSide: "B", playerId: blocker });
      const stats = computeMatchStats(result);
      expect(stats.players.get(blocker)).toMatchObject({ block: 1 });
      expect(stats.players.get(attacker)?.attackError ?? 0).toBe(0);
      expect(stats.teams.get(result.teamAId)?.attackErrors ?? 0).toBe(0);
      expect(stats.teams.get(result.teamBId)).toMatchObject({ block: 1 });
      expect(result.events.find((e) => "kind" in e && e.kind === "attackAttempt")).toMatchObject({ playerId: attacker, rivalBlockerId: blocker });
    });
  });
});

describe("D · Finta en acción rápida", () => {
  it("is an attack point for the player's team, never a block", () => {
    withLiveMatch((id, match) => {
      const player = match.onCourtB[3]!;
      recordQuickFinta(id, "B", player);
      const result = current();
      expect(result.sets[0]).toMatchObject({ scoreA: 0, scoreB: 1 });
      expect(result.events.at(-1)).toMatchObject({ type: "attack", finishType: "tip", scoringSide: "B", playerId: player });
      const stats = computeMatchStats(result).players.get(player);
      expect(stats).toMatchObject({ attack: 1, block: 0 });
    });
  });
});

describe("E · Pelota directa al campo rival", () => {
  it("keeps the rally open, hands the ball to the rival and counts no attack or point", () => {
    withLiveMatch((id, match) => {
      useVolley.getState().recordReception(id, "A", match.onCourtA[0]!, "negative");
      recordDirectBall(id, "A");
      const result = current();
      expect(result.sets[0]).toMatchObject({ scoreA: 0, scoreB: 0 });
      expect(result.events.filter((e) => "scoringSide" in e)).toHaveLength(0);
      const teams = useVolley.getState().teams;
      const ctx = computeRallyContext(result, { A: teams.find((t) => t.id === result.teamAId)!, B: teams.find((t) => t.id === result.teamBId)! });
      expect(ctx).toMatchObject({ finished: false, currentPhase: "defense", currentPhaseSide: "B" });
      const stats = computeMatchStats(result);
      expect(stats.teams.get(result.teamAId)?.attack ?? 0).toBe(0);
      // La jugada se cierra después con un solo punto.
      useVolley.getState().recordDefense(id, "B", match.onCourtB[5]!, "controlled");
      useVolley.getState().recordPoint(id, "B", "counter_attack", match.onCourtB[3]!);
      expect(current().sets[0]).toMatchObject({ scoreA: 0, scoreB: 1 });
    });
  });
});

describe("F · Recepción sin receptoras", () => {
  it("refuses to remove the last receiver", () => {
    expect(toggleReceiver(["libero"], "libero", false)).toBeNull();
  });
  it("still allows two, three, four or more receivers", () => {
    expect(toggleReceiver(["libero", "outside_back"], "libero", false)).toEqual(["outside_back"]);
    expect(toggleReceiver(["libero"], "outside_front", true)).toEqual(["libero", "outside_front"]);
    expect(toggleReceiver(["libero"], "libero", true)).toEqual(["libero"]);
  });
});

describe("G · Jugadoras del editor de recepción", () => {
  const roles: TacticalRole[] = ["setter", "opposite", "middle_front", "outside_front", "outside_back", "libero"];
  for (const side of ["A", "B"] as const) for (const rotation of [1, 2, 3, 4, 5, 6] as Rotation[]) {
    it(`shows exactly the six players on court for team ${side} in rotation ${rotation}`, () => {
      withLiveMatch((_id, match) => {
        const team = useVolley.getState().teams.find((t) => t.id === (side === "A" ? match.teamAId : match.teamBId))!;
        const onCourt = side === "A" ? match.onCourtA : match.onCourtB;
        const shown = Object.values(editorPlayersByRole({ players: team.players, onCourt }, rotation, roles)).map((p) => p.id);
        expect(shown).toHaveLength(6);
        expect([...shown].sort()).toEqual([...onCourt].sort());
      });
    });
  }
  it("starts on the team's real rotation and follows it after rotating", () => {
    withLiveMatch((_id, match) => {
      const team = useVolley.getState().teams.find((t) => t.id === match.teamAId)!;
      const before = currentEditorRotation({ players: team.players, onCourt: match.onCourtA });
      const rotated = [...match.onCourtA.slice(1), match.onCourtA[0]!];
      const after = currentEditorRotation({ players: team.players, onCourt: rotated });
      expect(before).not.toBeNull();
      expect(after).not.toBe(before);
    });
  });
  it("shows nobody rather than reference numbers when the lineup is incomplete", () => {
    withLiveMatch((_id, match) => {
      const team = useVolley.getState().teams.find((t) => t.id === match.teamAId)!;
      expect(editorPlayersByRole({ players: team.players, onCourt: match.onCourtA.slice(0, 5) }, 1, roles)).toEqual({});
    });
  });
});
