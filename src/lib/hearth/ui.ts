/** Screen state that belongs to this device, shared by both circles. */
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { GPS_IDLE, type GpsStatus } from "@/lib/hearth/gps";
import { uid } from "@/lib/hearth/geo";
import type { Tab } from "@/lib/hearth/types";
import { ME } from "@/lib/hearth/types";

export type Mode = "demo" | "live";

export type Dialog = { kind: "circle"; code?: string } | { kind: "invite" } | null;

export interface Toast {
  id: string;
  message: string;
  tone: "info" | "error";
}

export interface UiState {
  mode: Mode;
  introSeen: boolean;
  wantGps: boolean;
  tab: Tab;
  selectedId: string | null;
  dropping: boolean;
  fitNonce: number;
  locateNonce: number;
  gps: GpsStatus;
  gpsRetry: number;
  dialog: Dialog;
  toasts: Toast[];
  setMode: (mode: Mode) => void;
  setTab: (tab: Tab) => void;
  select: (id: string | null) => void;
  dismissIntro: () => void;
  setWantGps: (on: boolean) => void;
  setDropping: (on: boolean) => void;
  fit: () => void;
  locateMe: () => void;
  openDialog: (dialog: Dialog) => void;
  toast: (message: string, tone?: Toast["tone"]) => void;
  dismissToast: (id: string) => void;
}

export const useUi = create<UiState>()(
  persist(
    (set) => ({
      mode: "demo",
      introSeen: false,
      wantGps: false,
      tab: "people",
      selectedId: null,
      dropping: false,
      fitNonce: 0,
      locateNonce: 0,
      gps: GPS_IDLE,
      gpsRetry: 0,
      dialog: null,
      toasts: [],

      setMode: (mode) =>
        set((s) => ({ mode, selectedId: null, tab: "people", fitNonce: s.fitNonce + 1 })),
      setTab: (tab) => set({ tab }),
      select: (id) => set((s) => ({ selectedId: id, tab: id ? "people" : s.tab })),
      dismissIntro: () => set({ introSeen: true }),
      setWantGps: (on) => set((s) => ({ wantGps: on, gpsRetry: s.gpsRetry + 1 })),
      setDropping: (on) => set({ dropping: on }),
      fit: () => set((s) => ({ fitNonce: s.fitNonce + 1 })),
      locateMe: () =>
        set((s) => ({
          selectedId: ME,
          tab: "people",
          wantGps: true,
          gpsRetry: s.gpsRetry + 1,
          locateNonce: s.locateNonce + 1,
        })),
      openDialog: (dialog) => set({ dialog }),
      toast: (message, tone = "info") =>
        set((s) => ({
          toasts: [...s.toasts.filter((t) => t.message !== message), { id: uid("t"), message, tone }]
            .slice(-3),
        })),
      dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
    }),
    {
      name: "hearth-ui-v1",
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({ mode: s.mode, introSeen: s.introSeen, wantGps: s.wantGps }),
    },
  ),
);
