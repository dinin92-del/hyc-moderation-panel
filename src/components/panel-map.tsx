"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import maplibregl from "maplibre-gl";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fetchMapPoints, type MapPointsResult } from "@/lib/map-points";
import {
  MAP_CATEGORIES,
  MAP_FALLBACK_COLOR,
  MAP_LEGACY_TYPES,
  categoryOfType,
  loadSelectedTypes,
  saveSelectedTypes,
} from "@/lib/mapa-kategorie";
import { loadMapStyle } from "@/lib/mapa-style";
import { STATE_LABEL } from "@/lib/labels";
import { SHELTER_TYPE_LABEL } from "@/lib/taxonomy";

/** Punkt wskazany z innego miejsca panelu (np. „Pokaż na mapie”). */
export type MapMarker = { lat: number; lon: number; label: string; color: string };

type Props = {
  /** Gdy podane, mapa dopasowuje widok do znaczników (jeden: z16). */
  markers?: MapMarker[];
  /** Klik w punkt z bazy. */
  onOpenPoint?: (pointId: string) => void;
  className?: string;
};

// Poniżej tego zoomu widok obejmuje pół kraju: nie pytamy serwera, prosimy o przybliżenie.
const MIN_FETCH_ZOOM = 7;
const FETCH_DEBOUNCE_MS = 300;
const LOAD_TIMEOUT_MS = 15000;
// Pierwsze otwarcie: Kraków, zoom na którym punktów jest jeszcze mniej niż limit serwera.
const DEFAULT_VIEW = { center: [19.94, 50.06] as [number, number], zoom: 10 };
const POINTS_SOURCE = "panel-punkty";
// Przypis jak w apce (AppConstants.vectorMapAttribution) plus źródła cienia terenu ze stylu.
const ATTRIBUTION =
  '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>' +
  " · cień terenu: GUGiK, ČÚZK, ÚGKK SR, Copernicus";

// Ostatni widok przeżywa przełączanie zakładek i zamknięcie okna z mapą.
let lastView: { center: [number, number]; zoom: number } | null = null;

type Fetched = { bbox: [number, number, number, number]; zoom: number };

/** Zmiana rozmiaru kontenera też woła `moveend` (MapLibre): widok w całości objęty ostatnim pobraniem nie pyta serwera. */
function isCovered(map: maplibregl.Map, last: Fetched | null) {
  if (!last || Math.abs(map.getZoom() - last.zoom) > 1e-6) return false;
  const b = map.getBounds();
  return b.getWest() >= last.bbox[0] && b.getSouth() >= last.bbox[1] && b.getEast() <= last.bbox[2] && b.getNorth() <= last.bbox[3];
}

const categoryColorExpression = (): maplibregl.ExpressionSpecification => [
  "match",
  ["get", "kat"],
  ...MAP_CATEGORIES.flatMap((c) => [c.id, c.color]),
  MAP_FALLBACK_COLOR,
] as unknown as maplibregl.ExpressionSpecification;

/** MapLibre rzuca wyjątek na współrzędnej spoza zakresu albo NaN, więc zły znacznik odpada, zanim dotrze do mapy. */
const validMarker = (m: MapMarker) =>
  Number.isFinite(m.lat) && Number.isFinite(m.lon) && Math.abs(m.lat) <= 90 && Math.abs(m.lon) <= 180;

/** Mapa otwarta ze znacznikami startuje od razu na nich, bez ładowania kafli cudzego widoku. */
function initialCamera(all: MapMarker[] | undefined) {
  const markers = all?.filter(validMarker);
  if (!markers?.length) {
    return { center: lastView?.center ?? DEFAULT_VIEW.center, zoom: lastView?.zoom ?? DEFAULT_VIEW.zoom };
  }
  if (markers.length === 1) return { center: [markers[0].lon, markers[0].lat] as [number, number], zoom: 16 };
  const bounds = new maplibregl.LngLatBounds();
  markers.forEach((m) => bounds.extend([m.lon, m.lat]));
  return { bounds, fitBoundsOptions: { padding: 80, maxZoom: 16 } };
}

