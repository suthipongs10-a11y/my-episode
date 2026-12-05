// Names the arena screens print, read from the data. Pure: no React, no store.
import type { gameData } from "../../data";
import { findSectProfile, ladderTiers } from "../../engine";

type Data = typeof gameData;

/** The ladder's tiers in order, each with the name of its first realm without the step ("ฝึกกาย"). */
export function tierList(data: Data): { stage: string; name: string }[] {
  const byOrder = [...data.realms].sort((a, b) => a.order - b.order);
  return ladderTiers(data).map((stage) => {
    const first = byOrder.find((r) => r.stage === stage);
    return { stage, name: (first?.name ?? stage).replace(/\s*ขั้น\s*\d+\s*$/u, "") };
  });
}

export function tierName(data: Data, stage: string | null): string {
  return tierList(data).find((t) => t.stage === stage)?.name ?? "";
}

export const realmName = (data: Data, realm: number): string => data.realms.find((r) => r.order === realm)?.name ?? "";
export const sectName = (data: Data, id: string | null): string => (id === null ? "" : (findSectProfile(data, id)?.name ?? ""));
export const cityName = (data: Data, id: string | null): string => data.world.cities.find((c) => c.id === id)?.name ?? "";
export const itemName = (data: Data, id: string): string => data.items.find((i) => i.id === id)?.name ?? "";
