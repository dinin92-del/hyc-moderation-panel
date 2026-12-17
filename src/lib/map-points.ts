import { httpsCallable } from "firebase/functions";
import { functions } from "@/lib/firebase";

/**
 * `[id, lat, lon, type, name, state]`: tyle zwraca serwer, bez danych autora i telefonu.
 * `state` to stan moderacji punktu użytkownika (null dla punktów bazy).
 */
export type MapPointRow = [
  id: string, lat: number, lon: number, type: string, name: string, state: string | null,
];

export type MapPointsResult = {
  points: MapPointRow[];
  /** Liczba punktów KAŻDEGO typu w widoku, także niewybranego. */
  counts: Record<string, number>;
  total: number;
  /** Za dużo trafień w widoku: serwer nie zwraca wtedy punktów, trzeba przybliżyć. */
  truncated: boolean;
};

export type MapBbox = [west: number, south: number, east: number, north: number];

export async function fetchMapPoints(bbox: MapBbox, types: string[]): Promise<MapPointsResult> {
  const fn = httpsCallable<{ bbox: MapBbox; types: string[] }, MapPointsResult>(functions, "moderatorMapPoints");
  return (await fn({ bbox, types })).data;
}
