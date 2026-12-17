"use client";

import { PanelMap } from "@/components/map-dialog";
import { usePointCard } from "@/components/point-card-context";

export function MapTab() {
  const { openCard } = usePointCard();
  return <PanelMap className="h-[75vh]" onOpenPoint={openCard} />;
}
