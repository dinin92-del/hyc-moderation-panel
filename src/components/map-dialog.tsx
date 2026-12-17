"use client";

import dynamic from "next/dynamic";
import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import type { KebabAction } from "@/components/common";
import { usePointCard } from "@/components/point-card-context";
import type { MapMarker } from "@/components/panel-map";

// maplibre-gl sięga po `window`, więc ładujemy go tylko w przeglądarce i dopiero,
// gdy ktoś otworzy mapę. Reszta panelu nie płaci za jego rozmiar.
export const PanelMap = dynamic(() => import("@/components/panel-map"), {
  ssr: false,
  loading: () => <p className="px-1 py-6 text-sm text-muted-foreground">Ładowanie mapy…</p>,
});

export const MARKER_COLOR = { subject: "#2563EB", before: "#6B7280", after: "#16A34A" } as const;

type MapView = { title: string; markers: MapMarker[] };
type MapDialogApi = {
  showOnMap: (title: string, markers: MapMarker[]) => void;
  view: MapView | null;
  close: () => void;
};

const MapDialogContext = createContext<MapDialogApi>({ showOnMap: () => {}, view: null, close: () => {} });

export const useMapDialog = () => useContext(MapDialogContext);

/** Pozycja menu „Pokaż na mapie”, albo nic, gdy punkt nie ma pozycji. */
export function showOnMapActions(
  api: Pick<MapDialogApi, "showOnMap">,
  lat: number | null | undefined,
  lon: number | null | undefined,
  label?: string | null,
): KebabAction[] {
  if (lat == null || lon == null) return [];
  const name = label || "Punkt";
  return [{
    label: "Pokaż na mapie",
    onClick: () => api.showOnMap(name, [{ lat, lon, label: name, color: MARKER_COLOR.subject }]),
  }];
}

/** Stan okna z mapą. Leży NAD PointCardProvider, żeby karta punktu mogła je otwierać. */
export function MapDialogProvider({ children }: { children: React.ReactNode }) {
  const [view, setView] = useState<MapView | null>(null);
  const showOnMap = useCallback((title: string, markers: MapMarker[]) => setView({ title, markers }), []);
  const close = useCallback(() => setView(null), []);
  const api = useMemo(() => ({ showOnMap, view, close }), [showOnMap, view, close]);
  return <MapDialogContext.Provider value={api}>{children}</MapDialogContext.Provider>;
}

/** Samo okno. Stoi POD PointCardProvider, bo klik w punkt otwiera jego kartę. */
export function MapDialogHost() {
  const { view, close } = useMapDialog();
  const { openCard } = usePointCard();
  return (
    <Dialog open={view !== null} onOpenChange={(open) => { if (!open) close(); }}>
      {view && (
        <DialogContent className="flex h-[85vh] max-w-5xl flex-col">
          <DialogTitle>{view.title}</DialogTitle>
          {view.markers.length > 1 && (
            <div className="mb-2 flex flex-wrap gap-4 text-xs">
              {view.markers.map((m) => (
                <span key={m.label} className="inline-flex items-center gap-1.5">
                  <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: m.color }} />
                  {m.label}
                </span>
              ))}
            </div>
          )}
          <PanelMap
            className="flex-1"
            markers={view.markers}
            // Karta punktu otwiera się nad tym oknem tylko, gdy to okno zniknie.
            onOpenPoint={(id) => { close(); openCard(id); }}
          />
        </DialogContent>
      )}
    </Dialog>
  );
}
