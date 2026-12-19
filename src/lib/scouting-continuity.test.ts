import { describe, expect, it } from 'vitest';
import { receptionFlow } from './reception-flow';
import { useVolley, replayMatch, computeReceptionStats } from './volley-store';
import { resolveFormation, getRotationFromCourt } from './formations/engine';
import { validateReceivingPositions } from './formations/position-validation';
import type { Rotation, TacticalRole } from './formations/types';

const lineup = { setter: 's', opposite: 'o', middle1: 'm1', middle2: 'm2', outside1: 'p1', outside2: 'p2', liberoReplaces: 'none' as const };
const baseCourt = ['s', 'p1', 'm1', 'o', 'p2', 'm2'];
const positions = [ { position: 1 as const, x: 80, y: 80 }, { position: 2 as const, x: 80, y: 20 }, { position: 3 as const, x: 50, y: 20 }, { position: 4 as const, x: 20, y: 20 }, { position: 5 as const, x: 20, y: 80 }, { position: 6 as const, x: 50, y: 80 } ];
const context = { receiving: true, beforeServe: true };

describe('Regulatory order is separate from tactics', () => {
  it('validates relative front/back and left/right positions', () => {
    expect(validateReceivingPositions(positions, context)).toEqual([]);
    expect(validateReceivingPositions(positions.map(p => p.position === 4 ? { ...p, x: 90 } : p), context)).toContain('P4 debe estar a la izquierda de P3.');
    expect(validateReceivingPositions(positions.map(p => p.position === 2 ? { ...p, y: 90 } : p), context)).toContain('P2 debe estar más cerca de la red que P1.');
  });
  it('never flags tactical movement after serve or for the serving side', () => {
    const moved = positions.map(p => ({ ...p, x: 100 - p.x, y: 100 - p.y }));
    expect(validateReceivingPositions(moved, { receiving: true, beforeServe: false })).toEqual([]);
    expect(validateReceivingPositions(moved, { receiving: false, beforeServe: true })).toEqual([]);
  });
  it('rejects incomplete positions and out-of-field supports', () => {
    expect(validateReceivingPositions(positions.slice(1), context)).toHaveLength(1);
    expect(validateReceivingPositions(positions.map(p => ({ ...p, x: -1 })), context)).toHaveLength(1);
  });
  for (const rotation of [1, 2, 3, 4, 5, 6] as Rotation[]) it(`shows six unique real players in rotation ${rotation}`, () => {
    const court = [...baseCourt];
    while (getRotationFromCourt(court, 's') !== rotation) court.push(court.shift()!);
    const before = [...court];
    for (const phase of ['attack', 'reception'] as const) {
      const formation = resolveFormation({ system: '5-1', rotation, lineup, onCourt: court, phase });
      expect(formation.slots).toHaveLength(6);
      expect(new Set(formation.slots.map(s => s.playerId)).size).toBe(6);
      expect(formation.frontRow).toHaveLength(3);
      expect(formation.backRow).toHaveLength(3);
    }
    expect(court).toEqual(before);
  });
  it('does not mutate incomplete official lineups', () => {
    const court = ['s'];
    expect(resolveFormation({ system: '5-1', rotation: 1, lineup, onCourt: court }).slots).toEqual([]);
    expect(court).toEqual(['s']);
  });
  for (const count of [2, 3, 4]) it(`configures ${count} receivers without changing rotation`, () => {
    const receivers = (['outside_front', 'outside_back', 'middle_back', 'opposite'] as TacticalRole[]).slice(0, count);
    const plan = { receivers, positions: { setter: { x: 75, y: 15 } } };
    const formation = resolveFormation({ system: '5-1', rotation: 1, lineup, onCourt: baseCourt, phase: 'reception', receptionPlan: plan });
    expect(formation.receptionPlan?.receivers).toHaveLength(count);
    expect(formation.slots.find(s => s.role === 'setter')).toMatchObject({ x: 75, y: 15, rotationPosition: 1 });
  });
});

