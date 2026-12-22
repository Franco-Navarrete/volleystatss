import { describe, expect, it } from "vitest";
import { changedFields, protectExisting, mergeBootMeta, type BootBase, backoffMs, isContinuation, isStrictlyAhead, mergeMeta, planHydration, stableStringify } from "./cloud-sync-core";

const match = (id: string, events: string[], status = "live") => ({ id, status, events: events.map((e) => ({ id: e })) });
const base = { knownRevs: {}, cloudRevs: {}, deleted: new Set<string>(), pending: new Set<string>(), localNewer: false };

describe("guardado en la nube: qué copia del partido se conserva", () => {
  it("sin cambios pendientes, la nube reemplaza a la copia local", () => {
    const plan = planHydration({ ...base, local: [match("m", ["a"])], cloud: [match("m", ["a", "b", "c"])] });
    expect(plan.matches[0]?.events).toHaveLength(3);
    expect(plan.pending).toEqual([]);
  });

  it("una jugada cargada y todavía no confirmada no se pierde al recargar", () => {
    const plan = planHydration({ ...base, local: [match("m", ["a", "b", "x"])], cloud: [match("m", ["a", "b"])], pending: new Set(["m"]) });
    expect(plan.matches[0]?.events?.map((e) => e.id)).toEqual(["a", "b", "x"]);
    expect(plan.pending).toEqual(["m"]);
  });

  it("recupera acciones locales que quedaron por delante de la nube aunque se haya perdido la marca de pendiente", () => {
    const plan = planHydration({ ...base, local: [match("m", ["a", "b", "c"])], cloud: [match("m", ["a", "b"])], knownRevs: { m: 4 }, cloudRevs: { m: 4 } });
    expect(plan.pending).toEqual(["m"]);
    expect(plan.matches[0]?.events).toHaveLength(3);
  });

  it("si otro dispositivo guardó una versión más nueva, no la pisa con una copia local vieja", () => {
    const plan = planHydration({ ...base, local: [match("m", ["a", "b", "c"])], cloud: [match("m", ["a", "b"])], knownRevs: { m: 4 }, cloudRevs: { m: 5 } });
    expect(plan.pending).toEqual([]);
    expect(plan.matches[0]?.events).toHaveLength(2);
    expect(plan.revs["m"]).toBe(5);
  });

  it("una copia local que no continúa a la nube no se sube sola", () => {
    const plan = planHydration({ ...base, local: [match("m", ["a", "z"])], cloud: [match("m", ["a", "b"])] });
    expect(plan.pending).toEqual([]);
    expect(plan.matches[0]?.events?.map((e) => e.id)).toEqual(["a", "b"]);
  });

  it("un partido eliminado por un administrador no vuelve a aparecer ni a subirse", () => {
    const plan = planHydration({ ...base, local: [match("m", ["a"])], cloud: [match("m", ["a"])], pending: new Set(["m"]), deleted: new Set(["m"]) });
    expect(plan.matches).toEqual([]);
    expect(plan.pending).toEqual([]);
  });

  it("un partido finalizado en la nube no vuelve a quedar en vivo", () => {
    const plan = planHydration({ ...base, local: [match("m", ["a", "b"])], cloud: [match("m", ["a"], "finished")], pending: new Set(["m"]) });
    expect(plan.matches[0]?.status).toBe("finished");
  });

  it("un partido creado sin conexión se conserva y queda en cola", () => {
    const plan = planHydration({ ...base, local: [match("nuevo", ["a"])], cloud: [match("m", ["a"])], pending: new Set(["nuevo"]) });
    expect(plan.matches.map((m) => m.id)).toEqual(["m", "nuevo"]);
    expect(plan.pending).toEqual(["nuevo"]);
  });

  it("si la cuenta no tiene datos en la nube, se sube todo lo local", () => {
    const plan = planHydration({ ...base, local: [match("m", ["a"]), match("n", [])], cloud: null });
    expect(plan.pending).toEqual(["m", "n"]);
  });

  it("los demás partidos de la cuenta no entran en la cola de envío", () => {
    const plan = planHydration({ ...base, local: [match("m", ["a", "x"]), match("otro", ["q"])], cloud: [match("m", ["a"]), match("otro", ["q"])], pending: new Set(["m"]) });
    expect(plan.pending).toEqual(["m"]);
  });
});

describe("guardado en la nube: continuidad y reintentos", () => {
  it("distingue una continuación de una versión divergente", () => {
    expect(isContinuation(match("m", ["a", "b"]), match("m", ["a", "b", "c"]))).toBe(true);
    expect(isContinuation(match("m", ["a", "b"]), match("m", ["a", "b"]))).toBe(true);
    expect(isStrictlyAhead(match("m", ["a", "b"]), match("m", ["a", "b"]))).toBe(false);
    expect(isContinuation(match("m", ["a", "b"]), match("m", ["a"]))).toBe(false);
    expect(isContinuation(match("m", ["a", "b"]), match("m", ["a", "c", "d"]))).toBe(false);
  });

  it("reintenta a los 2, 4, 8 y 16 segundos y después cada 30", () => {
    expect([1, 2, 3, 4, 5, 9].map(backoffMs)).toEqual([2000, 4000, 8000, 16000, 30000, 30000]);
  });

  it("compara datos sin depender del orden de las claves", () => {
    expect(stableStringify({ b: 1, a: [{ d: 2, c: undefined }] })).toBe(stableStringify({ a: [{ d: 2 }], b: 1 }));
    expect(stableStringify({ id: "l", color: null })).toBe(stableStringify({ id: "l" }));
  });
});

