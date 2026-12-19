import { describe, expect, it } from "vitest";
import { backoffMs, isContinuation, isStrictlyAhead, mergeMeta, planHydration, stableStringify } from "./cloud-sync-core";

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
