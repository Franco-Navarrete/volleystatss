import { useState } from "react";
import { AlertTriangle, Check, CloudOff, CloudUpload, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useCloudSyncStatus, type SyncPhase } from "@/lib/cloud-sync-status";
import { resolveSyncConflict, retryCloudSync } from "@/lib/cloud-sync";

const LABELS: Record<SyncPhase, string> = {
  idle: "",
  loading: "Leyendo la nube…",
  "load-error": "No se pudo leer la nube · reintentando",
  saved: "Guardado en la nube",
  pending: "Guardado pendiente",
  saving: "Guardando…",
  offline: "Sin conexión · sin guardar",
  error: "No se pudo guardar · reintentando",
  conflict: "Conflicto con otro dispositivo",
};

/** Indica si lo cargado ya está confirmado en la nube y avisa cuando algo queda sin guardar. */
export function CloudSaveStatus({ matchId }: { matchId?: string }) {
  const { phase, pendingMatchIds, conflicts, lastError } = useCloudSyncStatus();
  const [open, setOpen] = useState(false);
  if (phase === "idle") return null;
  const ok = phase === "saved";
  const busy = phase === "saving" || phase === "loading" || phase === "pending";
  const mine = matchId ? pendingMatchIds.includes(matchId) : pendingMatchIds.length > 0;
  const conflict = conflicts.find((c) => !matchId || c.matchId === matchId) ?? conflicts[0];
  const Icon = ok ? Check : busy ? (phase === "pending" ? CloudUpload : Loader2) : phase === "conflict" ? AlertTriangle : CloudOff;

  return (
    <div className="ml-auto flex flex-wrap items-center gap-1">
      <span
        role="status"
        data-testid="cloud-save-status"
        data-state={phase}
        data-pending={mine ? "true" : "false"}
        title={lastError ?? undefined}
        className={ok ? "text-success" : busy ? "text-muted-foreground" : "text-warning font-medium"}
      >
        <Icon className={`inline size-3 mr-1 ${phase === "saving" || phase === "loading" ? "animate-spin" : ""}`} />
        {LABELS[phase]}
      </span>
      {(phase === "error" || phase === "load-error") && (
        <Button size="sm" variant="ghost" onClick={() => retryCloudSync()}>Reintentar ahora</Button>
      )}
      {phase === "conflict" && conflict && (
        <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Resolver</Button>
      )}
      {conflict && (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{conflict.kind === "rejected" ? "El partido no se pudo guardar" : "Dos versiones del mismo partido"}</DialogTitle>
              <DialogDescription>
                {conflict.kind === "rejected"
                  ? `${conflict.message ?? "La nube rechazó el guardado."} Lo cargado sigue en este dispositivo.`
                  : `Otro dispositivo guardó este partido con ${conflict.cloudEvents} acciones. En este dispositivo hay ${conflict.localEvents}. No se pisó ninguna de las dos: elegí cuál conservar.`}
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-2">
              {conflict.kind === "conflict" && (
                <Button variant="outline" onClick={() => { resolveSyncConflict(conflict.matchId, "cloud"); setOpen(false); }}>
                  Usar la versión de la nube ({conflict.cloudEvents} acciones)
                </Button>
              )}
              <Button onClick={() => { resolveSyncConflict(conflict.matchId, "local"); setOpen(false); }}>
                {conflict.kind === "rejected" ? "Reintentar el guardado" : `Conservar la de este dispositivo (${conflict.localEvents} acciones)`}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
