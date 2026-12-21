import { supabase } from "@/integrations/supabase/client";
import {
  useVolley,
  type Match,
  type Team,
  type League,
  type CustomReceptionFormations,
} from "./volley-store";
import { isDeletedLeagueCandidate } from "@/lib/league-deletions";
import { getDeletedMatchIds } from "@/lib/match-deletions";
import { backoffMs, changedFields, isContinuation, mergeBootMeta, mergeMeta, planHydration, protectExisting, stableStringify, type BootBase, type CloudMeta } from "./cloud-sync-core";
import { useCloudSyncStatus, type SyncConflict, type SyncPhase } from "./cloud-sync-status";

/**
 * Sincronización con la nube.
 *
 * - Cada partido se guarda por separado y solo cuando cambió (no se reenvía la cuenta entera).
 * - Un cambio queda "pendiente" hasta que la nube confirma el guardado; la lista de pendientes
 *   se conserva en el dispositivo, así que sobrevive a cortes de conexión y recargas.
 * - Los guardados fallidos se reintentan solos; cada envío lleva un identificador de operación
 *   para que un reintento nunca se aplique dos veces.
 * - Si otro dispositivo guardó una versión distinta del mismo partido, no se pisa: se avisa.
 */

type CloudData = {
  teams?: Team[];
  matches?: Match[];
  leagues?: League[];
  customReceptionFormations?: CustomReceptionFormations;
  matchCategories?: string[];
  referees?: string[];
  scorekeepers?: string[];
};

type Inflight = { matchId: string; op: string; baseRev: number; match: Match; seq?: number };
type Conflict = { kind: "conflict" | "rejected"; rev: number; cloud: Match | null; message?: string };
type SaveResult = { status: "saved" | "duplicate" | "conflict" | "deleted"; rev?: number; updatedAt?: string; match?: Match; forcedFinished?: boolean };

const LOCAL_TS_KEY = "vstats:lastLocalChange";
const outboxKey = (u: string) => `vstats:syncOutbox:${u}`;
const revsKey = (u: string) => `vstats:matchRevs:${u}`;
const inflightKey = (u: string) => `vstats:syncInflight:${u}`;
const sessionOnlyKey = (u: string) => `vstats:sessionOnly:${u}`;
const SAVE_TIMEOUT_MS = 20_000;
const LOAD_TIMEOUT_MS = 30_000;
const DEBOUNCE_MS = 250;
const META_SELECT =
  "teams:data->teams,leagues:data->leagues,customReceptionFormations:data->customReceptionFormations,matchCategories:data->matchCategories,referees:data->referees,scorekeepers:data->scorekeepers";

let startedFor: string | null = null;
let generation = 0;
let unsubscribe: (() => void) | null = null;
/** Verdadero solo mientras aplicamos al estado local datos que vienen de la nube. */
let applyingRemote = false;
let hydrated = false;
let hydrating = false;
/** Dispositivo que venía del guardado anterior (sin lista de pendientes). */
let legacyStart = false;
/** Había datos en este dispositivo al abrir la app (antes de cualquier lectura). */
let hadLocalAtStart = false;
/** Momento del último cambio local registrado en una sesión anterior. */
let startLocalTs = 0;
/**
 * Mientras no termina la lectura inicial de la nube, los cambios de equipos, ligas y listas no se
 * marcan para guardar: se anotan acá junto con el primer valor visto de cada elemento. Al terminar
 * la lectura, solo lo que cambió respecto de ese primer valor se aplica sobre los datos de la nube.
 */
let boot: BootBase<Team, League> | null = null;
let loadError: string | null = null;
let pendingMatches = new Set<string>();
/** Contador de cambios por partido: un guardado solo limpia el pendiente si nada cambió mientras viajaba. */
let dirtySeq = new Map<string, number>();
const bumpSeq = (id: string) => dirtySeq.set(id, (dirtySeq.get(id) ?? 0) + 1);
let pendingMeta = false;
let metaSeq = 0;
/**
 * Partidos y equipos que este dispositivo recibió de una sesión compartida y que no pertenecen a la
 * copia general de esta cuenta: se muestran, pero nunca se guardan en ella.
 */
