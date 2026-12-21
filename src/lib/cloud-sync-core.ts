/**
 * Reglas puras de la sincronización con la nube (sin red ni almacenamiento),
 * para poder probarlas de forma aislada.
 */

export type MatchLike = { id: string; status?: string; events?: { id?: string }[] };

type TeamLike = { id: string; leagueId?: string | undefined; players?: { id: string }[] };
type LeagueLike = { id: string };

export type CloudMeta<T extends TeamLike = TeamLike, L extends LeagueLike = LeagueLike> = {
  teams?: T[] | null;
  leagues?: L[] | null;
  customReceptionFormations?: Record<string, unknown> | null;
  matchCategories?: string[] | null;
  referees?: string[] | null;
  scorekeepers?: string[] | null;
};

const ids = (m: MatchLike) => (m.events ?? []).map((e) => e.id ?? "");

/** La copia local continúa a la de la nube: todas las acciones de la nube están, en el mismo orden, al inicio de la local. */
export function isContinuation(cloud: MatchLike, local: MatchLike): boolean {
  const c = ids(cloud);
  const l = ids(local);
  if (c.length > l.length) return false;
  for (let i = 0; i < c.length; i++) if (c[i] !== l[i]) return false;
  return true;
}

export function isStrictlyAhead(cloud: MatchLike, local: MatchLike): boolean {
  return isContinuation(cloud, local) && (local.events?.length ?? 0) > (cloud.events?.length ?? 0);
}

export type HydrationInput<M extends MatchLike> = {
  local: M[];
  /** null = la cuenta todavía no tiene datos en la nube. */
  cloud: M[] | null;
  /** Partidos con cambios locales todavía no confirmados por la nube. */
  pending: ReadonlySet<string>;
  knownRevs: Readonly<Record<string, number>>;
  cloudRevs: Readonly<Record<string, number>>;
  deleted: ReadonlySet<string>;
  /** Solo para dispositivos que venían del guardado anterior: la copia local es más nueva que la nube. */
  localNewer: boolean;
};

export type HydrationPlan<M extends MatchLike> = { matches: M[]; pending: string[]; revs: Record<string, number> };

/**
 * Decide qué copia de cada partido se muestra al abrir la app.
 * La nube manda, salvo en los partidos con cambios locales sin confirmar,
 * que se conservan y quedan en cola para enviarse.
 */
export function planHydration<M extends MatchLike>(input: HydrationInput<M>): HydrationPlan<M> {
  const { local, cloud, pending, knownRevs, cloudRevs, deleted, localNewer } = input;
  const localAlive = local.filter((m) => !deleted.has(m.id));
  if (cloud === null) {
    return { matches: localAlive, pending: localAlive.map((m) => m.id), revs: {} };
  }
  const localById = new Map(localAlive.map((m) => [m.id, m]));
  const matches: M[] = [];
  const nextPending: string[] = [];
  const revs: Record<string, number> = {};
  const seen = new Set<string>();
  for (const c of cloud) {
    if (!c?.id || deleted.has(c.id) || seen.has(c.id)) continue;
    seen.add(c.id);
    const l = localById.get(c.id);
    const cloudRev = cloudRevs[c.id] ?? 0;
    const known = knownRevs[c.id] ?? 0;
    const keepLocal = !!l && (pending.has(c.id) || (known === cloudRev && isStrictlyAhead(c, l)));
    if (keepLocal && l) {
      matches.push(c.status === "finished" && l.status !== "finished" ? { ...l, status: "finished" } : l);
      nextPending.push(c.id);
      revs[c.id] = pending.has(c.id) ? known : cloudRev;
    } else {
      matches.push(c);
      revs[c.id] = cloudRev;
    }
  }
  for (const l of localAlive) {
    if (seen.has(l.id)) continue;
    if (pending.has(l.id) || localNewer) {
      matches.push(l);
      nextPending.push(l.id);
      revs[l.id] = knownRevs[l.id] ?? 0;
    }
  }
  return { matches, pending: nextPending, revs };
}

