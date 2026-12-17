import type { StyleSpecification } from "maplibre-gl";

// Styl mapy apki w wersji dla panelu. Plik `public/mapa/style.json`, sprite i glyphy
// generuje `scripts/wektor/styl/eksport_stylu_panelu.py` w repo hyc_do_budy, nie edytuj
// ich ręcznie. Po nowym prefiksie kafli uruchom eksport i zatwierdź wynik tutaj.
// Instrukcja: docs/runbook-r2-i-narzedzia-kafli.md §1.13 w repo apki.

// Ikony OSM ze stylu (ławki, parkingi, przystanki) dublowałyby nasze kółka punktów.
// Szczyty (`poi-peak*`) zostają.
const HIDDEN_LAYERS = new Set(["poi", "poi-ustepujace", "poi-pod-szczytami"]);

// Kafel, który na pewno istnieje (okolice Krakowa, z10). Sonda wykrywa brak CORS,
// bo MapLibre w takim przypadku nie zgłasza błędu, tylko nigdy nie kończy ładowania.
export const PROBE_TILE = { z: 10, x: 568, y: 351 };

const DATE_PLACEHOLDER = "{{DZIS_MMDD}}";

function fillDate(value: unknown, mmdd: number): unknown {
  if (value === DATE_PLACEHOLDER) return mmdd;
  return Array.isArray(value) ? value.map((v) => fillDate(v, mmdd)) : value;
}

export async function loadMapStyle(): Promise<{ style: StyleSpecification; probeUrl: string }> {
  const res = await fetch("/mapa/style.json");
  if (!res.ok) throw new Error(`Styl mapy: HTTP ${res.status}`);
  const raw = (await res.json()) as Omit<StyleSpecification, "layers"> & { layers: Array<{ id: string; filter?: unknown }> };
  // MapLibre GL JS wymaga ADRESÓW BEZWZGLĘDNYCH sprite i glyphów.
  const now = new Date();
  const mmdd = (now.getMonth() + 1) * 100 + now.getDate();
  const layers = raw.layers
    .filter((l) => !HIDDEN_LAYERS.has(l.id))
    .map((l) => (l.filter ? { ...l, filter: fillDate(l.filter, mmdd) } : l));
  const style = {
    ...raw,
    sprite: `${window.location.origin}${raw.sprite}`,
    glyphs: `${window.location.origin}${raw.glyphs}`,
    // Jak w apce (`_zeroTransitions`): bez zanikania symboli, etykiety nie migoczą przy ruchu.
    transition: { duration: 0, delay: 0 },
    layers,
  } as unknown as StyleSpecification;
  const tiles = (raw.sources.hyc as { tiles?: string[] }).tiles?.[0];
  if (!tiles) throw new Error("Styl mapy: brak adresu kafli głównego źródła");
  const probeUrl = tiles
    .replace("{z}", String(PROBE_TILE.z))
    .replace("{x}", String(PROBE_TILE.x))
    .replace("{y}", String(PROBE_TILE.y));
  return { style, probeUrl };
}