let sessionOnly = { matches: new Set<string>(), teams: new Set<string>() };
/** La app completó equipos o ligas por su cuenta: se guardan recién junto con el próximo cambio real del usuario. */
let mirrorDirty = false;
/** Campos de equipos y ligas que el usuario modificó a mano ("id:campo") y todavía no se confirmaron. */
let editedFields = new Set<string>();
let syncedMetaJson: string | null = null;
let knownRevs: Record<string, number> = {};
let conflicts = new Map<string, Conflict>();
let inflight: Inflight | null = null;
let flushing = false;
let attempts = 0;
let lastError: string | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let loadTimer: ReturnType<typeof setTimeout> | null = null;
let listeners: (() => void) | null = null;

const hasStorage = () => typeof localStorage !== "undefined";
const isOnline = () => typeof navigator === "undefined" || navigator.onLine;

function readJson<T>(key: string): T | null {
  if (!hasStorage()) return null;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
function writeJson(key: string, value: unknown) {
  if (!hasStorage()) return;
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Sin espacio en el dispositivo: el dato sigue en memoria durante esta sesión.
  }
}
function getLocalTs(): number {
  if (!hasStorage()) return 0;
  return Number(localStorage.getItem(LOCAL_TS_KEY)) || 0;
}
function setLocalTs(ts: number) {
  if (hasStorage()) localStorage.setItem(LOCAL_TS_KEY, String(ts));
}

function persistOutbox() {
  if (!startedFor) return;
  writeJson(outboxKey(startedFor), { matchIds: [...pendingMatches], meta: pendingMeta, edited: [...editedFields] });
}
function persistSessionOnly() {
  if (!startedFor) return;
  writeJson(sessionOnlyKey(startedFor), { matches: [...sessionOnly.matches], teams: [...sessionOnly.teams] });
}
function persistRevs() {
  if (startedFor) writeJson(revsKey(startedFor), knownRevs);
}
function persistInflight() {
  if (!startedFor) return;
  writeJson(inflightKey(startedFor), inflight ? { matchId: inflight.matchId, op: inflight.op, baseRev: inflight.baseRev, match: inflight.match } : null);
}

function hasPending() {
  return pendingMatches.size > 0 || pendingMeta || inflight !== null;
}

function publish(extra: { lastSavedAt?: number; lastSaveMs?: number } = {}) {
  let phase: SyncPhase;
  if (!startedFor) phase = "idle";
  else if (!hydrated) phase = loadError ? "load-error" : "loading";
  else if (conflicts.size > 0) phase = "conflict";
  else if (!hasPending()) phase = "saved";
  else if (!isOnline()) phase = "offline";
  else if (attempts > 0) phase = "error";
  else if (flushing) phase = "saving";
  else phase = "pending";
  const local = useVolley.getState().matches;
  const list: SyncConflict[] = [...conflicts.entries()].map(([matchId, c]) => ({
    matchId,
    kind: c.kind,
    cloudEvents: c.cloud?.events?.length ?? 0,
    localEvents: local.find((m) => m.id === matchId)?.events?.length ?? 0,
    ...(c.message ? { message: c.message } : {}),
  }));
  const ids = new Set(pendingMatches);
  if (inflight) ids.add(inflight.matchId);
  useCloudSyncStatus.setState({
    phase,
    pendingMatchIds: [...ids],
    pendingMeta,
    conflicts: list,
    lastError: loadError ?? lastError,
    attempts,
    ...extra,
  });
}

type VolleyData = ReturnType<typeof useVolley.getState>;
function applyRemote(update: Partial<VolleyData> | ((s: VolleyData) => Partial<VolleyData>)) {
  applyingRemote = true;
  try {
    useVolley.setState(update);
  } finally {
    applyingRemote = false;
  }
}