/** Espera antes de reintentar un guardado fallido: 2 s, 4 s, 8 s, 16 s y luego 30 s. */
export function backoffMs(attempt: number): number {
  return Math.min(30_000, 1000 * 2 ** Math.max(1, attempt));
}

/** Serialización con claves ordenadas: compara datos sin depender del orden en que la base devuelve las claves. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map((v) => stableStringify(v)).join(",")}]`;
  const obj = value as Record<string, unknown>;
  // Un campo vacío (null) equivale a un campo ausente: no cuenta como cambio.
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined && obj[k] !== null).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(",")}}`;
}

function mergeById<T extends { id: string }>(local: T[], remote: T[] | null | undefined): T[] {
  if (!remote || remote.length === 0) return local;
  const localIds = new Set(local.map((x) => x.id));
  return [...local, ...remote.filter((x) => x && !localIds.has(x.id))];
}

function dedupCI(arr: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of arr) {
    const k = v.trim().toLowerCase();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(v.trim());
  }
  return out;
}

/**
 * Une la configuración local (equipos, ligas y listas) con la de la nube:
 * gana lo local y se conserva lo que solo existe en la nube.
 */
export function mergeMeta<T extends TeamLike, L extends LeagueLike>(
  local: Required<{ [K in keyof CloudMeta<T, L>]: NonNullable<CloudMeta<T, L>[K]> }>,
  cloud: CloudMeta<T, L> | null,
  isDeletedLeague: (league: L) => boolean,
) {
  const leagues = mergeById(
    local.leagues.filter((l) => !isDeletedLeague(l)),
    cloud?.leagues?.filter((l) => !isDeletedLeague(l)),
  );
  const validLeagueIds = new Set(leagues.map((l) => l.id));
  const clean = (team: T): T => {
    const seen = new Set<string>();
    const players = (team.players ?? []).filter((p) => {
      if (!p?.id || seen.has(p.id)) return false;
      seen.add(p.id);
      return true;
    });
    const t = players.length === (team.players ?? []).length ? team : { ...team, players };
    return t.leagueId && !validLeagueIds.has(t.leagueId) ? { ...t, leagueId: undefined } : t;
  };
  return {
    teams: mergeById(local.teams.map(clean), cloud?.teams).map(clean),
    leagues,
    customReceptionFormations: { ...(cloud?.customReceptionFormations ?? {}), ...local.customReceptionFormations },
    matchCategories: dedupCI([...local.matchCategories, ...(cloud?.matchCategories ?? [])]),
    referees: dedupCI([...local.referees, ...(cloud?.referees ?? [])]).sort((a, b) => a.localeCompare(b)),
    scorekeepers: dedupCI([...local.scorekeepers, ...(cloud?.scorekeepers ?? [])]).sort((a, b) => a.localeCompare(b)),
  };
}

export type BootBase<T extends { id: string }, L extends { id: string }> = {
  /** Primer valor visto de cada equipo/liga desde que se abrió la app (antes de leer la nube). */
  teams: Map<string, T>;
  leagues: Map<string, L>;
  /** Los que ya estaban en el dispositivo al abrir. */
  startTeamIds: Set<string>;
  startLeagueIds: Set<string>;
  customReceptionFormations: Record<string, unknown>;
  matchCategories: string[];
  referees: string[];
  scorekeepers: string[];
  touched: boolean;
};

const isEmptyValue = (v: unknown) => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);

/**
 * Aplica sobre los elementos de la nube solo los campos que cambiaron en el dispositivo mientras
 * se leía la nube. Un campo vacío o ausente nunca reemplaza un valor existente, y un elemento que
 * la app completó sola (sin cambios posteriores) nunca reemplaza al de la nube.
 */
