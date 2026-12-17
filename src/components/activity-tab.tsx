"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, RotateCw, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { StateBadge, StatusBadge } from "@/components/state-badge";
import { useBlocked } from "@/components/blocked-context";
import {
  AuthorCell,
  Empty,
  FilterChips,
  KebabMenu,
  PointProps,
  Section,
  TestBadge,
  blockActions,
  locationConfirmActions,
  type KebabAction,
} from "@/components/common";
import { EditDiff } from "@/components/edits-tab";
import { HistoryPanel } from "@/components/history-panel";
import { removePhoto } from "@/components/point-photos";
import { usePointCard } from "@/components/point-card-context";
import { ReportPreview } from "@/components/queue";
import {
  BROWSE_LIMIT,
  descriptionContributor,
  descriptionDate,
  fetchAllComments,
  fetchAllReports,
  fetchCommentById,
  fetchContentPoints,
  fetchDescriptionById,
  fetchRecentPhotos,
  fetchUserNames,
  type CommentItem,
  type DescriptionItem,
  type PhotoItem,
  type ReportItem,
} from "@/lib/moderation";
import { fetchRecentEdits, type RecentEditItem } from "@/lib/point-edits";
import { CATEGORY_LABEL, FIELD_LABEL, FLAG_LABEL, TARGET_LABEL, fmtDate } from "@/lib/labels";
import { mapLink } from "@/lib/coords";
import { SHELTER_TYPE_LABEL } from "@/lib/taxonomy";
import { useAssetRows } from "@/components/use-asset-rows";
import { act, actDeletePoint, actDismissReports, actHide, closeTargetReports } from "@/lib/actions";

// ── Aktywność: jeden strumień wszystkiego, co robią użytkownicy (projekt UX:
// docs/research/2026-12-17-panel-aktywnosc-ux.md w repo aplikacji). Jeden wiersz
// to jedna czynność: komentarz niesie swoje zdjęcia, zdjęcia jednej wizyty są
// jednym wierszem. Data to zawsze chwila, w której użytkownik to zrobił. ──

type ContentKind = "point" | "description" | "comment" | "photo" | "edit" | "report";
type ContentFilter = "all" | ContentKind;

const KIND_LABEL: Record<ContentKind, string> = {
  point: "Nowy punkt",
  description: "Opis",
  comment: "Komentarz",
  photo: "Zdjęcia",
  edit: "Edycja",
  report: "Zgłoszenie",
};

// Kolor typu — rozróżnienie kategorii ma być widoczne w mieszanej liście
// („Wszystko") bez czytania etykiety.
const KIND_TONE: Record<ContentKind, string> = {
  point: "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  description: "border-sky-300 bg-sky-50 text-sky-800 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-300",
  comment: "border-violet-300 bg-violet-50 text-violet-800 dark:border-violet-800 dark:bg-violet-950 dark:text-violet-300",
  photo: "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300",
  edit: "border-slate-300 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300",
  report: "border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300",
};