/** Anota el primer valor visto de cada equipo y liga mientras todavía se lee la nube. */
function noteBootBase(next: VolleyData) {
  if (hydrated || !boot) return;
  for (const t of next.teams) if (!boot.teams.has(t.id)) boot.teams.set(t.id, t);
  for (const l of next.leagues) if (!boot.leagues.has(l.id)) boot.leagues.set(l.id, l);
}

const metaChanged = (next: VolleyData, prev: VolleyData) =>
  next.teams !== prev.teams ||
  next.leagues !== prev.leagues ||
  next.customReceptionFormations !== prev.customReceptionFormations ||
  next.matchCategories !== prev.matchCategories ||
  next.referees !== prev.referees ||
  next.scorekeepers !== prev.scorekeepers;

/**
 * Aplica datos que la app trae sola de la nube (lista de equipos y ligas). Nunca cuentan como una
 * modificación del usuario, ni antes ni después de la lectura inicial: no disparan ningún guardado.
 * `ownTeamIds` son los equipos que esa lista trae completos.
 */
export function applyCloudData(update: Partial<VolleyData> | ((s: VolleyData) => Partial<VolleyData>), ownTeamIds?: Iterable<string>) {
  const prev = useVolley.getState();
  applyRemote(update);
  const next = useVolley.getState();
  if (ownTeamIds) {
    let removed = false;
    for (const id of ownTeamIds) removed = sessionOnly.teams.delete(id) || removed;
    if (removed) persistSessionOnly();
  }
  noteBootBase(next);
  if (hydrated && metaChanged(next, prev)) mirrorDirty = stableStringify(localMeta()) !== syncedMetaJson;
}

/**
 * Aplica datos de una sesión compartida. Los partidos y equipos que así aparecen por primera vez en
 * el dispositivo no son de la copia general de esta cuenta y no se guardan en ella.
 */
export function applySessionData(update: Partial<VolleyData> | ((s: VolleyData) => Partial<VolleyData>)) {
  const prev = useVolley.getState();
  applyRemote(update);
  const next = useVolley.getState();
  let added = false;
  if (next.matches !== prev.matches) {
    const before = new Set(prev.matches.map((m) => m.id));
    for (const m of next.matches) if (!before.has(m.id)) { sessionOnly.matches.add(m.id); added = true; }
  }
  if (next.teams !== prev.teams) {
    const before = new Set(prev.teams.map((t) => t.id));
    for (const t of next.teams) if (!before.has(t.id)) { sessionOnly.teams.add(t.id); added = true; }
  }
  if (added) persistSessionOnly();
  noteBootBase(next);
}

/** Este partido solo existe en una sesión compartida: no forma parte de la copia general de esta cuenta. */
export function isSessionOnlyMatch(matchId: string) {
  return sessionOnly.matches.has(matchId);
}

function localMeta() {
  const s = useVolley.getState();
  return {
    teams: sessionOnly.teams.size ? s.teams.filter((t) => !sessionOnly.teams.has(t.id)) : s.teams,
    leagues: s.leagues,
    customReceptionFormations: (s.customReceptionFormations ?? {}) as Record<string, unknown>,
    matchCategories: s.matchCategories ?? [],
    referees: s.referees ?? [],
    scorekeepers: s.scorekeepers ?? [],
  };
}

function errorText(e: unknown): string {
  if (e && typeof e === "object" && "message" in e && typeof (e as { message: unknown }).message === "string") {
    return (e as { message: string }).message;
  }
  return "Error de conexión";
}

function scheduleFlush(delay = DEBOUNCE_MS) {
  const userId = startedFor;
  if (!userId) return;
  if (flushTimer) clearTimeout(flushTimer);
  const gen = generation;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flush(userId, gen);
  }, delay);
}

function scheduleRetry() {
  const userId = startedFor;
  if (!userId) return;
  if (retryTimer) clearTimeout(retryTimer);
  const gen = generation;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void flush(userId, gen);
  }, backoffMs(attempts));
}

