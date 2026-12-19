import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ArrowLeft, Check, Circle, CircleDot } from "lucide-react";
import { toast } from "sonner";
import {
  type Team,
  type Match,
  type Player,
  type PlayerPosition,
  type SettingQuality,
  type SettingAttackZone,
  type AttackDirection,
  type AttackSubzone,
  type AttackZone,
  type ReceptionRating,
  type DefenseRating,
  SETTING_ATTACK_ZONE_LABEL,
} from "@/lib/volley-store";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AttackDirectionGrid } from "@/components/court/AttackDirectionGrid";

interface Props {
  open: boolean;
  onClose: () => void;
  match: Match;
  team: Team;
  side: "A" | "B";
  onCourt: string[];
  receptionQuality?: SettingQuality;
  /** Cuando se define, el panel inicia en el paso "reception" con este jugador. */
  receptionStep?: {
    playerId: string;
    onRegister: (rating: ReceptionRating) => {
      proceed: boolean;
      quality?: SettingQuality;
    };
  };
  /** Cuando se define, el panel inicia en el paso "defense" con este jugador. */
  defenseStep?: {
    playerId: string;
    onRegister: (rating: DefenseRating) => {
      proceed: boolean;
      quality?: SettingQuality;
    };
  };
  /** Jugadora preseleccionada como atacante (modo planillero rápido). */
  initialAttackerId?: string;
  /** Salta directamente al paso de acción final. */
  startAtAction?: boolean;
  /** Jugadora que actualmente saca; se usa para filtrar opciones de saque. */
  serverPlayerId?: string | null;
  /** Equipo rival (para elegir el bloqueador en "Bloqueo rival"). */
  opponentTeam?: Team;
  /** Rotación actual del rival: [Z1, Z2, Z3, Z4, Z5, Z6]. */
  opponentOnCourt?: string[];
  onSubmit: (payload: {
    setterId: string;
    setterQuality: SettingQuality;
    attackZone?: SettingAttackZone;
    attackerId: string;
    action: RallyAction;
    attackDirection?: AttackDirection;
    attackSubzone?: AttackSubzone;
    receptionQuality?: SettingQuality;
    /** Jugador rival que bloqueó (sólo en "Bloqueo rival"). */
    rivalBlockerId?: string;
    /** true si el flujo fue disparado tras una defensa (contraataque). */
    isCounter?: boolean;
  }) => boolean | void;
  /** Pelota enviada directo al campo rival, sin armado ni ataque. La jugada sigue abierta. */
  onDirectBall?: (info: { isCounter: boolean }) => void;
}

import { resolveAction, type RallyAction, type AttackResult } from "@/lib/rally-result";
export type { RallyAction } from "@/lib/rally-result";
type Step = "reception" | "defense" | "zone" | "direction" | "action" | "blocker";

const STEPS: { key: Step; label: string }[] = [
  { key: "reception", label: "Recepción" },
  { key: "defense", label: "Defensa" },
  { key: "zone", label: "Armado" },
  { key: "direction", label: "Zona" },
  { key: "action", label: "Ataque" },
  { key: "blocker", label: "Bloqueador" },
];

const ACTION_KIND_LABEL: Record<AttackResult, string> = {
  serve: "Saque",
  serve_error: "Error de saque",
  point: "Ataque",
  continue: "Continúa el punto",
  block: "Finta",
  attack_error: "Error de ataque",
  unforced: "Error no forzado",
  blocked_by_rival: "Bloqueo rival",
  defended: "Defensa rival",
};

const CURRENT_ACTION_TEXT: Record<Step, string> = {
  reception: "Esperando valoración de la recepción",
  defense: "Esperando valoración de la defensa",
  zone: "Esperando zona del armado",
  direction: "Esperando zona destino",
  action: "Esperando resultado del ataque",
  blocker: "Seleccioná el bloqueador rival (zona 4, 3 o 2)",
};

interface DefenseOption {
  key: DefenseRating;
  label: string;
  hotkey: string;
  className: string;
  quality?: SettingQuality; // undefined = corta la jugada (error)
  desc: string;
}
const DEFENSE_OPTIONS: DefenseOption[] = [
  { key: "excellent", label: "Doble positivo", hotkey: "1", className: "bg-success text-success-foreground", quality: "++", desc: "Doble positivo" },
  { key: "controlled", label: "Neutro", hotkey: "2", className: "bg-yellow-400 text-black", quality: "!", desc: "Neutro" },
  { key: "neutral", label: "Omitir", hotkey: "0", className: "bg-secondary text-secondary-foreground border border-border/50", quality: "!", desc: "Saltar scouting de defensa" },
  { key: "error", label: "Doble negativo", hotkey: "3", className: "bg-destructive text-destructive-foreground", desc: "Doble negativo" },
];

