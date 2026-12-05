// Etykiety PL — lustro lib/core/models/report.dart + point_doc.dart z apki.

// Opis wpisu dziennika moderacji. Wpisy filtra i decyzje o treści mają tylko stan.
export const LOG_TARGET_LABEL: Record<string, string> = {
  comment: "Komentarz",
  description: "Opis",
  "point-create": "Dodanie punktu",
  "point-edit": "Edycja punktu",
  "point-delete": "Usunięcie punktu",
  "point-suppress": "Usunięcie punktu",
  "point-restore": "Przywrócenie punktu",
  "user-block": "Blokada konta",
  "location-confirm-request": "Prośba o potwierdzenie punktu",
  "edit-confirm-request": "Prośba o potwierdzenie zmian",
  "community-edit": "Zmiany od użytkownika",
};

export const FIELD_LABEL: Record<string, string> = {
  name: "nazwa",
  description: "opis",
  type: "kategoria",
  phone: "telefon",
  lat: "pozycja",
  lon: "pozycja",
};

export const STATE_LABEL: Record<string, string> = {
  approved: "Zatwierdzony",
  rejected: "Odrzucony",
  needs_review: "Do sprawdzenia",
  pending: "Oczekuje",
  edited: "Edycja",
  reviewing: "W weryfikacji",
  suppressed: "Usunięty",
  removed: "Usunięty",
  restored: "Przywrócony",
  blocked: "Zablokowany",
  unblocked: "Odblokowany",
  requested: "Poproszono o potwierdzenie",
};

// Kolor semantyczny stanu: zielony=ok, amber=czeka, czerwony=źle.
export function stateTone(state?: string): "ok" | "warn" | "bad" | "muted" {
  switch (state) {
    case "approved":
      return "ok";
    case "rejected":
      return "bad";
    case "needs_review":
    case "pending":
    case "reviewing":
      return "warn";
    default:
      return "muted";
  }
}

export const STATUS_LABEL: Record<string, string> = {
  active: "Widoczny",
  hidden: "Ukryty",
  removed: "Usunięty",
};

export const TARGET_LABEL: Record<string, string> = {
  point: "Miejsce",
  description: "Opis",
  comment: "Komentarz",
};

export const FLAG_LABEL: Record<string, string> = {
  nie_istnieje: "Nie istnieje",
  duplikat: "Duplikat",
  zla_lokalizacja: "Zła lokalizacja / pinezka",
  czasowo_zamkniete: "Czasowo / sezonowo zamknięte",
  teren_prywatny: "Teren prywatny / zakaz wstępu",
  niedostepne: "Niedostępne",
  niebezpieczne: "Niebezpieczne / zagrożenie",
  zrujnowane: "Zrujnowane",
  nie_sluzy_schronienie: "Nie służy jako schronienie",
  zla_kategoria: "Zła kategoria / typ",
  zly_opis: "Niewłaściwy opis",
  bledne_dane: "Błędne dane",
  spam_falszywy: "Spam / fałszywy / reklama",
  kiepskie_zdjecia: "Nieodpowiednie zdjęcie",
  inne: "Inne",
};

export const CATEGORY_LABEL: Record<string, string> = {
  spam: "Spam / reklama",
  obelga: "Obelga / nękanie",
  nienawisc: "Mowa nienawiści",
  grozby: "Groźby / przemoc",
  seks: "Treści seksualne",
  niebezpieczne: "Niebezpieczna porada",
  dezinformacja: "Nieprawda o miejscu",
  dane_osobowe: "Dane osobowe",
  off_topic: "Nie na temat",
  inne: "Inne",
};

// Etykiety werdyktu filtra w wierszu kolejki (moderation.labels[]). Filtr regułowy
// `rules-v4` + kategorie zgłoszeń + techniczne `ai_error`. Nieznana etykieta →
// surowa wartość (nie gubimy sygnału).
const AI_LABEL_EXTRA: Record<string, string> = {
  ai_error: "Błąd filtra",
  hejt: "Hejt",
  wulgaryzm: "Wulgaryzm",
  grozba: "Groźba",
  telefon: "Numer telefonu",
  link_reklama: "Link lub reklama",
  gibberish: "Bełkot",
  jakosc: "Niska jakość",
  bez_opisu: "Bez opisu",
};
export function aiLabel(l: string): string {
  return AI_LABEL_EXTRA[l] ?? CATEGORY_LABEL[l] ?? FLAG_LABEL[l] ?? l;
}

/** Wiek zgłoszenia w kolejce: „3 dni", „5 godz.", „12 min". */
export function fmtAge(ms: number | null, now: number): string {
  if (!ms) return "—";
  const min = Math.max(0, Math.floor((now - ms) / 60000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} godz.`;
  const d = Math.floor(h / 24);
  return d === 1 ? "1 dzień" : `${d} dni`;
}

export function fmtDate(ms: number | null): string {
  if (!ms) return "—";
  return new Date(ms).toLocaleString("pl-PL", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