async function loadCloud(userId: string) {
  const [state, revs] = await Promise.all([
    supabase.from("app_state").select("data, updated_at").eq("user_id", userId).abortSignal(AbortSignal.timeout(LOAD_TIMEOUT_MS)).maybeSingle(),
    supabase.from("match_sync_state").select("match_id, rev").eq("user_id", userId).abortSignal(AbortSignal.timeout(LOAD_TIMEOUT_MS)),
  ]);
  if (state.error) throw state.error;
  if (revs.error) throw revs.error;
  const cloudRevs: Record<string, number> = {};
  for (const r of revs.data ?? []) cloudRevs[r.match_id] = Number(r.rev) || 0;
  return {
    cloud: (state.data?.data as CloudData | null) ?? null,
    cloudTs: state.data?.updated_at ? Date.parse(state.data.updated_at) : 0,
    cloudRevs,
  };
}

/** Lee la nube y la combina con lo local. Nunca sube la copia local si la lectura falló. */
async function hydrate(userId: string, gen: number) {
  if (hydrating || hydrated) return;
  if (loadTimer) clearTimeout(loadTimer);
  loadTimer = null;
  let loaded: Awaited<ReturnType<typeof loadCloud>>;
  let deleted: Set<string>;
  hydrating = true;
  try {
    [loaded, deleted] = await Promise.all([loadCloud(userId), getDeletedMatchIds()]);
  } catch (e) {
    hydrating = false;
    if (gen !== generation) return;
    loadError = errorText(e);
    attempts += 1;
    publish();
    loadTimer = setTimeout(() => void hydrate(userId, gen), backoffMs(attempts));
    return;
  }
  hydrating = false;
  if (gen !== generation) return;
  loadError = null;
  attempts = 0;
  const { cloud, cloudTs, cloudRevs } = loaded;
  const st = useVolley.getState();
  const legacy = legacyStart;
  // Lo que ya está en la copia general de la cuenta deja de ser "solo de la sesión".
  for (const m of cloud?.matches ?? []) sessionOnly.matches.delete(m.id);
  for (const t of cloud?.teams ?? []) sessionOnly.teams.delete(t.id);
  const sessionMatches = st.matches.filter((m) => sessionOnly.matches.has(m.id) && !deleted.has(m.id));
  const sessionTeams = st.teams.filter((t) => sessionOnly.teams.has(t.id));
  // Solo cuenta lo que ya estaba en el dispositivo al abrir: lo que la app completó sola
  // durante la carga no convierte a esta copia en "más nueva" que la nube.
  const localNewer = legacy && hadLocalAtStart && startLocalTs > cloudTs;
  const plan = planHydration({
    local: st.matches.filter((m) => !sessionOnly.matches.has(m.id)),
    cloud: cloud ? (cloud.matches ?? []) : null,
    pending: pendingMatches,
    knownRevs,
    cloudRevs,
    deleted,
    localNewer,
  });
  // pendingMeta acá solo puede venir de una sesión anterior (cambios reales sin confirmar).
  // En una cuenta sin datos en la nube solo cuenta lo que el usuario dejó pendiente o lo que traía un
  // dispositivo del guardado anterior; lo que la app completó sola no es un cambio del usuario.
  const keepLocalMeta = cloud === null ? pendingMeta || (legacy && hadLocalAtStart) : pendingMeta || localNewer;
  const matches = [...plan.matches, ...sessionMatches];
  const base = boot;
  boot = null;
  let cloudMetaJson: string | null = null;
  let bootEdits = false;
  if (cloud && !keepLocalMeta) {
    const cloudMeta = {
      teams: cloud.teams ?? [],
      leagues: cloud.leagues ?? [],
      customReceptionFormations: (cloud.customReceptionFormations ?? {}) as Record<string, unknown>,
      matchCategories: cloud.matchCategories ?? base?.matchCategories ?? st.matchCategories ?? [],
      referees: cloud.referees ?? base?.referees ?? st.referees ?? [],
      scorekeepers: cloud.scorekeepers ?? base?.scorekeepers ?? st.scorekeepers ?? [],
    };
    cloudMetaJson = stableStringify(cloudMeta);
    const merged = base?.touched ? mergeBootMeta<Team, League>(cloudMeta, localMeta(), base) : cloudMeta;
    bootEdits = merged !== cloudMeta && stableStringify(merged) !== cloudMetaJson;
    const mergedIds = new Set(merged.teams.map((t) => t.id));
    applyRemote({
      matches,
      teams: [...merged.teams, ...sessionTeams.filter((t) => !mergedIds.has(t.id))],
      leagues: merged.leagues,
      customReceptionFormations: merged.customReceptionFormations as CustomReceptionFormations,
      matchCategories: merged.matchCategories,
      referees: merged.referees,
      scorekeepers: merged.scorekeepers,
    });
  } else {
    applyRemote({ matches });
  }
  pendingMatches = new Set(plan.pending);
  if (inflight && !pendingMatches.has(inflight.matchId)) {
    inflight = null;
    persistInflight();
  }
  pendingMeta = keepLocalMeta || bootEdits;
  if (bootEdits) metaSeq += 1;
  knownRevs = plan.revs;
  if (!keepLocalMeta) syncedMetaJson = cloudMetaJson;
  if (cloud === null && !keepLocalMeta) {
    const own = localMeta();
    mirrorDirty = own.teams.length > 0 || own.leagues.length > 0;
  }
  persistSessionOnly();
  if (!hasPending() && cloudTs) setLocalTs(cloudTs);
  hydrated = true;
  persistOutbox();
  persistRevs();
  publish();
  if (hasPending()) scheduleFlush(0);
}