export default function PanelMap({ markers, onOpenPoint, className }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestId = useRef(0);
  const lastFetch = useRef<Fetched | null>(null);
  const onOpenPointRef = useRef(onOpenPoint);
  useEffect(() => { onOpenPointRef.current = onOpenPoint; }, [onOpenPoint]);
  // Mapa ze znacznikami ma widok wskazany z zewnątrz: nie nadpisuje zapamiętanego widoku zakładki.
  const markersRef = useRef(markers);
  useEffect(() => { markersRef.current = markers; }, [markers]);

  // Komponent ładuje się tylko w przeglądarce (`dynamic` z ssr: false), więc localStorage jest.
  const [selected, setSelected] = useState<Set<string>>(loadSelectedTypes);
  const selectedRef = useRef(selected);
  const [ready, setReady] = useState(false);
  const [mapLoaded, setMapLoaded] = useState(false);
  // null do pierwszej odpowiedzi serwera: zero przed nią byłoby kłamstwem.
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const [truncated, setTruncated] = useState<number | null>(null);
  const [zoomedOut, setZoomedOut] = useState(false);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [mapError, setMapError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const map = mapRef.current;
    if (!map) return;
    const id = ++requestId.current;
    if (map.getZoom() < MIN_FETCH_ZOOM) {
      lastFetch.current = null;
      (map.getSource(POINTS_SOURCE) as maplibregl.GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: [] });
      setZoomedOut(true);
      setCounts(null);
      setTruncated(null);
      setFetchError(null);
      setLoading(false);
      return;
    }
    setZoomedOut(false);
    setLoading(true);
    const b = map.getBounds();
    const bbox: [number, number, number, number] = [
      Math.max(-180, b.getWest()), Math.max(-90, b.getSouth()), Math.min(180, b.getEast()), Math.min(90, b.getNorth()),
    ];
    lastFetch.current = { bbox, zoom: map.getZoom() };
    let result: MapPointsResult;
    try {
      result = await fetchMapPoints(bbox, [...selectedRef.current]);
    } catch (e) {
      if (id !== requestId.current || mapRef.current !== map) return;
      console.error("moderatorMapPoints", e);
      lastFetch.current = null;
      setFetchError(e instanceof Error ? e.message : "Nie udało się wczytać punktów.");
      setCounts(null);
      setTruncated(null);
      // Stare punkty przy zmienionym wyborze typów byłyby kłamstwem, więc znikają razem z licznikami.
      (map.getSource(POINTS_SOURCE) as maplibregl.GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: [] });
      setLoading(false);
      return;
    }
    // Odpowiedź na starszy widok albo na już zamkniętą mapę niczego nie nadpisuje.
    if (id !== requestId.current || mapRef.current !== map) return;
    setFetchError(null);
    setLoading(false);
    setCounts(result.counts);
    setTruncated(result.truncated ? result.total : null);
    (map.getSource(POINTS_SOURCE) as maplibregl.GeoJSONSource | undefined)?.setData({
      type: "FeatureCollection",
      features: result.points.map(([pid, lat, lon, type, name, state]) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [lon, lat] },
        properties: { id: pid, type, name, state: state ?? "", kat: categoryOfType(type) ?? "" },
      })),
    });
  }, []);

  const schedule = useCallback((delay: number) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void refresh(), delay);
  }, [refresh]);

  // Tworzenie mapy raz. Znaczniki i wybór typów obsługują osobne efekty niżej.
  useEffect(() => {
    let cancelled = false;
    let loadTimeout: ReturnType<typeof setTimeout> | undefined;
    const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 10 });
    (async () => {
      let loaded: Awaited<ReturnType<typeof loadMapStyle>>;
      try {
        loaded = await loadMapStyle();
      } catch (e) {
        if (cancelled) return;
        console.error("Mapa: styl", e);
        setMapError("Nie udało się wczytać stylu mapy. Sprawdź połączenie i odśwież stronę.");
        return;
      }
      try {
        // MapLibre nie zgłasza braku CORS na kaflach, tylko nigdy nie kończy ładowania.
        // Jedno żądanie sondy pokazuje powód od razu, a nie po 15 s. Bez opcji `cache`: sonda ma
        // trafić w tę samą pamięć przeglądarki co kafle, więc stara kopia bez nagłówka też ją wywali.
        const res = await fetch(loaded.probeUrl, { signal: AbortSignal.timeout(LOAD_TIMEOUT_MS) });
        void res.body?.cancel();
      } catch (e) {
        if (cancelled) return;
        console.error("Mapa: sonda kafli", e);
        setMapError(
          "Kafle mapy są niedostępne dla panelu: brak nagłówka CORS na tiles.hycmap.com albo brak " +
            "połączenia. Sprawdź połączenie, a jeśli nie pomaga, zgłoś to administratorowi.",
        );
        return;
      }
      if (cancelled || !container.current) return;
      loadTimeout = setTimeout(() => {
        setMapError("Ładowanie mapy trwa zbyt długo. Sprawdź połączenie i odśwież stronę.");
      }, LOAD_TIMEOUT_MS);
      let map: maplibregl.Map;
      try {
        map = new maplibregl.Map({
          container: container.current,
          style: loaded.style,
          ...initialCamera(markersRef.current),
          attributionControl: { compact: false, customAttribution: ATTRIBUTION },
          dragRotate: false,
        });
      } catch (e) {
        // Najczęściej brak WebGL (wyłączona akceleracja, zdalny pulpit): bez tego mapa wisiałaby na „Ładowanie mapy…”.
        clearTimeout(loadTimeout);
        console.error("Mapa: start", e);
        setMapError("Nie udało się uruchomić mapy. Sprawdź, czy przeglądarka ma włączoną akcelerację sprzętową (WebGL), i odśwież stronę.");
        return;
      }
      mapRef.current = map;
      map.touchZoomRotate.disableRotation();
      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
      // Warstwa punktów nie czeka na kafle całego widoku (`load`), tylko na sam styl.
      map.on("load", () => {
        clearTimeout(loadTimeout);
        setMapError(null);
        setMapLoaded(true);
      });
      map.on("style.load", () => {
        map.addSource(POINTS_SOURCE, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
        map.addLayer({
          id: POINTS_SOURCE,
          type: "circle",
          source: POINTS_SOURCE,
          paint: {
            "circle-radius": ["interpolate", ["linear"], ["zoom"], 7, 3, 12, 5, 16, 8],
            "circle-color": categoryColorExpression(),
            "circle-stroke-color": "#ffffff",
            "circle-stroke-width": 1.5,
          },
        });
        map.on("mouseenter", POINTS_SOURCE, (e) => {
          map.getCanvas().style.cursor = "pointer";
          const f = e.features?.[0];
          if (!f || f.geometry.type !== "Point") return;
          const type = String(f.properties?.type ?? "");
          const name = String(f.properties?.name ?? "");
          // Punkt użytkownika czeka na decyzję: apka pokazuje go tylko autorowi, więc moderator
          // musi to widzieć na mapie. Zatwierdzony (i punkt bazy) bez dopisku.
          const state = String(f.properties?.state ?? "");
          const waiting = state && state !== "approved" ? ` · ${STATE_LABEL[state] ?? state}` : "";
          popup
            .setLngLat(f.geometry.coordinates as [number, number])
            .setText(`${name || "Bez nazwy"} · ${SHELTER_TYPE_LABEL[type] ?? type}${waiting}`)
            .addTo(map);
        });
        map.on("mouseleave", POINTS_SOURCE, () => {
          map.getCanvas().style.cursor = "";
          popup.remove();
        });
        map.on("click", POINTS_SOURCE, (e) => {
          const pid = e.features?.[0]?.properties?.id;
          if (typeof pid === "string") onOpenPointRef.current?.(pid);
        });
        setReady(true);
      });
      map.on("moveend", () => {
        if (!markersRef.current?.length) {
          const c = map.getCenter();
          lastView = { center: [c.lng, c.lat], zoom: map.getZoom() };
        }
        if (!isCovered(map, lastFetch.current)) schedule(FETCH_DEBOUNCE_MS);
      });
      // Błędy pojedynczych kafli (poza pokryciem) są normalne, więc tylko do konsoli.
      map.on("error", (e) => console.warn("MapLibre", e.error?.message ?? e));
    })();
    return () => {
      cancelled = true;
      clearTimeout(loadTimeout);
      if (timer.current) clearTimeout(timer.current);
      popup.remove();
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, [schedule]);

  // Pierwsze pobranie po załadowaniu mapy i po zmianie wyboru typów. Debounce zbija serię
  // kliknięć w jedno zapytanie (każde kosztuje serwer).
  useEffect(() => {
    if (ready) schedule(FETCH_DEBOUNCE_MS);
  }, [ready, selected, schedule]);

  // Znaczniki wskazane z zewnątrz: widok dopasowany, jeden znacznik z16.
  const markersKey = JSON.stringify(markers ?? []);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const list: MapMarker[] = (JSON.parse(markersKey) as MapMarker[]).filter(validMarker);
    if (list.length === 0) return;
    const created = list.map((m) => {
      const marker = new maplibregl.Marker({ color: m.color }).setLngLat([m.lon, m.lat]).addTo(map);
      marker.getElement().title = m.label;
      return marker;
    });
    if (list.length === 1) {
      map.jumpTo({ center: [list[0].lon, list[0].lat], zoom: 16 });
    } else {
      const bounds = new maplibregl.LngLatBounds();
      list.forEach((m) => bounds.extend([m.lon, m.lat]));
      map.fitBounds(bounds, { padding: 80, maxZoom: 16, duration: 0 });
    }
    return () => created.forEach((m) => m.remove());
  }, [markersKey, ready]);

  function toggleTypes(types: string[], on: boolean) {
    const next = new Set(selectedRef.current);
    for (const t of types) { if (on) next.add(t); else next.delete(t); }
    selectedRef.current = next;
    saveSelectedTypes(next);
    setSelected(next);
  }

  return (
    <div className={`flex min-h-0 flex-col gap-2 ${className ?? ""}`}>
      <div className="flex flex-wrap items-center gap-2">
        {MAP_CATEGORIES.map((cat) => {
          const total = cat.types.reduce((sum, t) => sum + (counts?.[t] ?? 0), 0);
          // Stan czipa liczymy po typach widocznych na liście. Wycofane kody bez trafień
          // w widoku nie mogą zostawiać czipa „częściowego”, którego nie da się wyjaśnić.
          const shown = cat.types.filter((t) => !MAP_LEGACY_TYPES.has(t) || (counts?.[t] ?? 0) > 0);
          const onCount = shown.filter((t) => selected.has(t)).length;
          const all = onCount === shown.length;
          const some = onCount > 0 && !all;
          return (
            <div key={cat.id} className="inline-flex items-center">
              <button
                type="button"
                aria-pressed={all ? true : some ? "mixed" : false}
                title={counts ? `W widoku: ${total}, razem z odznaczonymi typami` : undefined}
                onClick={() => toggleTypes(cat.types, !all)}
                className="inline-flex h-7 items-center gap-1.5 rounded-l-full border px-2.5 text-xs transition-colors"
                style={{
                  borderColor: cat.color,
                  backgroundColor: all ? cat.color : "transparent",
                  color: all ? "#fff" : cat.color,
                  opacity: onCount === 0 ? 0.5 : 1,
                  borderStyle: some ? "dashed" : "solid",
                }}
              >
                {cat.label}
                {/* Zawsze w DOM i stałej szerokości: pojawienie się albo zmiana liczby cyfr przestawiałaby zawijanie czipów, a to zmienia wysokość mapy (resize woła `moveend`). */}
                <span className={`inline-block min-w-[5ch] text-right tabular-nums opacity-80 ${counts ? "" : "invisible"}`}>{total}</span>
              </button>
              <button
                type="button"
                aria-label={`Typy w kategorii ${cat.label}`}
                aria-expanded={expanded === cat.id}
                onClick={() => setExpanded(expanded === cat.id ? null : cat.id)}
                className="inline-flex h-7 items-center rounded-r-full border border-l-0 px-1.5"
                style={{ borderColor: cat.color, color: cat.color }}
              >
                <ChevronDown className={`h-3.5 w-3.5 transition-transform ${expanded === cat.id ? "rotate-180" : ""}`} />
              </button>
            </div>
          );
        })}
        {/* Zawsze zajmuje miejsce: zawijanie tekstu zmieniałoby wysokość mapy, a to woła `moveend` i kolejne pobranie. */}
        <span role="status" className={`text-xs text-muted-foreground ${loading ? "" : "invisible"}`}>Ładowanie punktów…</span>
      </div>

      {expanded && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-md border bg-background px-3 py-2 text-xs">
          {MAP_CATEGORIES.find((c) => c.id === expanded)?.types
            .filter((t) => !MAP_LEGACY_TYPES.has(t) || (counts?.[t] ?? 0) > 0)
            .map((t) => (
              <label key={t} className="inline-flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  className="h-3.5 w-3.5 accent-foreground"
                  checked={selected.has(t)}
                  onChange={(e) => toggleTypes([t], e.target.checked)}
                />
                {SHELTER_TYPE_LABEL[t] ?? t}
                {counts && <span className="tabular-nums text-muted-foreground">{counts[t] ?? 0}</span>}
              </label>
            ))}
        </div>
      )}

      {/* Komunikaty leżą NA mapie, nie nad nią: ich pojawienie się zmieniałoby wysokość mapy, a to woła
          `moveend` i zbędne pobranie (każde kosztuje serwer). */}
      <div className="relative flex min-h-72 flex-1 flex-col">
        <div ref={container} className="min-h-0 flex-1 overflow-hidden rounded-lg border" />
        <div aria-live="polite" className="pointer-events-none absolute left-2 right-14 top-2 z-10 flex flex-col items-start gap-2">
          {mapError && (
            <div role="alert" className="pointer-events-auto flex items-start gap-2 rounded-md border border-destructive/40 bg-background px-3 py-2 text-sm text-destructive shadow-sm">
              <span aria-hidden="true">⚠</span>
              <span>{mapError}</span>
            </div>
          )}
          {fetchError && (
            <div role="alert" className="pointer-events-auto flex items-center gap-3 rounded-md border border-destructive/40 bg-background px-3 py-2 text-sm text-destructive shadow-sm">
              <span><span aria-hidden="true">⚠ </span>Nie udało się wczytać punktów: {fetchError}</span>
              <Button size="sm" variant="outline" className="h-7" onClick={() => schedule(0)}>Ponów</Button>
            </div>
          )}
          {!mapLoaded && !mapError && (
            <p className="rounded-md border bg-background px-3 py-2 text-sm text-muted-foreground shadow-sm">Ładowanie mapy…</p>
          )}
          {zoomedOut && !mapError && (
            <p className="rounded-md border bg-background px-3 py-2 text-sm text-muted-foreground shadow-sm">
              Przybliż mapę, żeby zobaczyć punkty.
            </p>
          )}
          {truncated !== null && (
            <p className="rounded-md border border-amber-500/40 bg-background px-3 py-2 text-sm text-amber-700 shadow-sm dark:text-amber-500">
              W tym widoku jest {truncated} wybranych punktów, za dużo na mapę. Przybliż albo odznacz kategorie.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
