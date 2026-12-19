import type { RotationPosition } from './engine';

/** Coordenadas de apoyo en el suelo, no coordenadas tácticas ni zona de ataque. */
export interface RegulatoryPlacement { position: RotationPosition; x: number; y: number }

export function validateReceivingPositions(placements: RegulatoryPlacement[], context: {
  receiving: boolean; beforeServe: boolean;
}): string[] {
  if (!context.receiving || !context.beforeServe) return [];
  if (placements.length !== 6 || new Set(placements.map(p => p.position)).size !== 6) {
    return ['Se requieren seis posiciones reglamentarias distintas.'];
  }
  if (placements.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y) || p.x < 0 || p.x > 100 || p.y < 0 || p.y > 100)) {
    return ['Los apoyos deben estar dentro del campo.'];
  }
  const byPosition = new Map(placements.map(p => [p.position, p]));
  const issues: string[] = [];
  for (const [left, right] of [[4, 3], [3, 2], [5, 6], [6, 1]] as const) {
    if (byPosition.get(left)!.x > byPosition.get(right)!.x) issues.push(`P${left} debe estar a la izquierda de P${right}.`);
  }
  for (const [front, back] of [[4, 5], [3, 6], [2, 1]] as const) {
    if (byPosition.get(front)!.y > byPosition.get(back)!.y) issues.push(`P${front} debe estar más cerca de la red que P${back}.`);
  }
  return issues;
}