/** Envía el guardado en curso. Devuelve false si hay que reintentar más tarde. */
async function sendInflight(gen: number): Promise<boolean> {
  const job = inflight;
  if (!job) return true;
  const started = Date.now();
  const { data, error } = await supabase
    .rpc("save_match_state", { _match: job.match as never, _op: job.op, _base_rev: job.baseRev, _force: false })
    .abortSignal(AbortSignal.timeout(SAVE_TIMEOUT_MS));
  if (gen !== generation) return false;
  if (error) {
    const message = errorText(error);
    if (message.includes("duplicate_event") || message.includes("invalid_match")) {
      // La nube rechazó el contenido: reintentar no sirve. Queda visible y sin perderse en el dispositivo.
      conflicts.set(job.matchId, {
        kind: "rejected",
        rev: job.baseRev,
        cloud: null,
        message: message.includes("duplicate_event") ? "El partido tiene acciones repetidas." : "El partido tiene un formato no válido.",
      });
      inflight = null;
      persistInflight();
      return true;
    }
    lastError = message;
    return false;
  }
  const result = data as unknown as SaveResult;
  const current = useVolley.getState().matches.find((m) => m.id === job.matchId);
  inflight = null;
  persistInflight();
  if (result.status === "deleted") {
    pendingMatches.delete(job.matchId);
    applyRemote((s) => ({ matches: s.matches.filter((m) => m.id !== job.matchId) }));
  } else if (result.status === "conflict") {
    const cloud = result.match ?? null;
    knownRevs[job.matchId] = result.rev ?? 0;
    if (!current) pendingMatches.delete(job.matchId);
    else if (cloud && !isContinuation(cloud, current)) {
      conflicts.set(job.matchId, { kind: "conflict", rev: result.rev ?? 0, cloud });
    }
    // Si lo local continúa a la nube, se reenvía sobre la versión nueva en la próxima vuelta.
  } else {
    knownRevs[job.matchId] = result.rev ?? job.baseRev;
    if (result.forcedFinished && current && current.status !== "finished") {
      applyRemote((s) => ({ matches: s.matches.map((m) => (m.id === job.matchId ? { ...m, status: "finished" } : m)) }));
    }
    const unchanged = !current || (job.seq !== undefined ? (dirtySeq.get(job.matchId) ?? 0) === job.seq : JSON.stringify(current) === JSON.stringify(job.match));
    if (unchanged) pendingMatches.delete(job.matchId);
    lastError = null;
    if (!hasPending() && result.updatedAt) setLocalTs(Date.parse(result.updatedAt));
    publish({ lastSavedAt: Date.now(), lastSaveMs: Date.now() - started });
  }
  persistRevs();
  persistOutbox();
  return true;
}