function KindBadge({ kind }: { kind: ContentKind }) {
  return (
    <span className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium ${KIND_TONE[kind]}`}>
      {KIND_LABEL[kind]}
    </span>
  );
}

function ReportStatusBadge({ r }: { r: ReportItem }) {
  if (r.status === "open") {
    return <Badge className="border-transparent bg-amber-100 font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-300">Otwarte</Badge>;
  }
  const label = r.resolution === "dismissed" ? "Odrzucone" : "Załatwione";
  return <Badge className="border-transparent bg-muted font-normal text-muted-foreground">{label}</Badge>;
}

// `actorUid` to osoba, która wykonała czynność (kolumna „Kto”), po niej działa filtr autora.
type ContentItem = { key: string; createdAt: number | null; isTest: boolean; actorUid: string } & (
  | { kind: "point" | "description"; p: DescriptionItem }
  | { kind: "comment"; c: CommentItem; photos: PhotoItem[] }
  | { kind: "photo"; pointId: string; photos: PhotoItem[] }
  | { kind: "edit"; e: RecentEditItem }
  | { kind: "report"; r: ReportItem }
);

const FILTER_ORDER: ContentFilter[] = ["all", "point", "description", "comment", "photo", "edit", "report"];
const FILTER_LABEL: Record<ContentFilter, string> = {
  all: "Wszystko",
  point: "Nowe punkty",
  description: "Opisy",
  comment: "Komentarze",
  photo: "Zdjęcia",
  edit: "Edycje",
  report: "Zgłoszenia",
};

const PHOTO_STATE: Record<string, string> = {
  visible: "widoczne",
  uploaded: "czeka na decyzję",
  pending: "przesyłane",
  removed: "usunięte",
};

const EDIT_STATE: Record<string, string> = {
  open: "czeka na decyzję (Edycje)",
  deciding: "w trakcie decyzji",
  approved: "zatwierdzona",
  rejected: "odrzucona",
  withdrawn: "wycofana przez autora",
};

const SOURCE_LABEL = {
  points: "punkty i opisy",
  comments: "komentarze",
  photos: "zdjęcia",
  edits: "edycje",
  reports: "zgłoszenia",
} as const;
type Source = keyof typeof SOURCE_LABEL;

/**
 * Zdjęcie z komentarza obecnego na liście idzie do jego wiersza. Reszta: jedna
 * partia (`batchId`) jednej osoby przy jednym punkcie to jeden wiersz. Zdjęcie bez
 * partii albo bez komentarza w pobranej porcji ma własny wiersz, żeby nie zginęło.
 */
function groupPhotos(photos: PhotoItem[], commentKeys: Set<string>) {
  const byComment = new Map<string, PhotoItem[]>();
  const groups = new Map<string, PhotoItem[]>();
  for (const f of photos) {
    if (!f.pointId) continue;
    const ck = f.commentId ? `${f.pointId}/${f.commentId}` : "";
    if (ck && commentKeys.has(ck)) {
      byComment.set(ck, [...(byComment.get(ck) ?? []), f]);
      continue;
    }
    // Import zespołu to setki zdjęć naraz: jeden wiersz na dzień importu, żeby nie zalał listy.
    const gk = f.source === "imported"
      ? `import/${f.createdAt ? new Date(f.createdAt).toDateString() : "?"}`
      : f.batchId ? `${f.pointId}/${f.authorUid}/${f.batchId}` : `photo/${f.id}`;
    groups.set(gk, [...(groups.get(gk) ?? []), f]);
  }
  return { byComment, groups };
}

function editFieldsLabel(e: RecentEditItem): string {
  const fields = [...new Set(Object.keys(e.proposed).map((k) => FIELD_LABEL[k] ?? k))];
  if (e.removePhotoIds.length) fields.push(`usunięte zdjęcia: ${e.removePhotoIds.length}`);
  return fields.length ? `Zmiana: ${fields.join(", ")}` : "Zmiana punktu";
}

/** Miniatury z usuwaniem pojedynczego zdjęcia. Usunięte bez obrazka: pliku już nie ma. */
function PhotoThumbs({ photos, reload, caption }: {
  photos: PhotoItem[];
  reload: () => void;
  /** Podpis zdjęcia, gdy wiersz obejmuje kilka punktów (import). */
  caption?: (f: PhotoItem) => string;
}) {
  return (
    <div className="mt-1 flex flex-wrap gap-2">
      {photos.map((f) => (
        <figure key={f.id} className="w-16">
          {f.status === "removed" || !f.thumbUrl ? (
            <div className="flex h-16 w-16 items-center justify-center rounded border bg-muted text-center text-[10px] text-muted-foreground">
              {f.status === "removed" ? "usunięte" : "brak podglądu"}
            </div>
          ) : (
            <a href={f.fullUrl || undefined} target="_blank" rel="noreferrer" title="Otwórz pełny rozmiar">
              {/* eslint-disable-next-line @next/next/no-img-element -- thumb z R2, bez optymalizatora Nexta */}
              <img src={f.thumbUrl} alt="Zdjęcie" className="h-16 w-16 rounded border object-cover" loading="lazy" />
            </a>
          )}
          {caption && <figcaption className="truncate text-[10px]" title={caption(f)}>{caption(f)}</figcaption>}
          {f.status !== "visible" && f.status !== "removed" && (
            <figcaption className="text-[10px] text-amber-700 dark:text-amber-400">{PHOTO_STATE[f.status]}</figcaption>
          )}
          {f.status !== "removed" && (
            <button
              type="button"
              className="text-[10px] text-destructive hover:underline"
              onClick={() => void removePhoto(f).then((ok) => ok && reload())}
            >
              Usuń
            </button>
          )}
        </figure>
      ))}
    </div>
  );
}

const PAGE_SIZE = 50;
const PARENTS_LIMIT = 600;
// Stała, żeby `useAssetRows` nie widział nowej tablicy przy każdym renderze przed załadowaniem.
const NO_ROWS: DescriptionItem[] = [];

export function ActivityTab() {
  const [content, setContent] = useState<{
    newPoints: DescriptionItem[];
    described: DescriptionItem[];
    truncated: boolean;
  } | null>(null);
  const [comments, setComments] = useState<CommentItem[] | null>(null);
  const [photos, setPhotos] = useState<PhotoItem[] | null>(null);
  const [edits, setEdits] = useState<RecentEditItem[] | null>(null);
  const [reports, setReports] = useState<ReportItem[] | null>(null);
  // Źródła, które padły (np. indeks w budowie): reszta listy dalej się pokazuje.
  const [failed, setFailed] = useState<Set<Source>>(new Set());
  // Rodzice wierszy spoza pobranej strony punktów — TYLKO do nazwy
  // w tytule wiersza, nigdy jako osobna pozycja listy.
  const [parents, setParents] = useState<DescriptionItem[]>([]);
  // uid → displayName; zgłoszenie niesie sam uid zgłaszającego, a komentarz,
  // opis, zdjęcie i edycja starego usera bywają bez zapisanej nazwy.
  const [userNames, setUserNames] = useState<Map<string, string>>(new Map());
  // Id, o które PYTALIŚMY przy dociągu rodziców. Brak w `parents` po odpytaniu
  // znaczy „punktu nie ma w bazie" (usunięty) — i tylko wtedy wolno tak napisać;
  // bez tego zbioru nie odróżnisz usuniętego od jeszcze-nie-pobranego.
  const [probedIds, setProbedIds] = useState<Set<string>>(new Set());
  // Id, których odczyt padł (np. App Check, sieć) albo nie zmieścił się w limicie.
  // To NIE jest „usunięty”: punkt może istnieć, tylko nazwy nie znamy.
  const [unreadIds, setUnreadIds] = useState<Set<string>>(new Set());
  const { uids: blocked } = useBlocked();
  const [filter, setFilter] = useState<ContentFilter>("all");
  const [search, setSearch] = useState("");
  const [hideTest, setHideTest] = useState(false);
  const [author, setAuthor] = useState<{ uid: string; name: string } | null>(null);
  // Ile pobrać PER ŹRÓDŁO z serwera (rośnie „Załaduj więcej z serwera") vs
  // która strona po 50 pokazujemy z tego, co już mamy w pamięci (Poprzednia/
  // Następna) — dwa OSOBNE wymiary paginacji, nie mylić.
  const [fetchTake, setFetchTake] = useState(BROWSE_LIMIT);
  const [page, setPage] = useState(0);

  // Numer wczytania: odpowiedź starszego „Odśwież” albo mniejszego `take` nie nadpisze nowszej.
  const generation = useRef(0);
  const load = useCallback((take: number) => {
    const gen = ++generation.current;
    // Stan ustawiany tylko w callbackach (react-hooks/set-state-in-effect):
    // udane źródło zdejmuje się z listy błędów, nieudane daje pustą listę i wpis.
    const mark = (s: Source, bad: boolean) => setFailed((f) => {
      if (f.has(s) === bad) return f;
      const n = new Set(f);
      if (bad) n.add(s); else n.delete(s);
      return n;
    });
    const settle = <T,>(s: Source, p: Promise<T>, set: (v: T) => void, empty: T) =>
      p.then((v) => {
        if (gen !== generation.current) return;
        set(v);
        mark(s, false);
      }).catch(() => {
        if (gen !== generation.current) return;
        set(empty);
        mark(s, true);
      });
    void settle("points", fetchContentPoints(take), setContent, { newPoints: [], described: [], truncated: false });
    void settle("comments", fetchAllComments(take), setComments, []);
    void settle("photos", fetchRecentPhotos(take), setPhotos, []);
    void settle("edits", fetchRecentEdits(take), setEdits, []);
    void settle("reports", fetchAllReports(take), setReports, []);
  }, []);
  useEffect(() => { load(fetchTake); }, [load, fetchTake]);
  const ready = !!content && !!comments && !!photos && !!edits && !!reports;
  // Dociąg rodziców, których nie ma w pobranej stronie punktów — inaczej wiersz
  // pokazuje gołe id zamiast nazwy widocznej w aplikacji.
  useEffect(() => {
    if (!content || !comments || !photos || !edits || !reports) return;
    const have = new Set([...content.newPoints, ...content.described].map((p) => p.pointId));
    const missing = [...new Set([
      ...comments.map((c) => c.pointId),
      ...photos.map((f) => f.pointId ?? ""),
      ...edits.map((e) => e.pointId),
      ...reports.map((r) => r.pointId),
    ])].filter((id) => id && !have.has(id));
    if (missing.length === 0) return;
    let alive = true;
    // Limit strażniczy: odczyt bazy i tak idzie paczkami po 200 (fetchPointBase).
    const asked = missing.slice(0, PARENTS_LIMIT);
    void Promise.allSettled(asked.map((id) => fetchDescriptionById(id))).then((res) => {
      if (!alive) return;
      const found: DescriptionItem[] = [];
      const absent = new Set<string>();
      const unread = new Set(missing.slice(PARENTS_LIMIT));
      res.forEach((r, i) => {
        if (r.status === "rejected") unread.add(asked[i]);
        else if (r.value) found.push(r.value);
        else absent.add(asked[i]);
      });
      setParents(found);
      setProbedIds(absent);
      setUnreadIds(unread);
    });
    return () => { alive = false; };
  }, [content, comments, photos, edits, reports]);

  // Nazwy kont — dla zgłaszających (zgłoszenie ma sam uid) i dla treści bez
  // zapisanej nazwy. Osobny efekt, bo lista uid zmienia się inaczej
  // niż lista punktów-rodziców.
  useEffect(() => {
    if (!content || !comments || !photos || !edits || !reports) return;
    const uids = new Set<string>();
    for (const r of reports) if (r.reporterUid) uids.add(r.reporterUid);
    for (const c of comments) if (c.authorUid && !c.authorName) uids.add(c.authorUid);
    for (const f of photos) if (f.authorUid && !f.authorName && f.source !== "imported") uids.add(f.authorUid);
    for (const e of edits) if (e.uid && !e.authorName) uids.add(e.uid);
    for (const p of [...content.newPoints, ...content.described]) {
      if (p.authorUid && !p.authorName) uids.add(p.authorUid);
    }
    if (uids.size === 0) return;
    let alive = true;
    fetchUserNames([...uids].slice(0, 200))
      .then((m) => alive && setUserNames(m))
      .catch(() => {/* zostaje „Użytkownik” — nie warto krzyczeć */});
    return () => { alive = false; };
  }, [content, comments, photos, edits, reports]);

  const newPoints = useAssetRows(content?.newPoints ?? NO_ROWS);
  const described = useAssetRows(content?.described ?? NO_ROWS);

  if (!ready) return <Empty text="Ładowanie…" />;

  // Rodzic dociągnięty wcześniej może w międzyczasie wejść do listy (np. po
  // „Załaduj więcej") — wtedy odpada, bo rekord z listy jest świeższy. Odsiew
  // przy budowie mapy, nie czyszczeniem stanu: `setState` w efekcie kaskaduje
  // render (react-hooks/set-state-in-effect), a tu wystarczy czysty filtr.
  const contentIds = new Set(
    [...newPoints, ...described].map((p) => p.pointId),
  );
  const pointById = new Map(
    [
      ...parents.filter((p) => !contentIds.has(p.pointId)),
      ...described,
      ...newPoints,
    ].map((p) => [p.pointId, p]),
  );

  const { byComment, groups } = groupPhotos(
    photos,
    new Set(comments.map((c) => `${c.pointId}/${c.commentId}`)),
  );
  const newest = (fs: PhotoItem[]) => {
    const t = Math.max(...fs.map((f) => f.createdAt ?? -Infinity));
    return Number.isFinite(t) ? t : null;
  };
  const items: ContentItem[] = [
    ...newPoints.map((p): ContentItem => (
      { kind: "point", key: `point/${p.pointId}`, createdAt: p.createdAt, isTest: p.isTest, actorUid: p.authorUid, p })),
    // Wiersz opisu niesie datę OPISU — i jako wyświetlaną, i jako klucz sortu
    // niżej. `p.createdAt` (data punktu) kłamał w obu rolach — patrz
    // [descriptionDate]. Kto: autor opisu, nie twórca punktu.
    ...described.map((p): ContentItem => (
      {
        kind: "description", key: `desc/${p.pointId}`, createdAt: descriptionDate(p), isTest: p.isTest,
        // Bez atrybucji opisu (legacy) nie podstawiamy twórcy punktu: filtr autora nie może przypisać mu cudzego opisu.
        actorUid: (p.description && descriptionContributor(p)?.uid) || "", p,
      })),
    ...comments.map((c): ContentItem => (
      {
        kind: "comment", key: `comment/${c.pointId}/${c.commentId}`, createdAt: c.createdAt, isTest: c.isTest,
        actorUid: c.authorUid, c, photos: byComment.get(`${c.pointId}/${c.commentId}`) ?? [],
      })),
    ...[...groups.entries()].map(([k, fs]): ContentItem => (
      {
        kind: "photo", key: `photo/${k}`, createdAt: newest(fs), isTest: fs.some((f) => f.isTest),
        actorUid: fs[0].source === "imported" ? "" : fs[0].authorUid,
        pointId: new Set(fs.map((f) => f.pointId)).size === 1 ? fs[0].pointId ?? "" : "", photos: fs,
      })),
    ...edits.map((e): ContentItem => (
      { kind: "edit", key: `edit/${e.id}`, createdAt: e.at, isTest: e.isTest, actorUid: e.uid, e })),
    ...reports.map((r): ContentItem => (
      { kind: "report", key: `report/${r.id}`, createdAt: r.createdAt, isTest: r.isTest, actorUid: r.reporterUid ?? "", r })),
  ].sort((a, b) => (b.createdAt ?? -Infinity) - (a.createdAt ?? -Infinity));

  const needle = search.trim().toLowerCase();
  // Nazwa bieżąca i nazwa z bazy: punkt przemianowany przez użytkownika ma znajdować się
  // także po starej nazwie, jak w wyszukiwarce punktów.
  const pointNames = (id: string) => {
    const p = pointById.get(id);
    return `${p?.name ?? ""} ${p?.base?.name ?? ""}`;
  };
  const haystack = (it: ContentItem): string => {
    switch (it.kind) {
      case "point":
      case "description":
        return `${it.p.name} ${it.p.base?.name ?? ""} ${it.p.pointId} ${it.p.authorName} ${it.p.description}`;
      case "comment":
        return `${pointNames(it.c.pointId)} ${it.c.pointId} ${it.c.authorName} ${it.c.text}`;
      case "photo":
        return it.photos.map((f) => `${pointNames(f.pointId ?? "")} ${f.pointId ?? ""} ${f.authorName}`).join(" ");
      case "edit":
        return `${pointNames(it.e.pointId)} ${it.e.base.name ?? ""} ${it.e.pointId} ${it.e.authorName} ${it.e.proposed.name ?? ""} ${it.e.proposed.description ?? ""}`;
      case "report":
        return `${pointNames(it.r.pointId)} ${it.r.pointId} ${it.r.reason ?? ""}`;
    }
  };
  // Liczby przy filtrach typu liczą po zawężeniu autora, testów i szukajki,
  // żeby chip nie obiecywał wierszy, których po kliknięciu nie będzie.
  const narrowed = items
    .filter((it) => !author || it.actorUid === author.uid)
    .filter((it) => !hideTest || !it.isTest)
    .filter((it) => needle === "" || haystack(it).toLowerCase().includes(needle));
  const visible = narrowed.filter((it) => filter === "all" || it.kind === filter);

  const counts = Object.fromEntries(FILTER_ORDER.map((f) => [
    f, f === "all" ? narrowed.length : narrowed.filter((i) => i.kind === f).length,
  ])) as Record<ContentFilter, number>;
  const truncated = content.truncated ||
    [comments, photos, edits, reports].some((l) => l.length >= fetchTake);
  const reload = () => load(fetchTake);
  const pickAuthor = (uid: string, name: string) => { setAuthor({ uid, name }); setPage(0); };

  const totalPages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const clampedPage = Math.min(page, totalPages - 1);
  const pageItems = visible.slice(clampedPage * PAGE_SIZE, clampedPage * PAGE_SIZE + PAGE_SIZE);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Każda zmiana zawężenia wraca na 1. stronę — inaczej można wylądować
            na stronie, której po filtrze już nie ma. */}
        <FilterChips<ContentFilter>
          value={filter}
          onChange={(v) => { setFilter(v); setPage(0); }}
          options={FILTER_ORDER.map((v) => ({
            value: v,
            label: `${FILTER_LABEL[v]} (${counts[v]})`,
          }))}
        />
        <div className="flex items-center gap-3">
          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
            <input
              type="checkbox"
              className="h-3.5 w-3.5 accent-foreground"
              checked={hideTest}
              onChange={(e) => { setHideTest(e.target.checked); setPage(0); }}
            />
            Ukryj testowe
          </label>
          <Input
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(0); }}
            placeholder="Szukaj: punkt, autor, treść…"
            className="h-8 w-64"
          />
          <Button variant="outline" size="sm" className="h-8 gap-1 px-2" onClick={reload} title="Odśwież listę">
            <RotateCw className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {author && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1 rounded-full border bg-foreground px-2.5 py-1 font-medium text-background">
            Autor: {author.name}
            <button type="button" title="Pokaż wszystkich" onClick={() => { setAuthor(null); setPage(0); }}>
              <X className="h-3.5 w-3.5" />
            </button>
          </span>
          {/* Filtr działa na tym, co już pobrane. Bez tej uwagi lista wygląda
              jak „wszystko od tej osoby”, a to podstawa decyzji o blokadzie. */}
          <span className="text-muted-foreground">
            {truncated ? "Tylko wczytane wpisy. Niżej „Załaduj więcej z serwera”, żeby zobaczyć starsze." : "Wszystkie wczytane wpisy tej osoby."}
          </span>
        </div>
      )}

      <Section title="Aktywność" count={visible.length}>
        {failed.size > 0 && (
          <div className="border-b bg-amber-50 px-4 py-2 text-xs text-amber-700">
            ⚠ Nie wczytano: {[...failed].map((f) => SOURCE_LABEL[f]).join(", ")} (indeks Firestore może być w budowie). Lista jest niepełna.
          </div>
        )}
        {visible.length === 0 ? (
          <Empty text="Nic tu nie ma. Zmień filtr albo wyszukiwanie." />
        ) : (
          <Table className="table-fixed">
            <TableHeader>
              <TableRow>
                <TableHead className="w-8" />
                <TableHead className="w-28">Typ</TableHead>
                <TableHead className="w-36">Kto</TableHead>
                <TableHead>Treść</TableHead>
                <TableHead className="w-32">Stan</TableHead>
                <TableHead className="w-32">Data</TableHead>
                <TableHead className="w-12 text-right">Akcje</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pageItems.map((it) => (
                <ContentRow
                  key={it.key}
                  item={it}
                  pointById={pointById}
                  probedIds={probedIds}
                  unreadIds={unreadIds}
                  userNames={userNames}
                  blocked={blocked}
                  reload={reload}
                  pickAuthor={pickAuthor}
                />
              ))}
            </TableBody>
          </Table>
        )}
        {visible.length > 0 && (
          <div className="flex items-center justify-between border-t px-4 py-2 text-xs text-muted-foreground">
            <span>
              {clampedPage * PAGE_SIZE + 1}–{Math.min(visible.length, clampedPage * PAGE_SIZE + PAGE_SIZE)} z {visible.length}
            </span>
            <div className="flex items-center gap-2">
              {/* Kroki liczone od clampedPage, NIE od surowego `page` — po
                  skasowaniu treści lista się kurczy i `page` zostaje poza
                  zakresem; krok od `page` wyglądałby wtedy jak zacięty przycisk. */}
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2"
                disabled={clampedPage === 0}
                onClick={() => setPage(Math.max(0, clampedPage - 1))}
              >
                Poprzednia
              </Button>
              <span>{clampedPage + 1} / {totalPages}</span>
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2"
                disabled={clampedPage >= totalPages - 1}
                onClick={() => setPage(Math.min(totalPages - 1, clampedPage + 1))}
              >
                Następna
              </Button>
            </div>
          </div>
        )}
        {truncated && (
          <div className="flex items-center justify-between gap-3 border-t bg-amber-50 px-4 py-2 text-xs text-amber-700">
            <span>⚠ Pobrano pierwsze {fetchTake} z każdego źródła (punkty i opisy, komentarze, zdjęcia, edycje, zgłoszenia), więc może być więcej na serwerze.</span>
            <Button
              variant="outline"
              size="sm"
              className="h-7 shrink-0 border-amber-400 bg-transparent px-2 text-amber-800 hover:bg-amber-100"
              onClick={() => setFetchTake((t) => t + BROWSE_LIMIT)}
            >
              Załaduj więcej z serwera
            </Button>
          </div>
        )}
      </Section>
    </div>
  );
}

function ContentRow({
  item,
  pointById,
  probedIds,
  unreadIds,
  userNames,
  blocked,
  reload,
  pickAuthor,
}: {
  item: ContentItem;
  pointById: Map<string, DescriptionItem>;
  probedIds: Set<string>;
  unreadIds: Set<string>;
  userNames: Map<string, string>;
  blocked: Set<string>;
  reload: () => void;
  pickAuthor: (uid: string, name: string) => void;
}) {
  const { openCard, openEdit } = usePointCard();
  const [open, setOpen] = useState(false);
  // Cel zgłoszenia — doładowywany w TLE tylko dla OTWARTYCH zgłoszeń (akcje na
  // celu). Zamknięte zgłoszenie jest zapisem historycznym, bez akcji.
  const isOpenReport = item.kind === "report" && item.r.status === "open";
  const [target, setTarget] = useState<CommentItem | DescriptionItem | null | undefined>(undefined);
  const reportPointId = item.kind === "report" ? item.r.pointId : "";
  const reportCommentId = item.kind === "report" ? item.r.commentId : null;
  useEffect(() => {
    if (!isOpenReport) return;
    let alive = true;
    const p = reportCommentId
      ? fetchCommentById(reportPointId, reportCommentId)
      : fetchDescriptionById(reportPointId);
    p.then((t) => alive && setTarget(t)).catch(() => alive && setTarget(null));
    return () => { alive = false; };
  }, [isOpenReport, reportPointId, reportCommentId]);

  let author: React.ReactNode;
  let content: React.ReactNode;
  let state: React.ReactNode;
  let kebab: KebabAction[] = [];
  let historyPointId = "";
  let historyCommentId: string | null = null;

  // Lustro apki (`shelter.dart`: `name ?? type.labelPl`) — brak nazwy pokazuje
  // etykietę TYPU, nie gołe id. Surowe id zostaje jako OSTATECZNY fallback,
  // gdy nawet typu nie znamy (np. cel usunięty).
  // Nazwa punktu → etykieta TYPU, gdy nazwy brak (lustro apki: shelter.dart
  // `name ?? type.labelPl`) → „Punkt usunięty", gdy odpytaliśmy bazę i punktu
  // nie ma. Gołe id nie trafia do kolumny — dla człowieka nic nie znaczy;
  // zostaje w tooltipie [PointTitle].
  // `known`: nazwa znana z samego wiersza (edycja niesie `base`), gdy dokumentu nie ma.
  const titleOf = (pointId: string, known?: string | null): string => {
    const pd = pointById.get(pointId);
    if (pd) return pd.name || SHELTER_TYPE_LABEL[pd.type] || "Punkt bez nazwy";
    if (known) return known;
    if (probedIds.has(pointId)) return "Punkt usunięty";
    return unreadIds.has(pointId) ? "Nazwa niedostępna" : "Ładowanie…";
  };
  // Nazwa konta: zapisana przy treści → dociągnięta z `users` → jak w apce.
  const nameOf = (authorName: string, uid: string) =>
    authorName || userNames.get(uid) || "Użytkownik";
  // Komórka „Kto” z klikiem zawężającym listę do tej osoby.
  const who = (name: string, uid: string) => (
    <AuthorCell name={name} uid={uid} blocked={!!uid && blocked.has(uid)} onPick={() => pickAuthor(uid, name)} />
  );
  // Nazwa punktu otwiera jego kartę w każdym wierszu; id zostaje w tooltipie.
  const pointTitle = (pointId: string, extra?: React.ReactNode, known?: string | null) => (
    <span className="font-semibold break-words">
      <button
        type="button"
        className="text-left underline-offset-2 hover:underline"
        title={pointId}
        onClick={() => openCard(pointId)}
      >
        {titleOf(pointId, known)}
      </button>
      {extra}
    </span>
  );

  switch (item.kind) {
    case "point":
    case "description": {
      const p = item.p;
      const isPanelPoint = p.createdVia === "moderation-panel";
      // Autor DOKUMENTU (twórca punktu) i autor OPISU to dwie różne osoby, gdy
      // opis dopisano do cudzego punktu — #615 rozdzielił je w apce, panel musi
      // to lustrzyć. Pokazujemy oba tylko wtedy, gdy się różnią.
      const opisAutor = p.description ? descriptionContributor(p) : null;
      const opisInny = !!opisAutor && opisAutor.uid !== p.authorUid;
      // ⛔ W wierszu `description` pierwszoplanowy jest autor OPISU, bo to jego
      // treść moderujemy. Odwrotna kolejność podpisywała cudzy opis twórcą
      // punktu — przy punktach z panelu wychodziło „Zespół Hyc!" pogrubione nad
      // opisem, którego zespół nie napisał (zgłoszenie usera 0818). Wiersz
      // `point` zostaje bez zmian: tam bohaterem jest właśnie twórca punktu.
      const opisNaCzele = item.kind === "description" && opisInny;
      author = (
        <div className="flex flex-col gap-1">
          {opisNaCzele ? (
            <>
              {who(opisAutor.name, opisAutor.uid ?? "")}
              <span className="text-xs text-muted-foreground" title={p.authorUid || undefined}>
                punkt: {nameOf(p.authorName, p.authorUid)}
              </span>
            </>
          ) : (
            who(nameOf(p.authorName, p.authorUid), p.authorUid)
          )}
          {opisInny && !opisNaCzele && (
            <span className="text-xs text-muted-foreground" title={opisAutor.uid ?? undefined}>
              opis: {opisAutor.name}
            </span>
          )}
          {/* Opis bez atrybucji: dokument legacy, w którym opis dopisano
              PÓŹNIEJ niż powstał punkt — tożsamości autora nie da się już
              odzyskać. Milczymy zamiast przypisać go twórcy punktu. */}
          {p.description && !opisAutor && (
            <span className="text-xs italic text-muted-foreground">opis: autor nieznany</span>
          )}
        </div>
      );
      content = (
        <div className="flex flex-col gap-0.5">
          {pointTitle(p.pointId)}
          <PointProps p={p} />
          {p.description ? (
            <p className="line-clamp-3 whitespace-pre-wrap break-words">{p.description}</p>
          ) : (
            <span className="text-xs italic text-muted-foreground">bez opisu</span>
          )}
        </div>
      );
      state = <StateBadge state={p.state} />;
      // Publikuj/Ukryj opis USUNIĘTE z tego widoku (decyzja usera 0812) —
      // korekta treści idzie przez „Edytuj punkt" zamiast osobnego stanu
      // widoczności. Kolejka (needs_review) zostaje z własnym Publikuj/Ukryj —
      // to inny przepływ (moderacja pre-publikacji), nietknięty.
      kebab = [
        { label: "Karta punktu", onClick: () => openCard(p.pointId) },
        { label: "Edytuj punkt", onClick: () => openEdit(p.pointId, reload) },
        ...locationConfirmActions(p, reload),
        ...(mapLink(p.lat, p.lon) ? [{ label: "Pokaż na mapie", href: mapLink(p.lat, p.lon)! }] : []),
        ...(isPanelPoint ? [] : blockActions(p.authorUid, p.authorName, blocked, undefined,
          opisInny ? "Zablokuj autora punktu" : undefined)),
        // ⛔ Osobna pozycja, gdy opis jest CUDZY: bez niej „Zablokuj autora"
        // przy wierszu z obraźliwym opisem trafiałoby w twórcę punktu, czyli
        // w niewinną osobę. Blokujemy tego, kto napisał treść.
        ...(opisInny && opisAutor.uid
          ? blockActions(opisAutor.uid, opisAutor.name, blocked, undefined, "Zablokuj autora opisu")
          : []),
        { label: "Usuń punkt", variant: "destructive", onClick: () => actDeletePoint(p.pointId, p.name, reload) },
      ];
      historyPointId = p.pointId;
      break;
    }
    case "comment": {
      const c = item.c;
      const parent = pointById.get(c.pointId);
      author = who(nameOf(c.authorName, c.authorUid), c.authorUid);
      content = (
        <div className="flex flex-col gap-0.5">
          {pointTitle(c.pointId)}
          {c.text
            ? <p className="line-clamp-3 whitespace-pre-wrap break-words">{c.text}</p>
            : <span className="text-xs italic text-muted-foreground">[brak treści]</span>}
          {item.photos.length > 0 && <PhotoThumbs photos={item.photos} reload={reload} />}
        </div>
      );
      state = (
        <div className="flex flex-col items-start gap-1">
          <StateBadge state={c.state} />
          {c.status !== "active" && <StatusBadge status={c.status} />}
        </div>
      );
      kebab = [
        { label: "Karta punktu", onClick: () => openCard(c.pointId) },
        ...(c.state !== "approved"
          ? [{ label: "Opublikuj komentarz", onClick: () => act({ action: "approveComment", pointId: c.pointId, commentId: c.commentId }, "Opublikowano", reload) }]
          : []),
        ...(c.status !== "removed"
          ? [{
              label: "Ukryj komentarz",
              onClick: () => actHide({ action: "rejectComment", pointId: c.pointId, commentId: c.commentId }, "komentarz", "Ukryto", reload),
            }]
          : []),
        ...(parent && mapLink(parent.lat, parent.lon) ? [{ label: "Pokaż na mapie", href: mapLink(parent.lat, parent.lon)! }] : []),
        ...blockActions(c.authorUid, c.authorName, blocked),
      ];
      historyPointId = c.pointId;
      historyCommentId = c.commentId;
      break;
    }
    case "photo": {
      const fs = item.photos;
      const f = fs[0];
      const imported = f.source === "imported";
      // Importowane: authorName to fotograf ze źródła, nie konto. Dodał zespół.
      const name = imported ? "Zespół Hyc!" : nameOf(f.authorName, f.authorUid);
      const parent = pointById.get(item.pointId);
      author = imported ? <span>{name}</span> : who(name, f.authorUid);
      content = item.pointId ? (
        <div className="flex flex-col gap-0.5">
          {pointTitle(item.pointId)}
          <PhotoThumbs photos={fs} reload={reload} />
        </div>
      ) : (
        <div className="flex flex-col gap-0.5">
          <span className="font-semibold">Import zdjęć</span>
          <span className="text-xs text-muted-foreground">
            {fs.length} zdjęć przy {new Set(fs.map((x) => x.pointId)).size} punktach. Rozwiń, żeby zobaczyć.
          </span>
        </div>
      );
      const states = [...new Set(fs.map((x) => PHOTO_STATE[x.status] ?? x.status))];
      state = <span className="text-xs">{states.join(", ")}</span>;
      kebab = [
        ...(item.pointId ? [{ label: "Karta punktu", onClick: () => openCard(item.pointId) }] : []),
        ...(parent && mapLink(parent.lat, parent.lon) ? [{ label: "Pokaż na mapie", href: mapLink(parent.lat, parent.lon)! }] : []),
        ...(imported ? [] : blockActions(f.authorUid, name, blocked)),
      ];
      historyPointId = item.pointId;
      break;
    }
    case "edit": {
      const e = item.e;
      const name = nameOf(e.authorName, e.uid);
      const parent = pointById.get(e.pointId);
      author = who(name, e.uid);
      content = (
        <div className="flex flex-col gap-0.5">
          {pointTitle(e.pointId, undefined, e.base.name || (e.base.type ? SHELTER_TYPE_LABEL[e.base.type] : null))}
          <p className="line-clamp-2 break-words">{editFieldsLabel(e)}</p>
        </div>
      );
      // Decyzja zapada tylko w zakładce Edycje: tu sam podgląd, bez drugiego miejsca na tę samą decyzję.
      state = <span className="text-xs">{EDIT_STATE[e.status] ?? e.status}</span>;
      kebab = [
        { label: "Karta punktu", onClick: () => openCard(e.pointId) },
        ...(parent && mapLink(parent.lat, parent.lon) ? [{ label: "Pokaż na mapie", href: mapLink(parent.lat, parent.lon)! }] : []),
        ...blockActions(e.uid, name, blocked),
      ];
      historyPointId = e.pointId;
      break;
    }
    case "report": {
      const r = item.r;
      const reason = r.flag ? FLAG_LABEL[r.flag] ?? r.flag : r.category ? CATEGORY_LABEL[r.category] ?? r.category : "—";
      // ⛔ W wierszu zgłoszenia kolumna „Autor" pokazuje ZGŁASZAJĄCEGO, a akcje
      // w kebabie działają na autorze ZGŁOSZONEJ TREŚCI — to dwie różne osoby.
      // Bez tego podpisu moderator czyta nazwisko z kolumny i klika „Zablokuj
      // autora" przekonany, że blokuje właśnie ją.
      // Blokada zgłaszającego świadomie NIEDOSTĘPNA (zgłaszanie to nie treść).
      author = r.reporterUid
        ? <div className="flex flex-col gap-0.5">
            <span className="text-[10px] uppercase tracking-wide text-muted-foreground">zgłosił</span>
            {who(nameOf("", r.reporterUid), r.reporterUid)}
          </div>
        : <span className="text-muted-foreground">—</span>;
      content = (
        <div className="flex flex-col gap-0.5">
          {pointTitle(r.pointId, (
            <span className="ml-2 font-normal text-xs text-muted-foreground">
              {TARGET_LABEL[r.target] ?? r.target} · {reason}
            </span>
          ))}
          {r.reason
            ? <p className="line-clamp-3 whitespace-pre-wrap break-words">{r.reason}</p>
            : <span className="text-xs italic text-muted-foreground">bez uzasadnienia</span>}
        </div>
      );
      state = <ReportStatusBadge r={r} />;
      if (isOpenReport) {
        const reportTarget = { pointId: r.pointId, commentId: r.commentId, target: r.target };
        const closeActioned = () => closeTargetReports(reportTarget, "actioned", {}, reload);
        const c = target && r.target === "comment" ? (target as CommentItem) : null;
        const p = target && r.target !== "comment" ? (target as DescriptionItem) : null;
        const hidden = target?.state === "rejected";
        kebab = [
          { label: "Karta punktu", onClick: () => openCard(r.pointId) },
          ...(c
            ? [
                hidden
                  ? { label: "Opublikuj komentarz", onClick: () => act({ action: "approveComment", pointId: r.pointId, commentId: r.commentId! }, "Komentarz opublikowany", closeActioned) }
                  : {
                      label: "Ukryj komentarz",
                      onClick: () => actHide({ action: "rejectComment", pointId: r.pointId, commentId: r.commentId! }, "komentarz", "Komentarz ukryty", closeActioned),
                    },
                // Etykieta mówi KOGO, bo kolumna „Autor" pokazuje tu zgłaszającego.
                ...blockActions(c.authorUid, c.authorName, blocked, undefined, "Zablokuj autora komentarza"),
              ]
            : []),
          ...(p
            ? [
                // Opublikuj/Ukryj opis usunięte tu też — edycja punktu zamyka
                // zgłoszenie przez onSaved, więc alternatywna droga zostaje.
                { label: "Edytuj punkt", onClick: () => openEdit(r.pointId, closeActioned) },
                ...(mapLink(p.lat, p.lon) ? [{ label: "Pokaż na mapie", href: mapLink(p.lat, p.lon)! }] : []),
                // Parytet z wierszem opisu: autora da się zablokować także z
                // poziomu zgłoszenia (chyba że to wpis panelu). ⛔ Zgłoszenie
                // o celu `description` dotyczy OPISU, więc blokada musi trafić
                // w jego autora — przy cudzym opisie twórca punktu jest tu
                // osobą postronną.
                ...(p.createdVia === "moderation-panel"
                  ? []
                  : (() => {
                      const a = r.target === "description" && p.description
                        ? descriptionContributor(p)
                        : null;
                      const inny = !!a && a.uid !== p.authorUid;
                      return inny && a.uid
                        ? blockActions(a.uid, a.name, blocked, undefined, "Zablokuj autora opisu")
                        : blockActions(p.authorUid, p.authorName, blocked, undefined, "Zablokuj autora punktu");
                    })()),
                { label: "Usuń punkt", variant: "destructive" as const, onClick: () => actDeletePoint(r.pointId, p.name ?? "", () => closeTargetReports({ pointId: r.pointId }, "actioned", { includeComments: true }, reload)) },
              ]
            : []),
          { label: "Odrzuć zgłoszenie", onClick: () => actDismissReports(reportTarget, reload) },
        ];
      } else {
        const parent = pointById.get(r.pointId);
        kebab = [
          { label: "Karta punktu", onClick: () => openCard(r.pointId) },
          ...(parent && mapLink(parent.lat, parent.lon) ? [{ label: "Pokaż na mapie", href: mapLink(parent.lat, parent.lon)! }] : []),
        ];
      }
      historyPointId = r.pointId;
      historyCommentId = r.commentId;
      break;
    }
  }

  return (
    <>
      <TableRow>
        <TableCell className="align-top">
          {/* Wiersz zdjęć nie ma czego rozwijać: miniatury widać od razu. */}
          {(item.kind !== "photo" || !item.pointId) && (
            <button
              type="button"
              onClick={() => setOpen((o) => !o)}
              className="inline-flex h-6 w-6 items-center justify-center rounded hover:bg-accent"
              title={item.kind === "report"
                ? "Zgłoszona treść i historia decyzji"
                : item.kind === "edit" ? "Było, będzie i historia decyzji" : "Historia decyzji"}
            >
              {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            </button>
          )}
        </TableCell>
        <TableCell className="align-top">
          <div className="flex flex-col items-start gap-1">
            <KindBadge kind={item.kind} />
            {item.isTest && <TestBadge />}
          </div>
        </TableCell>
        <TableCell className="align-top text-sm">{author}</TableCell>
        <TableCell className="align-top text-sm">{content}</TableCell>
        <TableCell className="align-top">{state}</TableCell>
        <TableCell className="align-top font-mono text-xs text-muted-foreground">{fmtDate(item.createdAt)}</TableCell>
        <TableCell className="align-top text-right">
          <KebabMenu actions={kebab} />
        </TableCell>
      </TableRow>
      {open && (
        <TableRow>
          <TableCell colSpan={7} className="bg-muted/30">
            <div className="space-y-3 py-1">
              {item.kind === "report" && (
                target === undefined && isOpenReport ? (
                  <span className="text-xs text-muted-foreground">Ładowanie zgłoszonej treści…</span>
                ) : target ? (
                  <ReportPreview target={target} isComment={item.r.target === "comment"} />
                ) : (
                  <span className="text-xs text-muted-foreground">Zgłoszona treść niedostępna (usunięta albo zgłoszenie zamknięte).</span>
                )
              )}
              {item.kind === "edit" && <EditDiff e={item.e} />}
              {item.kind === "photo" ? (
                <PhotoThumbs photos={item.photos} reload={reload} caption={(f) => titleOf(f.pointId ?? "")} />
              ) : (
                <HistoryPanel pointId={historyPointId} commentId={historyCommentId} />
              )}
            </div>
          </TableCell>
        </TableRow>
      )}
    </>
  );
}