interface ReceptionOption {
  key: ReceptionRating;
  label: string;
  hotkey: string;
  className: string;
  quality?: SettingQuality; // undefined = no continua
  desc: string;
}
const RECEPTION_OPTIONS: ReceptionOption[] = [
  { key: "double_positive", label: "#", hotkey: "1", className: "bg-success text-success-foreground", quality: "++", desc: "Doble +" },
  { key: "positive", label: "+", hotkey: "2", className: "bg-success/80 text-success-foreground", quality: "+", desc: "Positiva" },
  { key: "neutral", label: "0", hotkey: "3", className: "bg-yellow-400 text-black", quality: "!", desc: "Neutra" },
  { key: "negative", label: "−", hotkey: "4", className: "bg-yellow-500 text-black", desc: "Negativa" },
  { key: "double_negative", label: "=", hotkey: "5", className: "bg-destructive text-destructive-foreground", desc: "Doble −" },
  { key: "overpass", label: "≠", hotkey: "6", className: "bg-destructive/80 text-destructive-foreground", desc: "Punto saque" },
];

const ATTACK_RESULT_OPTIONS: { key: AttackResult; label: string; hotkey: string }[] = [
  { key: "serve", label: "Saque", hotkey: "1" },
  { key: "serve_error", label: "Error de saque", hotkey: "2" },
  { key: "point", label: "Ataque", hotkey: "3" },
  { key: "attack_error", label: "Error de ataque", hotkey: "4" },
  { key: "block", label: "Finta", hotkey: "5" },
  { key: "unforced", label: "Error no forzado", hotkey: "6" },
  { key: "blocked_by_rival", label: "Bloqueo rival", hotkey: "7" },
  { key: "defended", label: "Defensa rival", hotkey: "8" },
  { key: "continue", label: "Continuidad", hotkey: "9" },
];

const ZONE_ORDER: SettingAttackZone[] = ["z4", "z3", "z2", "back5", "pipe", "back1"];

function getZoneForPlayer(
  onCourt: string[],
  players: Player[],
  playerId: string,
  setRoles: Record<string, PlayerPosition> = {},
): SettingAttackZone | null {
  const assignments = computeZoneAssignments(onCourt, players, setRoles);
  const hit = ZONE_ORDER.find((z) => assignments[z] === playerId);
  return hit ?? null;
}

/**
 * Zona de ATAQUE según la función de cada jugadora (no según su casillero de
 * rotación). La rotación sólo define quién es delantera (P2/P3/P4) y quién
 * zaguera (P1/P5/P6):
 *   Z4 → punta delantera · Z3 → central delantera · Z2 → opuesta delantera
 *   (o armadora delantera si no hay opuesta adelante).
 *   Zagueras: Pipe (Z6) → punta zaguera; Z1 → zaguera derecha (P1);
 *   Z5 → zaguera izquierda (P5). Sin roles cargados se usa la posición de rotación.
 * Cada jugadora aparece en una sola zona.
 */
export function computeZoneAssignments(
  onCourt: string[],
  players: Player[],
  setRoles: Record<string, PlayerPosition> = {},
): Record<SettingAttackZone, string | undefined> {
  const byId = new Map(players.map((p) => [p.id, p]));
  const used = new Set<string>();
  const roleOf = (id: string) => setRoles[id] ?? byId.get(id)?.position;
  const front = [3, 2, 1].map((i) => onCourt[i]).filter((id): id is string => !!id && byId.has(id)); // P4, P3, P2
  const back = [4, 5, 0].map((i) => onCourt[i]).filter((id): id is string => !!id && byId.has(id)); // P5, P6, P1
  const take = (pool: string[], role: PlayerPosition): string | undefined => {
    const id = pool.find((x) => !used.has(x) && roleOf(x) === role);
    if (id) used.add(id);
    return id;
  };
  const takeIdx = (idx: number): string | undefined => {
    const id = onCourt[idx];
    if (!id || !byId.has(id) || used.has(id)) return undefined;
    used.add(id);
    return id;
  };

  // 1) Por función
  let z4 = take(front, "punta");
  let z3 = take(front, "central");
  let z2 = take(front, "opuesto") ?? take(front, "armador");
  let pipe = take(back, "punta");
  // 2) Resto por casillero de rotación (equipos sin roles, líbero, etc.)
  z4 = z4 ?? takeIdx(3);
  z3 = z3 ?? takeIdx(2);
  z2 = z2 ?? takeIdx(1);
  let back1 = takeIdx(0);
  let back5 = takeIdx(4);
  pipe = pipe ?? takeIdx(5);
  // 3) Si alguna delantera quedó sin zona (p.ej. 2 puntas adelante), completa huecos
  const leftoverFront = front.filter((id) => !used.has(id));
  if (!z4 && leftoverFront.length) { z4 = leftoverFront.shift(); used.add(z4!); }
  if (!z3 && leftoverFront.length) { z3 = leftoverFront.shift(); used.add(z3!); }
  if (!z2 && leftoverFront.length) { z2 = leftoverFront.shift(); used.add(z2!); }
  const leftoverBack = back.filter((id) => !used.has(id));
  if (!pipe && leftoverBack.length) { pipe = leftoverBack.shift(); used.add(pipe!); }
  if (!back1 && leftoverBack.length) { back1 = leftoverBack.shift(); used.add(back1!); }
  if (!back5 && leftoverBack.length) { back5 = leftoverBack.shift(); used.add(back5!); }
  return { back1, z2, z3, z4, back5, pipe, back: back1 };
}