export function overlayBootEdits<T extends { id: string }>(cloud: T[], local: T[], base: ReadonlyMap<string, T>, startIds: ReadonlySet<string>): T[] {
  const localById = new Map(local.map((x) => [x.id, x]));
  const cloudIds = new Set(cloud.map((x) => x.id));
  const out = cloud.map((c) => {
    const l = localById.get(c.id) as Record<string, unknown> | undefined;
    const b = base.get(c.id) as Record<string, unknown> | undefined;
    if (!l || !b) return c;
    const cr = c as Record<string, unknown>;
    let next = c;
    for (const k of Object.keys(l)) {
      const lv = l[k];
      if (k === "id" || isEmptyValue(lv)) continue;
      const lj = stableStringify(lv);
      if (lj === stableStringify(b[k]) || lj === stableStringify(cr[k])) continue;
      next = { ...next, [k]: lv };
    }
    return next;
  });
  for (const l of local) {
    if (cloudIds.has(l.id)) continue;
    // Solo existe en el dispositivo: se conserva si es nuevo o si se modificó durante la carga.
    const b = base.get(l.id);
    if (!startIds.has(l.id) || !b || stableStringify(l) !== stableStringify(b)) out.push(l);
  }
  return out;
}

type FullMeta<T, L> = {
  teams: T[];
  leagues: L[];
  customReceptionFormations: Record<string, unknown>;
  matchCategories: string[];
  referees: string[];
  scorekeepers: string[];
};

const addedItems = (cloud: string[], local: string[], base: string[]) => {
  const known = new Set(base.map((v) => v.trim().toLowerCase()));
  const added = local.filter((v) => !known.has(v.trim().toLowerCase()));
  return added.length === 0 ? cloud : dedupCI([...cloud, ...added]);
};

/** Datos de la nube más las modificaciones hechas en el dispositivo durante la lectura inicial. */
export function mergeBootMeta<T extends { id: string }, L extends { id: string }>(
  cloud: FullMeta<T, L>,
  local: FullMeta<T, L>,
  base: BootBase<T, L>,
): FullMeta<T, L> {
  const formations = { ...cloud.customReceptionFormations };
  for (const k of Object.keys(local.customReceptionFormations)) {
    const lv = local.customReceptionFormations[k];
    if (isEmptyValue(lv) || stableStringify(lv) === stableStringify(base.customReceptionFormations[k])) continue;
    formations[k] = lv;
  }
  return {
    teams: overlayBootEdits(cloud.teams, local.teams, base.teams, base.startTeamIds),
    leagues: overlayBootEdits(cloud.leagues, local.leagues, base.leagues, base.startLeagueIds),
    customReceptionFormations: formations,
    matchCategories: addedItems(cloud.matchCategories, local.matchCategories, base.matchCategories),
    referees: addedItems(cloud.referees, local.referees, base.referees),
    scorekeepers: addedItems(cloud.scorekeepers, local.scorekeepers, base.scorekeepers),
  };
}

/** Campos ("id:campo") que cambiaron entre dos versiones de una lista de equipos o ligas. */
export function changedFields<T extends { id: string }>(prev: T[], next: T[]): string[] {
  if (prev === next) return [];
  const before = new Map(prev.map((x) => [x.id, x as Record<string, unknown>]));
  const out: string[] = [];
  for (const item of next) {
    const b = before.get(item.id);
    if (!b || b === (item as unknown)) continue;
    const n = item as Record<string, unknown>;
    for (const k of new Set([...Object.keys(b), ...Object.keys(n)])) {
      if (k !== "id" && stableStringify(b[k]) !== stableStringify(n[k])) out.push(`${item.id}:${k}`);
    }
  }
  return out;
}

/**
 * Validación final antes de enviar equipos o ligas: un campo vacío o ausente en el dispositivo nunca
 * reemplaza un valor guardado en la nube, salvo que el usuario lo haya vaciado a mano (`edited`).
 */
export function protectExisting<T extends { id: string }>(next: T[], cloud: T[] | null | undefined, edited: ReadonlySet<string>): T[] {
  if (!cloud || cloud.length === 0) return next;
  const cloudById = new Map(cloud.map((x) => [x.id, x as Record<string, unknown>]));
  return next.map((item) => {
    const c = cloudById.get(item.id);
    if (!c) return item;
    const n = item as Record<string, unknown>;
    let out = item;
    for (const k of Object.keys(c)) {
      if (isEmptyValue(c[k]) || !isEmptyValue(n[k]) || edited.has(`${item.id}:${k}`)) continue;
      out = { ...out, [k]: c[k] };
    }
    return out;
  });
}
