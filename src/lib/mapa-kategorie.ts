// Kategorie punktów na mapie panelu. Lustro `ShelterType.category` w apce
// (lib/core/models/shelter.dart): każdy typ należy do JEDNEJ kategorii, kolory to
// `categoryIconColor` (lib/shared/widgets/category_icon_color.dart). Mapa filtruje po
// TYPIE (checkboxy), a kategoria jest ich grupą z jednym kliknięciem.
//
// ⛔ Zmieniasz przypisanie typu albo kolor w apce → zmieniasz tutaj w tej samej robocie.
// Repo apki tej kopii nie widzi (patrz nagłówek taxonomy.ts), więc rozjazd nie zapali CI.

export type MapCategory = {
  id: string;
  label: string;
  color: string;
  types: string[];
};

export const MAP_CATEGORIES: MapCategory[] = [
  {
    id: "schronienie",
    label: "Schronienia",
    color: "#4A7C2F",
    types: [
      "schronisko", "schron", "stanica", "baza_namiotowa", "miejsce_biwakowe", "obserwacyjne",
      "schronienie_skalne", "opuszczone", "wiata", "schronienie", "przystanek", "nieznane",
      // Kody wycofane, które mogą siedzieć w starych dokumentach.
      "bacowka", "chatka", "wiata_rowerowa", "altana", "daszek", "pasnik",
    ],
  },
  { id: "nocleg", label: "Noclegi", color: "#50469D", types: ["nocleg", "dom_turysty"] },
  { id: "woda", label: "Woda", color: "#008ADF", types: ["woda_pitna", "woda_do_przegotowania", "woda_niepotwierdzona"] },
  { id: "gastronomia", label: "Gastronomia", color: "#D85C00", types: ["restauracja"] },
  { id: "medyczne", label: "Medyczne", color: "#B3261E", types: ["ratownictwo_gorskie", "apteka", "apteczka", "defibrylator"] },
  { id: "sklep", label: "Sklepy", color: "#C4367C", types: ["sklep"] },
  { id: "toalety", label: "Toalety", color: "#008586", types: ["toaleta"] },
  { id: "parkingi", label: "Parkingi", color: "#2261F2", types: ["parking", "parking_zadaszony"] },
];

/** Typy wyłączone przy pierwszym otwarciu: tysiące punktów, które zasłaniają resztę. */
export const MAP_DEFAULT_OFF = new Set(["parking", "parking_zadaszony", "przystanek"]);

/** Kody wycofane z wyboru: wiersz w liście typów pokazujemy tylko, gdy w widoku coś jeszcze nimi jest. */
export const MAP_LEGACY_TYPES = new Set([
  "bacowka", "chatka", "wiata_rowerowa", "altana", "daszek", "pasnik", "dom_turysty", "defibrylator", "parking_zadaszony",
]);

/**
 * Rezerwowy kolor. Typ spoza [MAP_CATEGORIES] nie jest wybieralny, więc go nie pobieramy:
 * nowy typ w taksonomii (taxonomy.ts) dopisz też do kategorii powyżej.
 */
export const MAP_FALLBACK_COLOR = "#6B6B6B";

export const MAP_ALL_TYPES: string[] = MAP_CATEGORIES.flatMap((c) => c.types);

const CATEGORY_BY_TYPE = new Map(MAP_CATEGORIES.flatMap((c) => c.types.map((t) => [t, c.id] as const)));

export const categoryOfType = (type: string): string | undefined => CATEGORY_BY_TYPE.get(type);

const STORAGE_KEY = "hyc-panel-mapa-wylaczone";

/** Zapamiętujemy typy WYŁĄCZONE: nowy typ w tabeli jest domyślnie włączony. */
export function loadSelectedTypes(): Set<string> {
  let off = MAP_DEFAULT_OFF;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) off = new Set(parsed.filter((t): t is string => typeof t === "string"));
    }
  } catch {
    // Zepsuty wpis w localStorage: wracamy do domyślnych.
  }
  return new Set(MAP_ALL_TYPES.filter((t) => !off.has(t)));
}

export function saveSelectedTypes(selected: Set<string>): void {
  try {
    const off = MAP_ALL_TYPES.filter((t) => !selected.has(t));
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(off));
  } catch {
    // Brak miejsca albo zablokowany localStorage: wybór działa do końca sesji.
  }
}