/** Guarda equipos, ligas y listas (sin partidos) uniendo con lo que haya en la nube. */
async function saveMeta(userId: string, gen: number): Promise<boolean> {
  const seq = metaSeq;
  const local = localMeta();
  const localJson = stableStringify(local);
  if (localJson !== syncedMetaJson) {
    const { data: row, error } = await supabase
      .from("app_state")
      .select(META_SELECT)
      .eq("user_id", userId)
      .abortSignal(AbortSignal.timeout(SAVE_TIMEOUT_MS))
      .maybeSingle();
    if (gen !== generation) return false;
    if (error) {
      lastError = errorText(error);
      return false;
    }
    const cloud = (row as unknown as CloudMeta<Team, League> | null) ?? null;
    const merged = mergeMeta<Team, League>(local, cloud, isDeletedLeagueCandidate);
    // Validación final: un dato vacío del dispositivo nunca reemplaza uno guardado, salvo que el usuario lo haya vaciado.
    merged.teams = protectExisting(merged.teams, cloud?.teams, editedFields);
    merged.leagues = protectExisting(merged.leagues, cloud?.leagues, editedFields);
    const same = cloud !== null && (Object.keys(merged) as (keyof typeof merged)[]).every(
      (k) => stableStringify(merged[k]) === stableStringify(cloud[k] ?? (Array.isArray(merged[k]) ? [] : {})),
    );
    if (!same) {
      const { error: saveError } = await supabase
        .rpc("save_account_meta", { _meta: merged as never })
        .abortSignal(AbortSignal.timeout(SAVE_TIMEOUT_MS));
      if (gen !== generation) return false;
      if (saveError) {
        lastError = errorText(saveError);
        return false;
      }
    }
    syncedMetaJson = localJson;
  }
  if (metaSeq === seq) {
    pendingMeta = false;
    editedFields = new Set();
  }
  lastError = null;
  persistOutbox();
  return true;
}

async function flush(userId: string, gen: number) {
  if (flushing || !hydrated || gen !== generation) return;
  flushing = true;
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  publish();
  let ok = true;
  try {
    while (ok && gen === generation && isOnline()) {
      if (!inflight) {
        const nextId = [...pendingMatches].find((id) => !conflicts.has(id));
        if (nextId) {
          const match = useVolley.getState().matches.find((m) => m.id === nextId);
          if (!match) {
            pendingMatches.delete(nextId);
            persistOutbox();
            continue;
          }
          inflight = { matchId: nextId, op: crypto.randomUUID(), baseRev: knownRevs[nextId] ?? 0, match, seq: dirtySeq.get(nextId) ?? 0 };
          persistInflight();
        }
      }
      if (inflight) ok = await sendInflight(gen);
      else if (pendingMeta) ok = await saveMeta(userId, gen);
      else break;
      if (ok) attempts = 0;
    }
  } catch (e) {
    ok = false;
    lastError = errorText(e);
  } finally {
    flushing = false;
  }
  if (gen !== generation) return;
  if (!ok) {
    attempts += 1;
    scheduleRetry();
  }
  publish();
}

/** Marca un partido para volver a guardarse (p. ej. tras confirmarse en la sesión compartida). */
export function markMatchDirty(matchId: string) {
  if (!startedFor || sessionOnly.matches.has(matchId)) return;
  pendingMatches.add(matchId);
  bumpSeq(matchId);
  persistOutbox();
  publish();
  scheduleFlush();
}

/** Reintenta ya mismo los guardados pendientes. */
export function retryCloudSync() {
  const userId = startedFor;
  if (!userId) return;
  attempts = 0;
  if (!hydrated) void hydrate(userId, generation);
  else scheduleFlush(0);
}