export function settingZoneToAttackZone(z: SettingAttackZone): AttackZone | undefined {
  switch (z) {
    case "z2": return 2;
    case "z3": return 3;
    case "z4": return 4;
    case "back1": return 1;
    case "back5": return 5;
    case "pipe": return 6;
    default: return undefined;
  }
}

/**
 * Panel único del rally. Recorre Recepción/Defensa → Armado → Zona destino → Resultado del ataque.
 * sin cerrar el diálogo entre pasos: cambia el contenido con fade y ofrece
 * barra de progreso, resumen en vivo, teclas rápidas y "paso anterior".
 */
export function IntegratedRallyDialog({
  open,
  onClose,
  match: _match,
  team,
  side: _side,
  onCourt,
  receptionQuality,
  receptionStep,
  defenseStep,
  initialAttackerId,
  startAtAction,
  serverPlayerId,
  opponentTeam,
  opponentOnCourt,
  onSubmit,
  onDirectBall,
}: Props) {
  const playersOnCourt: Player[] = useMemo(
    () => onCourt.map((id) => team.players.find((p) => p.id === id)).filter((p): p is Player => !!p),
    [onCourt, team.players],
  );
  const defaultSetter = useMemo(
    () => playersOnCourt.find((p) => p.position === "armador") ?? playersOnCourt[0],
    [playersOnCourt],
  );
  const receptionPlayer = useMemo(
    () => (receptionStep ? team.players.find((p) => p.id === receptionStep.playerId) : null),
    [receptionStep, team.players],
  );
  const defensePlayer = useMemo(
    () => (defenseStep ? team.players.find((p) => p.id === defenseStep.playerId) : null),
    [defenseStep, team.players],
  );

  const initialStep: Step = startAtAction
    ? "action"
    : defenseStep
    ? "defense"
    : receptionStep
    ? "reception"
    : "zone";
  const isCounterFlow = !!defenseStep;
  const setRoles = useMemo<Record<string, PlayerPosition>>(
    () => (_match?.setPlayerRoles?.[_match.currentSet] ?? {}) as Record<string, PlayerPosition>,
    [_match?.setPlayerRoles, _match?.currentSet],
  );
  const initialZone = useMemo(
    () => (initialAttackerId ? getZoneForPlayer(onCourt, team.players, initialAttackerId, setRoles) : null),
    [initialAttackerId, onCourt, team.players, setRoles],
  );
  const [selectedSetterId, setSelectedSetterId] = useState<string | null>(null);
  const setter = playersOnCourt.find(p => p.id === selectedSetterId) ?? defaultSetter;
  const [step, setStep] = useState<Step>(initialStep);
  const [zone, setZone] = useState<SettingAttackZone | null>(initialZone);
  const [attackerId, setAttackerId] = useState<string | null>(initialAttackerId ?? null);
  const [direction, setDirection] = useState<AttackDirection | null>(null);
  const [subzone, setSubzone] = useState<AttackSubzone | null>(null);
  const [actionKind, setActionKind] = useState<AttackResult | null>(null);
  const [rivalBlockerId, setRivalBlockerId] = useState<string | null>(null);
  const [receptionValue, setReceptionValue] = useState<ReceptionRating | null>(null);
  const [defenseValue, setDefenseValue] = useState<DefenseRating | null>(null);
  const [effectiveQuality, setEffectiveQuality] = useState<SettingQuality | undefined>(receptionQuality);
  const [fadeKey, setFadeKey] = useState(0);
  /** Primer contacto ya guardado en esta ventana: impide registrarlo dos veces. */
  const firstContactSaved = useRef(false);

  useEffect(() => { setFadeKey((k) => k + 1); }, [step]);

  useEffect(() => {
    firstContactSaved.current = false;
    setSelectedSetterId(null);
    setStep(initialStep);
    setZone(initialZone);
    setAttackerId(initialAttackerId ?? null);
    setDirection(null);
    setSubzone(null);
    setActionKind(null);
    setRivalBlockerId(null);
    setReceptionValue(null);
    setDefenseValue(null);
    setEffectiveQuality(receptionQuality);
  }, [open, initialStep, initialZone, initialAttackerId, receptionQuality, receptionStep?.playerId, defenseStep?.playerId]);

  /** Bloqueadores rivales: jugadores en zonas delanteras 4, 3 y 2 según la rotación actual. */
  const rivalBlockers = useMemo(() => {
    if (!opponentTeam || !opponentOnCourt) return [] as { zone: 4 | 3 | 2; player: Player }[];
    const zones: { zone: 4 | 3 | 2; idx: number }[] = [
      { zone: 4, idx: 3 },
      { zone: 3, idx: 2 },
      { zone: 2, idx: 1 },
    ];
    return zones
      .map(({ zone, idx }) => {
        const player = opponentTeam.players.find((p) => p.id === opponentOnCourt[idx]);
        return player ? { zone, player } : null;
      })
      .filter((x): x is { zone: 4 | 3 | 2; player: Player } => !!x);
  }, [opponentTeam, opponentOnCourt]);

  const zoneAssignments = useMemo(
    () => computeZoneAssignments(onCourt, team.players, setRoles),
    [onCourt, team.players, setRoles],
  );

  const pickReception = useCallback((rating: ReceptionRating) => {
    if (!receptionStep || firstContactSaved.current) return;
    firstContactSaved.current = true;
    setReceptionValue(rating);
    const result = receptionStep.onRegister(rating);
    toast.success(`✓ Recepción ${RECEPTION_OPTIONS.find((r) => r.key === rating)?.label ?? ""}`, { duration: 900 });
    if (result.proceed) {
      setEffectiveQuality(result.quality);
      setStep("zone");
    } else {
      onClose();
    }
  }, [receptionStep, onClose]);

  const pickDefense = useCallback((rating: DefenseRating) => {
    if (!defenseStep || firstContactSaved.current) return;
    firstContactSaved.current = true;
    setDefenseValue(rating);
    const result = defenseStep.onRegister(rating);
    toast.success(`✓ Defensa ${DEFENSE_OPTIONS.find((r) => r.key === rating)?.label ?? ""}`, { duration: 900 });
    if (result.proceed) {
      setEffectiveQuality(result.quality);
      setStep("zone");
    } else {
      onClose();
    }
  }, [defenseStep, onClose]);

  const pickZone = useCallback((z: SettingAttackZone) => {
    const pid = zoneAssignments[z] ?? onCourt[0];
    setZone(z);
    setAttackerId(pid);
    setStep("direction");
    toast.success(`✓ Armado a ${SETTING_ATTACK_ZONE_LABEL[z]}`, { duration: 800 });
  }, [zoneAssignments, onCourt]);

  const pickDirection = useCallback((d: AttackDirection, sub?: AttackSubzone) => {
    setDirection(d);
    setSubzone(sub ?? null);
    setStep("action");
    toast.success(`✓ Zona destino ${d}${sub ? sub.toUpperCase() : ""}`, { duration: 800 });
  }, []);

  const finalize = useCallback((a: RallyAction, blockerId?: string | null) => {
    if (!attackerId || !setter) return;
    const needsZone =
      a === "rotation_attack" ||
      a === "counter_attack" ||
      a === "attack_neutral" ||
      a === "counter_neutral" ||
      a === "rival_block" ||
      a === "attack_error";
    if (needsZone && !zone) return;
    const keepOpen = onSubmit({
      setterId: setter.id,
      setterQuality: "!",
      attackZone: zone ?? undefined,
      attackerId,
      action: a,
      attackDirection: direction ?? undefined,
      attackSubzone: subzone ?? undefined,
      receptionQuality: effectiveQuality,
      rivalBlockerId: blockerId ?? undefined,
      isCounter: isCounterFlow,
    });
    toast.success("✓ Rally registrado", { duration: 900 });
    if (!keepOpen) onClose();
  }, [attackerId, setter, zone, direction, subzone, effectiveQuality, onSubmit, onClose, isCounterFlow]);

  const pickActionKind = useCallback((k: AttackResult) => {
    setActionKind(k);
    if (k === "blocked_by_rival" && rivalBlockers.length > 0) {
      setStep("blocker");
      return;
    }
    finalize(resolveAction(k, isCounterFlow));
  }, [finalize, isCounterFlow, rivalBlockers.length]);

  const pickRivalBlocker = useCallback((playerId: string) => {
    setRivalBlockerId(playerId);
    finalize(resolveAction("blocked_by_rival", isCounterFlow), playerId);
  }, [finalize, isCounterFlow]);

  const goBack = useCallback(() => {
    if (step === "blocker") setStep("action");
    else if (step === "action") setStep("direction");
    else if (step === "direction") setStep("zone");
    // La recepción o defensa ya guardada no se vuelve a valorar: se corrige con Deshacer.
    else if (step === "zone" && defenseStep && !firstContactSaved.current) setStep("defense");
    else if (step === "zone" && receptionStep && !firstContactSaved.current) setStep("reception");
  }, [step, receptionStep, defenseStep]);

  const pickDirectBall = useCallback(() => {
    if (!onDirectBall) return;
    onDirectBall({ isCounter: isCounterFlow });
    toast.success("✓ Pelota directa al campo rival · tocá a la jugadora rival que la juega", { duration: 2500 });
    onClose();
  }, [onDirectBall, isCounterFlow, onClose]);

  // Teclas rápidas
  useEffect(() => {
    if (!open) return;
    const handler = (ev: KeyboardEvent) => {
      if (ev.repeat) return;
      if (ev.key === "Backspace") {
        ev.preventDefault();
        goBack();
        return;
      }
      if (step === "reception") {
        const opt = RECEPTION_OPTIONS.find((o) => o.hotkey === ev.key);
        if (opt) { ev.preventDefault(); pickReception(opt.key); }
      } else if (step === "defense") {
        const opt = DEFENSE_OPTIONS.find((o) => o.hotkey === ev.key);
        if (opt) { ev.preventDefault(); pickDefense(opt.key); }
      } else if (step === "zone") {
        if (ev.key === "0" && onDirectBall && !startAtAction) { ev.preventDefault(); pickDirectBall(); return; }
        const idx = Number(ev.key) - 1;
        if (idx >= 0 && idx < ZONE_ORDER.length) { ev.preventDefault(); pickZone(ZONE_ORDER[idx]); }
      } else if (step === "direction") {
        const n = Number(ev.key);
        if (n >= 1 && n <= 9) { ev.preventDefault(); setDirection(n as AttackDirection); return; }
        const k = ev.key.toLowerCase();
        if (direction && ["a", "b", "c", "d"].includes(k)) {
          ev.preventDefault();
          pickDirection(direction, k as AttackSubzone);
        }
      } else if (step === "action") {
        const opt = ATTACK_RESULT_OPTIONS.find((o) => o.hotkey === ev.key);
        if (opt) { ev.preventDefault(); pickActionKind(opt.key); }
      } else if (step === "blocker") {
        const idx = Number(ev.key) - 1;
        if (idx >= 0 && idx < rivalBlockers.length) {
          ev.preventDefault();
          pickRivalBlocker(rivalBlockers[idx].player.id);
        }
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, step, pickReception, pickDefense, pickZone, pickDirection, direction, pickActionKind, pickRivalBlocker, rivalBlockers, goBack, onDirectBall, startAtAction, pickDirectBall]);

  const activeSteps: { key: Step; label: string }[] = useMemo(
    () => STEPS.filter((s) => {
      if (s.key === "reception") return !!receptionStep;
      if (s.key === "defense") return !!defenseStep;
      if (s.key === "blocker") return step === "blocker";
      return true;
    }),
    [receptionStep, defenseStep, step],
  );
  const stepIdx = activeSteps.findIndex((s) => s.key === step);

  const attackerName = attackerId ? playersOnCourt.find((p) => p.id === attackerId) : null;
  const summary = [
    receptionValue && { label: "Recepción", value: RECEPTION_OPTIONS.find((r) => r.key === receptionValue)?.label ?? "" },
    defenseValue && { label: "Defensa", value: DEFENSE_OPTIONS.find((r) => r.key === defenseValue)?.label ?? "" },
    setter && { label: "Armó", value: `#${setter.number}` },
    zone && { label: "Zona armado", value: SETTING_ATTACK_ZONE_LABEL[zone] },
    attackerName && { label: "Atacante", value: `#${attackerName.number} ${attackerName.name}` },
    direction && { label: "Zona destino", value: `${direction}${subzone ? subzone.toUpperCase() : ""}` },
    actionKind && { label: "Acción", value: ACTION_KIND_LABEL[actionKind] },
    rivalBlockerId && {
      label: "Bloqueó",
      value: (() => {
        const b = rivalBlockers.find((r) => r.player.id === rivalBlockerId);
        return b ? `#${b.player.number} (Z${b.zone})` : "—";
      })(),
    },
  ].filter(Boolean) as { label: string; value: string }[];

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[calc(100dvw-24px)] max-w-[760px] rounded-xl border-border/60 p-3 gap-2 max-h-[94dvh] overflow-y-auto">
        <DialogHeader className="pr-8 space-y-0 text-left">
          <DialogTitle className="flex items-center gap-2 min-w-0">
            {stepIdx > 0 && !(step === "zone" && (receptionValue || defenseValue)) && (
              <button
                type="button"
                onClick={goBack}
                className="rounded-md p-1 hover:bg-muted transition"
                aria-label="Paso anterior"
                title="Paso anterior · Backspace"
              >
                <ArrowLeft className="size-4" />
              </button>
            )}
            <span
              className="size-7 shrink-0 rounded-full flex items-center justify-center text-[10px] font-black text-white"
              style={{ background: team.color }}
            >
              {team.shortName?.slice(0, 2)}
            </span>
            <span className="min-w-0 truncate">
              <span className="block text-sm font-bold">
                {startAtAction ? "Acción rápida" : (activeSteps[stepIdx]?.label ?? "Rally")}
              </span>
              <span className="block text-[10px] uppercase tracking-widest text-muted-foreground font-bold">
                {startAtAction ? "Seleccioná el resultado" : CURRENT_ACTION_TEXT[step]}
              </span>
            </span>
          </DialogTitle>
        </DialogHeader>

        {/* Barra de progreso (oculta en modo planillero rápido) */}
        {!startAtAction && (
          <ol className="mt-1 flex items-center gap-1 rounded-lg border border-border/60 bg-muted/40 p-2">
            {activeSteps.map((s, i) => {
              const done = i < stepIdx;
              const active = i === stepIdx;
              return (
                <li key={s.key} className="flex-1 flex items-center gap-1 min-w-0">
                  <span
                    className={`shrink-0 grid place-items-center size-5 rounded-full text-[10px] font-bold transition-colors ${
                      done ? "bg-success text-success-foreground" :
                      active ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {done ? <Check className="size-3" /> : active ? <CircleDot className="size-3" /> : <Circle className="size-3" />}
                  </span>
                  <span className={`text-[10px] font-bold uppercase tracking-wide truncate ${
                    active ? "text-primary" : done ? "text-success" : "text-muted-foreground"
                  }`}>
                    {s.label}
                  </span>
                  {i < activeSteps.length - 1 && (
                    <span className={`hidden sm:block h-px flex-1 ${done ? "bg-success/50" : "bg-border"}`} />
                  )}
                </li>
              );
            })}
          </ol>
        )}

        {/* Cuerpo + resumen (md+) */}
        <div className={`grid gap-3 mt-1 ${startAtAction ? "" : "md:grid-cols-[minmax(0,1fr)_180px]"}`}>
          <div key={fadeKey} className="animate-fade-in min-w-0">
            {step === "reception" && receptionPlayer && (
              <div className="space-y-2">
                <div className="text-center">
                  <div className="scoreboard-digit text-2xl font-black">#{receptionPlayer.number}</div>
                  <div className="text-xs text-muted-foreground truncate">{receptionPlayer.name}</div>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {RECEPTION_OPTIONS.map((o) => (
                    <button
                      key={o.key}
                      type="button"
                      onClick={() => pickReception(o.key)}
                      className={`relative min-h-16 rounded-lg font-black text-3xl active:scale-95 transition ${o.className}`}
                      title={`${o.desc} · ${o.hotkey}`}
                    >
                      {o.label}
                      <span className="absolute top-1 right-1.5 text-[9px] font-bold opacity-70">{o.hotkey}</span>
                    </button>
                  ))}
                </div>
                <p className="text-[10px] text-center text-muted-foreground">
                  1# · 2+ · 30 · 4− · 5= · 6≠ — Backspace: paso anterior
                </p>
              </div>
            )}

            {step === "defense" && defensePlayer && (
              <div className="space-y-2">
                <div className="text-center">
                  <div className="text-[10px] uppercase tracking-widest font-black text-orange-500">Defensa</div>
                  <div className="scoreboard-digit text-2xl font-black">#{defensePlayer.number}</div>
                  <div className="text-xs text-muted-foreground truncate">{defensePlayer.name}</div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {DEFENSE_OPTIONS.map((o) => (
                    <button
                      key={o.key}
                      type="button"
                      onClick={() => pickDefense(o.key)}
                      className={`relative min-h-16 rounded-lg px-2 font-black text-sm active:scale-95 transition flex flex-col items-center justify-center gap-0.5 ${o.className}`}
                      title={`${o.desc} · ${o.hotkey}`}
                    >
                      <span className="text-[10px] opacity-60 font-bold uppercase tracking-tighter">
                        {o.key === "neutral" ? "Omitir" : o.desc}
                      </span>
                      <span className="text-lg">{o.label}</span>
                      <span className="absolute top-1 right-1.5 text-[9px] font-bold opacity-70">{o.hotkey}</span>
                    </button>
                  ))}
                </div>
                <p className="text-[10px] text-center text-muted-foreground">
                  1: Doble (+) · 2: Neutro · 3: Doble (-) · 0: Omitir
                </p>
              </div>
            )}


            {step === "zone" && (
              <div className="space-y-2">
                <Label htmlFor="rally-setter">Armadora / segundo toque</Label>
                <Select value={setter?.id ?? ""} onValueChange={setSelectedSetterId}>
                  <SelectTrigger id="rally-setter"><SelectValue /></SelectTrigger>
                  <SelectContent>{playersOnCourt.map(p => <SelectItem key={p.id} value={p.id}>#{p.number} {p.name}</SelectItem>)}</SelectContent>
                </Select>
                <div className="grid grid-cols-3 gap-2">
                  {ZONE_ORDER.map((z, i) => {
                    const pid = zoneAssignments[z];
                    const p = pid ? team.players.find((pl) => pl.id === pid) : undefined;
                    return (
                      <button
                        key={z}
                        type="button"
                        onClick={() => pickZone(z)}
                        className="relative min-h-[72px] rounded-lg border-2 border-border bg-card px-1 py-2 flex flex-col items-center justify-center transition active:scale-95 hover:border-primary hover:bg-primary/10"
                      >
                        <span className="absolute top-1 right-1.5 text-[9px] font-bold text-muted-foreground">{i + 1}</span>
                        <span className="text-xs font-bold">{SETTING_ATTACK_ZONE_LABEL[z]}</span>
                        {p && <span className="scoreboard-digit text-lg font-black leading-none mt-1">#{p.number}</span>}
                        {p && <span className="text-[9px] text-muted-foreground truncate max-w-full">{p.name}</span>}
                      </button>
                    );
                  })}
                </div>
                <p className="text-[11px] text-center text-muted-foreground">
                  Se auto-selecciona la jugadora en esa posición.
                </p>
                {onDirectBall && !startAtAction && (
                  <button
                    type="button"
                    onClick={pickDirectBall}
                    className="relative w-full min-h-11 rounded-lg border-2 border-dashed border-border bg-muted/40 px-3 py-2 text-xs font-bold transition active:scale-[0.98] hover:border-primary hover:bg-primary/10"
                    title="Sin armado ni ataque · 0"
                  >
                    Pelota directa al campo rival
                    <span className="block text-[10px] font-medium text-muted-foreground">Sin armado ni ataque · la jugada sigue</span>
                    <span className="absolute top-1 right-1.5 text-[9px] font-bold text-muted-foreground">0</span>
                  </button>
                )}
              </div>
            )}

            {step === "direction" && (
              <div className="space-y-2">
                <Label htmlFor="rally-attacker">Atacante real</Label>
                <Select value={attackerId ?? ""} onValueChange={setAttackerId}>
                  <SelectTrigger id="rally-attacker"><SelectValue /></SelectTrigger>
                  <SelectContent>{playersOnCourt.map(p => <SelectItem key={p.id} value={p.id}>#{p.number} {p.name}</SelectItem>)}</SelectContent>
                </Select>
                {attackerId && setter?.id === attackerId && (
                  <p role="status" className="rounded-md border border-yellow-500/40 bg-yellow-400/10 px-2 py-1 text-[11px] font-medium">
                    La misma jugadora figura como armadora y atacante. Dejalo así solo si atacó de segunda; si no, corregí una de las dos.
                  </p>
                )}
                <AttackDirectionGrid onPick={pickDirection} value={direction} subValue={subzone} />
                <p className="mt-2 text-[11px] text-center text-muted-foreground">
                  Tocá la zona (1–9) y luego el cuadrante (A–D)
                </p>
              </div>
            )}

            {step === "blocker" && (
              <div className="space-y-2">
                <div className="text-[10px] uppercase tracking-widest font-black text-muted-foreground px-1">
                  Bloqueador rival {opponentTeam ? `· ${opponentTeam.shortName ?? opponentTeam.name}` : ""}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {rivalBlockers.map((b, i) => (
                    <button
                      key={b.player.id}
                      type="button"
                      onClick={() => pickRivalBlocker(b.player.id)}
                      className="relative min-h-[84px] rounded-lg border-2 border-border bg-card px-1 py-2 flex flex-col items-center justify-center transition active:scale-95 hover:border-primary hover:bg-primary/10"
                    >
                      <span className="absolute top-1 right-1.5 text-[9px] font-bold text-muted-foreground">{i + 1}</span>
                      <span className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Zona {b.zone}</span>
                      <span className="scoreboard-digit text-xl font-black leading-none mt-1">#{b.player.number}</span>
                      <span className="text-[9px] text-muted-foreground truncate max-w-full">{b.player.name}</span>
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-center text-muted-foreground">
                  Sólo jugadores rivales en zonas delanteras (4, 3 y 2) según la rotación actual.
                </p>
              </div>
            )}

            {step === "action" && (
              <div className="flex flex-col sm:flex-row gap-3">
                {/* Positivas: izquierda */}
                <div className="flex-1 flex flex-col gap-2">
                  <div className="text-[10px] uppercase tracking-widest font-black text-success px-1">Positivas</div>
                  {ATTACK_RESULT_OPTIONS.filter((o) => {
                    const isServeOption = o.key === "serve" || o.key === "serve_error";
                    if (startAtAction) return ["serve", "point", "block"].includes(o.key);
                    if (!isServeOption) return ["point", "block"].includes(o.key);
                    return o.key === "serve" && !!serverPlayerId && attackerId === serverPlayerId;
                  }).map((o) => (
                    <button
                      key={o.key}
                      type="button"
                      onClick={() => pickActionKind(o.key)}
                      className="relative min-h-[56px] rounded-lg font-bold text-sm active:scale-95 transition bg-success text-success-foreground hover:bg-success/90"
                    >
                      {o.label}
                      <span className="absolute top-1 right-1.5 text-[9px] font-bold opacity-70">{o.hotkey}</span>
                    </button>
                  ))}
                </div>
                {/* Negativas: derecha */}
                <div className="flex-1 flex flex-col gap-2">
                  <div className="text-[10px] uppercase tracking-widest font-black text-destructive px-1">Negativas</div>
                  {ATTACK_RESULT_OPTIONS.filter((o) => {
                    const isServeOption = o.key === "serve" || o.key === "serve_error";
                    if (startAtAction) return ["serve_error", "attack_error", "unforced"].includes(o.key);
                    if (!isServeOption) return ["attack_error", "unforced", "blocked_by_rival"].includes(o.key);
                    return o.key === "serve_error" && !!serverPlayerId && attackerId === serverPlayerId;
                  }).map((o) => (
                    <button
                      key={o.key}
                      type="button"
                      onClick={() => pickActionKind(o.key)}
                      className="relative min-h-[56px] rounded-lg font-bold text-sm active:scale-95 transition bg-destructive/90 text-destructive-foreground hover:bg-destructive"
                    >
                      {o.label}
                      <span className="absolute top-1 right-1.5 text-[9px] font-bold opacity-70">{o.hotkey}</span>
                    </button>
                  ))}
                </div>
                {/* Continuidad: la jugada sigue */}
                {!startAtAction && (
                  <div className="flex-1 flex flex-col gap-2">
                    <div className="text-[10px] uppercase tracking-widest font-black text-muted-foreground px-1">Continuidad</div>
                    {ATTACK_RESULT_OPTIONS.filter((o) => ["defended", "continue"].includes(o.key)).map((o) => (
                      <button
                        key={o.key}
                        type="button"
                        onClick={() => pickActionKind(o.key)}
                        className="relative min-h-[56px] rounded-lg font-bold text-sm active:scale-95 transition bg-yellow-400 text-black hover:bg-yellow-400/90"
                      >
                        {o.label}
                        <span className="absolute top-1 right-1.5 text-[9px] font-bold opacity-70">{o.hotkey}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

          </div>

          {/* Resumen lateral (oculto en modo planillero rápido) */}
          {!startAtAction && (
            <aside className="hidden md:flex flex-col gap-1 rounded-lg border border-border/60 bg-muted/30 p-2 self-start">
              <p className="text-[10px] uppercase tracking-widest text-muted-foreground font-bold px-1">
                Resumen del rally
              </p>
              {summary.length === 0 && (
                <p className="text-[11px] text-muted-foreground px-1 py-2">Todavía no hay datos.</p>
              )}
              {summary.map((s) => (
                <div key={s.label} className="flex items-baseline justify-between gap-2 px-1 py-0.5 text-[11px] border-b border-border/40 last:border-0">
                  <span className="text-muted-foreground">{s.label}</span>
                  <span className="font-bold text-right truncate">{s.value}</span>
                </div>
              ))}
            </aside>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