describe('Contact continuity and scoring', () => {
  for (const rating of ['double_positive', 'positive', 'neutral', 'negative', 'double_negative'] as const) it(`${rating} continues to the second touch`, () => {
    expect(receptionFlow(rating).proceed).toBe(true);
  });
  it('keeps the existing direct-serve-point result', () => expect(receptionFlow('overpass').proceed).toBe(false));
  it('rotates only the team recovering serve and updates its real server', () => {
    const previous = useVolley.getState();
    try {
      useVolley.setState({ teams: [], matches: [], leagues: [] });
      const id = useVolley.getState().seedDemoMatch();
      const source = useVolley.getState().matches.find(m => m.id === id)!;
      const match = { ...source, events: [], initialServingSide: 'A' as const, servingSide: 'A' as const };
      const a = [...match.startingLineupA]; const b = [...match.startingLineupB];
      const point = { id: 'p', scoringSide: 'B' as const, playerSide: 'B' as const, playerId: b[1]!, type: 'rotation_attack' as const, setNumber: 1, timestamp: 1 };
      const first = replayMatch({ ...match, events: [point] });
      expect(first.onCourtA).toEqual(a);
      expect(first.onCourtB).toEqual([...b.slice(1), b[0]]);
      expect(first.servingSide).toBe('B');
      expect(first.onCourtB[0]).toBe(b[1]);
      const second = replayMatch({ ...match, events: [point, { ...point, id: 'p2' }] });
      expect(second.onCourtB).toEqual(first.onCourtB);
      expect(second.sets[0]?.scoreB).toBe(2);
    } finally { useVolley.setState(previous); }
  });
  for (const rating of ['negative', 'double_negative'] as const) it(`preserves ${rating}, emergency setter, actual attacker and one final point`, () => {
    const previous = useVolley.getState();
    try {
      useVolley.setState({ teams: [], matches: [], leagues: [] });
      const id = useVolley.getState().seedDemoMatch()!;
      const source = useVolley.getState().matches.find(m => m.id === id)!;
      useVolley.setState({ matches: [{ ...source, status: 'live', events: [] }] });
      const receiver = source.onCourtA[0]!; const setter = source.onCourtA[1]!; const attacker = source.onCourtA[2]!;
      useVolley.getState().recordReception(id, 'A', receiver, rating);
      expect(useVolley.getState().matches[0]!.events).toHaveLength(1);
      useVolley.getState().recordSetting(id, 'A', { setterId: setter, quality: '!', attackZone: 'z4', attackerId: attacker, attackResult: 'point', receptionQuality: receptionFlow(rating).quality });
      useVolley.getState().recordPoint(id, 'A', 'rotation_attack', attacker);
      const result = useVolley.getState().matches[0]!;
      expect(result.events[1]).toMatchObject({ kind: 'setting', setterId: setter, attackerId: attacker, receptionQuality: rating === 'negative' ? '-' : '=' });
      expect(result.sets[0]?.scoreA).toBe(1);
      const stats = computeReceptionStats(result.events);
      expect(stats.get(receiver)).toMatchObject(rating === 'negative' ? { negative: 1 } : { doubleNegative: 1 });
    } finally { useVolley.setState(previous); }
  });
  it('gives the rival exactly one point when the attack after a negative reception fails', () => {
    const previous = useVolley.getState();
    try {
      useVolley.setState({ teams: [], matches: [], leagues: [] });
      const id = useVolley.getState().seedDemoMatch()!;
      const source = useVolley.getState().matches.find(m => m.id === id)!;
      useVolley.setState({ matches: [{ ...source, status: 'live', events: [] }] });
      useVolley.getState().recordReception(id, 'A', source.onCourtA[0]!, 'negative');
      useVolley.getState().recordPoint(id, 'A', 'attack_error', source.onCourtA[2]!);
      const result = useVolley.getState().matches[0]!;
      expect(result.sets[0]).toMatchObject({ scoreA: 0, scoreB: 1 });
    } finally { useVolley.setState(previous); }
  });
});