/**
 * Resuelve un conflicto con otro dispositivo:
 * "local" conserva lo cargado en este dispositivo y lo guarda; "cloud" adopta lo que ya está en la nube.
 */
export function resolveSyncConflict(matchId: string, keep: "local" | "cloud") {
  const c = conflicts.get(matchId);
  if (!c) return;
  conflicts.delete(matchId);
  if (c.kind === "conflict") knownRevs[matchId] = c.rev;
  if (keep === "cloud" && c.cloud) {
    const cloud = c.cloud;
    applyRemote((s) => ({ matches: s.matches.map((m) => (m.id === matchId ? cloud : m)) }));
    pendingMatches.delete(matchId);
  }
  persistRevs();
  persistOutbox();
  publish();
  scheduleFlush(0);
}

export async function startCloudSync(userId: string, email: string | null) {
  if (startedFor === userId) return;
  const early = sessionOnly;
  stopCloudSync();
  startedFor = userId;
  const gen = ++generation;

  const outbox = readJson<{ matchIds?: string[]; meta?: boolean; edited?: string[] }>(outboxKey(userId));
  const stored = readJson<{ matches?: string[]; teams?: string[] }>(sessionOnlyKey(userId));
  sessionOnly = {
    matches: new Set([...(stored?.matches ?? []), ...early.matches]),
    teams: new Set([...(stored?.teams ?? []), ...early.teams]),
  };
  editedFields = new Set(outbox?.edited ?? []);
  legacyStart = outbox === null;
  pendingMatches = new Set(outbox?.matchIds ?? []);
  pendingMeta = !!outbox?.meta;
  knownRevs = readJson<Record<string, number>>(revsKey(userId)) ?? {};
  inflight = readJson<Inflight>(inflightKey(userId));
  if (inflight) pendingMatches.add(inflight.matchId);
  for (const id of sessionOnly.matches) pendingMatches.delete(id);
  if (inflight && sessionOnly.matches.has(inflight.matchId)) inflight = null;
  const s0 = useVolley.getState();
  hadLocalAtStart =
    s0.teams.some((t) => !sessionOnly.teams.has(t.id)) || s0.matches.some((m) => !sessionOnly.matches.has(m.id)) || s0.leagues.length > 0;
  startLocalTs = getLocalTs();
  boot = {
    teams: new Map(s0.teams.map((t) => [t.id, t])),
    leagues: new Map(s0.leagues.map((l) => [l.id, l])),
    startTeamIds: new Set(s0.teams.map((t) => t.id)),
    startLeagueIds: new Set(s0.leagues.map((l) => l.id)),
    customReceptionFormations: (s0.customReceptionFormations ?? {}) as Record<string, unknown>,
    matchCategories: s0.matchCategories ?? [],
    referees: s0.referees ?? [],
    scorekeepers: s0.scorekeepers ?? [],
    touched: false,
  };
  publish();

  // Se registra antes de leer la nube: lo que se cargue mientras tanto también queda en cola.
  unsubscribe = useVolley.subscribe((next, prev) => {
    if (applyingRemote) return;
    let changed = false;
    if (next.matches !== prev.matches) {
      const before = new Map(prev.matches.map((m) => [m.id, m]));
      for (const m of next.matches) {
        const old = before.get(m.id);
        if (old === m || sessionOnly.matches.has(m.id)) continue;
        if (old && JSON.stringify(old) === JSON.stringify(m)) continue;
        pendingMatches.add(m.id);
        bumpSeq(m.id);
        changed = true;
      }
    }
    if (metaChanged(next, prev)) {
      if (hydrated || !boot) {
        for (const f of changedFields(prev.teams, next.teams)) editedFields.add(f);
        for (const f of changedFields(prev.leagues, next.leagues)) editedFields.add(f);
        pendingMeta = true;
        metaSeq += 1;
        changed = true;
      } else {
        // Todavía no terminó la lectura inicial: no se habilita ningún guardado de equipos ni ligas.
        noteBootBase(next);
        boot.touched = true;
      }
    }
    if (!changed) return;
    if (mirrorDirty) {
      // Lo que la app completó sola viaja recién ahora, junto con un cambio real y ya validado.
      mirrorDirty = false;
      pendingMeta = true;
      metaSeq += 1;
    }
    setLocalTs(Date.now());
    persistOutbox();
    publish();
    scheduleFlush();
  });

  if (typeof window !== "undefined") {
    const onOnline = () => {
      attempts = 0;
      publish();
      if (!hydrated) void hydrate(userId, generation);
      else scheduleFlush(0);
    };
    const onOffline = () => publish();
    const onVisibility = () => {
      if (hasPending() && hydrated) scheduleFlush(0);
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!hasPending()) return;
      scheduleFlush(0);
      // Hay acciones sin confirmar: el navegador pide confirmación antes de cerrar.
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("pagehide", onVisibility);
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("visibilitychange", onVisibility);
    listeners = () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("pagehide", onVisibility);
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }

  if (email) {
    void supabase.from("profiles").upsert({ id: userId, email }).then(() => undefined);
  }
  await hydrate(userId, gen);
}

