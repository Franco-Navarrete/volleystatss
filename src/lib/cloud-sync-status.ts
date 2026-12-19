import { create } from "zustand";

export type SyncPhase =
  | "idle"
  | "loading"
  | "load-error"
  | "saved"
  | "pending"
  | "saving"
  | "offline"
  | "error"
  | "conflict";

export type SyncConflict = {
  matchId: string;
  kind: "conflict" | "rejected";
  cloudEvents: number;
  localEvents: number;
  message?: string;
};

export type CloudSyncStatus = {
  phase: SyncPhase;
  /** Partidos con acciones que la nube todavía no confirmó. */
  pendingMatchIds: string[];
  pendingMeta: boolean;
  conflicts: SyncConflict[];
  lastSavedAt: number | null;
  lastSaveMs: number | null;
  lastError: string | null;
  attempts: number;
};

export const useCloudSyncStatus = create<CloudSyncStatus>(() => ({
  phase: "idle",
  pendingMatchIds: [],
  pendingMeta: false,
  conflicts: [],
  lastSavedAt: null,
  lastSaveMs: null,
  lastError: null,
  attempts: 0,
}));