describe("guardado en la nube: configuración de la cuenta", () => {
  const local = { teams: [{ id: "t1", players: [{ id: "p" }, { id: "p" }] }], leagues: [{ id: "l1" }], customReceptionFormations: {}, matchCategories: ["Primera"], referees: [], scorekeepers: [] };

  it("conserva los equipos que solo existen en la nube y no duplica jugadoras", () => {
    const merged = mergeMeta(local, { teams: [{ id: "t1", players: [] }, { id: "t2", players: [] }], matchCategories: ["primera", "Sub 14"] }, () => false);
    expect(merged.teams.map((t) => t.id)).toEqual(["t1", "t2"]);
    expect(merged.teams[0]?.players).toHaveLength(1);
    expect(merged.matchCategories).toEqual(["Primera", "Sub 14"]);
  });
});

describe("arranque en un navegador nuevo: datos incompletos no pisan los de la nube", () => {
  type T = { id: string; name?: string; leagueId?: string; category?: string; club?: string; gender?: string; ownerId?: string };
  type L = { id: string; name?: string; statsMode?: string };
  const cloud = {
    teams: [{ id: "t1", name: "Banco", leagueId: "l1", category: "Primera", club: "CBN", gender: "F", ownerId: "u1" }] as T[],
    leagues: [{ id: "l1", name: "Centro Voley", statsMode: "avanzado" }] as L[],
    customReceptionFormations: {},
    matchCategories: ["Primera"],
    referees: ["Ana"],
    scorekeepers: [],
  };
  const emptyBase = (): BootBase<T, L> => ({
    teams: new Map(), leagues: new Map(), startTeamIds: new Set(), startLeagueIds: new Set(),
    customReceptionFormations: {}, matchCategories: ["Primera"], referees: [], scorekeepers: [], touched: true,
  });

  it("equipos y ligas resumidos que la app completó sola no cambian nada de la nube", () => {
    const base = emptyBase();
    const summaryTeam: T = { id: "t1", name: "Banco" };
    const summaryLeague: L = { id: "l1", name: "Centro Voley" };
    base.teams.set("t1", summaryTeam);
    base.leagues.set("l1", summaryLeague);
    const merged = mergeBootMeta(cloud, { ...cloud, teams: [summaryTeam], leagues: [summaryLeague], referees: [] }, base);
    expect(stableStringify(merged)).toBe(stableStringify(cloud));
  });

  it("un cambio real hecho durante la carga se conserva sin borrar los demás campos", () => {
    const base = emptyBase();
    base.teams.set("t1", { id: "t1", name: "Banco" });
    const merged = mergeBootMeta(cloud, { ...cloud, teams: [{ id: "t1", name: "Banco Nación" }], referees: ["Luis"] }, base);
    expect(merged.teams[0]).toEqual({ ...cloud.teams[0], name: "Banco Nación" });
    expect(merged.leagues).toEqual(cloud.leagues);
    expect(merged.referees).toEqual(["Ana", "Luis"]);
  });

  it("un campo vacío nunca reemplaza un valor existente y un equipo nuevo no se descarta", () => {
    const base = emptyBase();
    base.teams.set("t1", { id: "t1", name: "Banco", club: "X" });
    const merged = mergeBootMeta(cloud, { ...cloud, teams: [{ id: "t1", name: "Banco", club: "" }, { id: "t2", name: "Nuevo" }] }, base);
    expect(merged.teams[0]).toEqual(cloud.teams[0]);
    expect(merged.teams[1]).toEqual({ id: "t2", name: "Nuevo" });
  });

  it("un equipo viejo del dispositivo que ya no está en la nube no reaparece", () => {
    const base = emptyBase();
    const old: T = { id: "t9", name: "Viejo" };
    base.teams.set("t9", old);
    base.startTeamIds.add("t9");
    const merged = mergeBootMeta(cloud, { ...cloud, teams: [old] }, base);
    expect(merged.teams.map((t) => t.id)).toEqual(["t1"]);
  });
});

describe("validación final antes de enviar equipos y ligas", () => {
  type Row = { id: string } & Record<string, unknown>;
  const cloud: Row[] = [{ id: "t1", name: "Banco", leagueId: "l1", category: "Primera", club: "CBN", gender: "F", ownerId: "u1" }];
  it("un equipo incompleto no borra liga, categoría, club, género ni propietario", () => {
    const out = protectExisting<Row>([{ id: "t1", name: "Banco" }], cloud, new Set());
    expect(out[0]).toEqual(cloud[0]);
  });
  it("una liga resumida conserva su configuración estadística", () => {
    const out = protectExisting([{ id: "l1", name: "Liga" }], [{ id: "l1", name: "Liga", statsMode: "full" }], new Set());
    expect(out[0]).toEqual({ id: "l1", name: "Liga", statsMode: "full" });
  });
  it("un campo que el usuario vació a mano sí se envía vacío", () => {
    const prev: Row[] = [{ id: "t1", name: "Banco", leagueId: "l1" }];
    const next: Row[] = [{ id: "t1", name: "Banco", leagueId: undefined }];
    const edited = new Set(changedFields(prev, next));
    expect([...edited]).toEqual(["t1:leagueId"]);
    const out = protectExisting(next, cloud, edited);
    expect(out[0]?.["leagueId"]).toBeUndefined();
    expect(out[0]?.["category"]).toBe("Primera");
  });
  it("un cambio real de un campo se conserva", () => {
    const out = protectExisting<Row>([{ id: "t1", name: "Banco Nación", category: "Sub 18" }], cloud, new Set());
    expect(out[0]?.["name"]).toBe("Banco Nación");
    expect(out[0]?.["category"]).toBe("Sub 18");
    expect(out[0]?.["club"]).toBe("CBN");
  });
});