export function stopCloudSync() {
  generation += 1;
  unsubscribe?.();
  unsubscribe = null;
  listeners?.();
  listeners = null;
  for (const t of [flushTimer, retryTimer, loadTimer]) if (t) clearTimeout(t);
  flushTimer = retryTimer = loadTimer = null;
  startedFor = null;
  applyingRemote = false;
  hydrated = false;
  hydrating = false;
  legacyStart = false;
  hadLocalAtStart = false;
  startLocalTs = 0;
  boot = null;
  loadError = null;
  sessionOnly = { matches: new Set(), teams: new Set() };
  mirrorDirty = false;
  editedFields = new Set();
  pendingMatches = new Set();
  pendingMeta = false;
  dirtySeq = new Map();
  syncedMetaJson = null;
  knownRevs = {};
  conflicts = new Map();
  inflight = null;
  flushing = false;
  attempts = 0;
  lastError = null;
  publish();
}

/**
 * Fuerza traer el estado desde la nube y sobrescribe el local,
 * descartando lo pendiente. Es una acción explícita del usuario (Ajustes).
 */
export async function forceReloadFromCloud(userId: string): Promise<{
  ok: boolean;
  teams: number;
  matches: number;
  leagues: number;
  totalEvents: number;
}> {
  const { cloud, cloudTs, cloudRevs } = await loadCloud(userId);
  if (!cloud) {
    return { ok: false, teams: 0, matches: 0, leagues: 0, totalEvents: 0 };
  }
  const deletedIds = await getDeletedMatchIds(true);
  const teams = cloud.teams ?? [];
  const matches = (cloud.matches ?? []).filter((m) => !deletedIds.has(m.id));
  const leagues = cloud.leagues ?? [];
  applyRemote({
    teams,
    matches,
    leagues,
    customReceptionFormations: cloud.customReceptionFormations ?? {},
    ...(cloud.matchCategories ? { matchCategories: cloud.matchCategories } : {}),
    ...(cloud.referees ? { referees: cloud.referees } : {}),
    ...(cloud.scorekeepers ? { scorekeepers: cloud.scorekeepers } : {}),
  });
  if (startedFor === userId) {
    pendingMatches = new Set();
    pendingMeta = false;
    conflicts = new Map();
    inflight = null;
    knownRevs = cloudRevs;
    syncedMetaJson = stableStringify(localMeta());
    attempts = 0;
    lastError = null;
    persistOutbox();
    persistRevs();
    persistInflight();
    publish();
  }
  setLocalTs(cloudTs || Date.now());
  const totalEvents = matches.reduce((acc, m) => acc + (m.events?.length ?? 0), 0);
  return { ok: true, teams: teams.length, matches: matches.length, leagues: leagues.length, totalEvents };
}
