"use client";

import { useEffect, useState } from "react";
import { ExternalLink, Plus } from "lucide-react";
import { ActivityTab } from "@/components/activity-tab";
import { AuthGate } from "@/components/auth-gate";
import { BlockedProvider } from "@/components/blocked-context";
import { BlockedTab } from "@/components/blocked-tab";
import { ConfirmHost } from "@/components/confirm-host";
import { ContentTab } from "@/components/content-tab";
import { EditsTab } from "@/components/edits-tab";
import { EnvSwitch, EnvBanner } from "@/components/env-switch";
import { MapDialogHost, MapDialogProvider } from "@/components/map-dialog";
import { MapTab } from "@/components/map-tab";
import { PointCardProvider } from "@/components/point-card";
import { AddPointDialog } from "@/components/point-forms";
import { PointsTab } from "@/components/points-tab";
import { QueueComments, QueueDescriptions, QueueReports } from "@/components/queue";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  watchCommentsQueue,
  watchDescriptionsQueue,
  watchReportsQueue,
  type CommentItem,
  type DescriptionItem,
  type ReportItem,
} from "@/lib/moderation";
import { watchPointEditsQueue, type PointEditItem } from "@/lib/point-edits";

export default function Home() {
  // Provider WEWNĄTRZ AuthGate — subskrypcja blokad startuje dopiero po
  // zalogowaniu moderatora (przed nim Firestore i tak odrzuci odczyt).
  return (
    <AuthGate>
      {({ user, signOut }) => (
        <BlockedProvider>
          <MapDialogProvider>
            <PointCardProvider>
              <Panel email={user.email ?? ""} signOut={signOut} />
              <MapDialogHost />
            </PointCardProvider>
          </MapDialogProvider>
          <ConfirmHost />
        </BlockedProvider>
      )}
    </AuthGate>
  );
}

function Panel({ email, signOut }: { email: string; signOut: () => void }) {
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [descs, setDescs] = useState<DescriptionItem[]>([]);
  const [reports, setReports] = useState<ReportItem[]>([]);
  const [commentsErr, setCommentsErr] = useState<string | null>(null);
  const [descsErr, setDescsErr] = useState<string | null>(null);
  const [reportsErr, setReportsErr] = useState<string | null>(null);
  const [hideTest, setHideTest] = useState(false);
  const [edits, setEdits] = useState<PointEditItem[]>([]);
  const [editsErr, setEditsErr] = useState<string | null>(null);

  useEffect(() => {
    const u1 = watchCommentsQueue(
      (items) => { setCommentsErr(null); setComments(items); },
      () => setCommentsErr("Błąd kolejki komentarzy — indeks Firestore może być jeszcze w budowie. Odśwież za chwilę."),
    );
    const u2 = watchDescriptionsQueue(
      (items) => { setDescsErr(null); setDescs(items); },
      () => setDescsErr("Błąd kolejki opisów."),
    );
    const u3 = watchReportsQueue(
      (items) => { setReportsErr(null); setReports(items); },
      () => setReportsErr("Błąd kolejki zgłoszeń."),
    );
    const u4 = watchPointEditsQueue(
      (items) => { setEditsErr(null); setEdits(items); },
      () => setEditsErr("Błąd kolejki zmian. Indeks Firestore może być jeszcze w budowie, odśwież za chwilę."),
    );
    return () => { u1(); u2(); u3(); u4(); };
  }, []);

  const queueTotal = comments.length + descs.length + reports.length;
  const [addOpen, setAddOpen] = useState(false);

  return (
    <div className="min-h-screen bg-muted/20">
      <header className="sticky top-0 z-10 flex items-center justify-between border-b bg-background/95 px-6 py-3 backdrop-blur">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Panel moderatora</h1>
          <p className="text-xs text-muted-foreground">Hyc do Budy · {email}</p>
        </div>
        <div className="flex items-center gap-3">
          <a
            className="inline-flex items-center gap-1 text-xs text-muted-foreground underline"
            href="https://hyc-mapa.web.app"
            target="_blank"
            rel="noreferrer"
          >
            Mapa punktów <ExternalLink className="h-3 w-3" />
          </a>
          <EnvSwitch />
          <Button variant="outline" size="sm" onClick={signOut}>
            Wyloguj
          </Button>
        </div>
      </header>
      <EnvBanner />

      <main className="mx-auto max-w-7xl px-6 py-6">
        <Tabs defaultValue="queue">
          {/* „Dodaj punkt" to AKCJA, nie widok — przycisk przy tabach, nie tab. */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <TabsList>
              <TabsTrigger value="queue">Kolejka ({queueTotal})</TabsTrigger>
              <TabsTrigger value="edits">Edycje ({edits.length})</TabsTrigger>
              <TabsTrigger value="activity">Aktywność</TabsTrigger>
              <TabsTrigger value="points">Punkty</TabsTrigger>
              <TabsTrigger value="map">Mapa</TabsTrigger>
              <TabsTrigger value="content">Wszystkie treści</TabsTrigger>
              <TabsTrigger value="blocked">Zablokowani</TabsTrigger>
            </TabsList>
            <Button
              size="sm"
              className="gap-1 bg-green-600 text-white hover:bg-green-700"
              onClick={() => setAddOpen(true)}
            >
              <Plus className="h-4 w-4" />
              Dodaj punkt
            </Button>
          </div>

          <TabsContent value="queue" className="space-y-6 pt-4">
            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
              <input
                type="checkbox"
                className="h-3.5 w-3.5 accent-foreground"
                checked={hideTest}
                onChange={(e) => setHideTest(e.target.checked)}
              />
              Ukryj testowe
            </label>
            <QueueComments items={comments} error={commentsErr} hideTest={hideTest} />
            <QueueDescriptions items={descs} error={descsErr} hideTest={hideTest} />
            <QueueReports items={reports} error={reportsErr} hideTest={hideTest} />
          </TabsContent>

          <TabsContent value="activity" className="pt-4">
            <ActivityTab />
          </TabsContent>

          <TabsContent value="edits" className="pt-4">
            <EditsTab items={edits} error={editsErr} />
          </TabsContent>

          <TabsContent value="points" className="pt-4">
            <PointsTab />
          </TabsContent>

          <TabsContent value="map" className="pt-4">
            <MapTab />
          </TabsContent>

          <TabsContent value="content" className="pt-4">
            <ContentTab />
          </TabsContent>

          <TabsContent value="blocked" className="pt-4">
            <BlockedTab />
          </TabsContent>
        </Tabs>
      </main>

      <AddPointDialog open={addOpen} onClose={() => setAddOpen(false)} />
    </div>
  );
}
