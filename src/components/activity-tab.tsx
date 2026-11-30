"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Empty, FilterChips, QueueError, Section } from "@/components/common";
import { usePointCard } from "@/components/point-card-context";
import {
  fetchAllComments,
  fetchPointsByIds,
  fetchRecentPhotos,
  type CommentItem,
  type DescriptionItem,
  type PhotoItem,
} from "@/lib/moderation";
import { fetchDecidedEdits, type DecidedEditItem } from "@/lib/point-edits";
import { FIELD_LABEL, fmtDate } from "@/lib/labels";
import { SHELTER_TYPE_LABEL } from "@/lib/taxonomy";

// Ile najnowszych wpisów z każdego źródła; lista scala trzy źródła po dacie.
const TAKE = 100;

type Kind = "photo" | "comment" | "edit";
type Filter = "all" | Kind;

type Row = {
  key: string;
  kind: Kind;
  at: number | null;
  pointId: string;
  author: string;
  what: string;
  state: string;
};

const KIND_LABEL: Record<Kind, string> = { photo: "Zdjęcie", comment: "Komentarz", edit: "Edycja" };

const PHOTO_STATE: Record<string, string> = {
  visible: "widoczne",
  uploaded: "czeka na decyzję",
  pending: "przesyłane",
  removed: "usunięte",
};

const EDIT_STATE: Record<string, string> = { approved: "zatwierdzona", rejected: "odrzucona" };

function toRows(photos: PhotoItem[], comments: CommentItem[], edits: DecidedEditItem[]): Row[] {
  const rows: Row[] = [];
  for (const f of photos) {
    if (!f.pointId) continue;
    rows.push({
      key: `photo:${f.id}`,
      kind: "photo",
      at: f.createdAt,
      pointId: f.pointId,
      // Importowane: authorName to fotograf ze źródła, nie konto. Dodał zespół.
      author: f.source === "imported" ? "Zespół Hyc!" : f.authorName || "Użytkownik",
      what: "Nowe zdjęcie",
      state: PHOTO_STATE[f.status] ?? f.status,
    });
  }
  for (const c of comments) {
    rows.push({
      key: `comment:${c.pointId}:${c.commentId}`,
      kind: "comment",
      at: c.createdAt,
      pointId: c.pointId,
      author: c.authorName || "Użytkownik",
      what: c.text || "[brak treści]",
      state: c.status === "removed" ? "usunięty" : c.status === "hidden" ? "ukryty" : "widoczny",
    });
  }
  for (const e of edits) {
    const fields = [...new Set(e.fields.map((k) => FIELD_LABEL[k] ?? k))];
    if (e.removedPhotos) fields.push(`usunięte zdjęcia: ${e.removedPhotos}`);
    rows.push({
      key: `edit:${e.id}`,
      kind: "edit",
      at: e.decidedAt,
      pointId: e.pointId,
      author: e.authorName,
      what: fields.length ? `Zmiana: ${fields.join(", ")}` : "Zmiana punktu",
      state: EDIT_STATE[e.status] ?? e.status,
    });
  }
  rows.sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  return rows;
}

// Lustro apki (`name ?? type.labelPl`), jak w „Wszystkie treści".
function titleOf(pointId: string, points: Map<string, DescriptionItem>): string {
  const p = points.get(pointId);
  if (!p) return "Ładowanie…";
  return p.name || SHELTER_TYPE_LABEL[p.type] || "Punkt bez nazwy";
}

/** Chronologiczna lista wszystkich wkładów: zdjęcia, komentarze i rozpatrzone edycje. */
export function ActivityTab() {
  const { openCard } = usePointCard();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [points, setPoints] = useState<Map<string, DescriptionItem>>(new Map());
  const [filter, setFilter] = useState<Filter>("all");

  const load = useCallback(async () => {
    setError(null);
    try {
      // Źródło, które padło (np. brak indeksu), nie chowa pozostałych.
      const results = await Promise.allSettled([
        fetchRecentPhotos(TAKE),
        fetchAllComments(TAKE),
        fetchDecidedEdits(TAKE),
      ]);
      const [ph, co, ed] = results;
      if (results.every((r) => r.status === "rejected")) throw new Error("all failed");
      const failed = results.filter((r) => r.status === "rejected").length;
      if (failed) setError(`Nie wczytano ${failed} z 3 źródeł (indeks Firestore może być w budowie). Lista jest niepełna.`);
      const next = toRows(
        ph.status === "fulfilled" ? ph.value : [],
        co.status === "fulfilled" ? co.value : [],
        ed.status === "fulfilled" ? ed.value : [],
      ).slice(0, TAKE * 2);
      setRows(next);
      const ids = [...new Set(next.map((r) => r.pointId))];
      const found = await fetchPointsByIds(ids);
      setPoints(new Map(found.map((p) => [p.pointId, p])));
    } catch {
      setError("Błąd wczytywania aktywności.");
      setRows((r) => r ?? []);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- pierwsze wczytanie po wejściu na kartę
    void load();
  }, [load]);

  const shown = useMemo(
    () => (rows ?? []).filter((r) => filter === "all" || r.kind === filter),
    [rows, filter],
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <FilterChips
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: "Wszystko" },
            { value: "photo", label: "Zdjęcia" },
            { value: "comment", label: "Komentarze" },
            { value: "edit", label: "Edycje" },
          ]}
        />
        <Button variant="outline" size="sm" className="gap-1" onClick={() => void load()}>
          <RotateCw className="h-3.5 w-3.5" />
          Odśwież
        </Button>
      </div>
      <Section title="Aktywność" count={shown.length}>
        {error && <QueueError message={error} />}
        {rows === null ? (
          <Empty text="Ładowanie…" />
        ) : shown.length === 0 ? (
          <Empty text="Brak aktywności." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-40">Kiedy</TableHead>
                <TableHead className="w-28">Rodzaj</TableHead>
                <TableHead>Punkt</TableHead>
                <TableHead>Treść</TableHead>
                <TableHead className="w-40">Dodał</TableHead>
                <TableHead className="w-36">Stan</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((r) => (
                <TableRow key={r.key}>
                  <TableCell className="whitespace-nowrap text-xs">{fmtDate(r.at)}</TableCell>
                  <TableCell>{KIND_LABEL[r.kind]}</TableCell>
                  <TableCell>
                    <button
                      type="button"
                      className="text-left font-semibold underline-offset-2 hover:underline"
                      title={r.pointId}
                      onClick={() => openCard(r.pointId)}
                    >
                      {titleOf(r.pointId, points)}
                    </button>
                  </TableCell>
                  <TableCell>
                    <p className="line-clamp-2 whitespace-pre-wrap break-words">{r.what}</p>
                  </TableCell>
                  <TableCell className="break-words">{r.author}</TableCell>
                  <TableCell className="text-xs">{r.state}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>
    </div>
  );
}
