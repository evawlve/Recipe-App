import type { AiGeneratedFood } from '@prisma/client';
import { prisma } from '../db';

/*
 * A READ of AiGeneratedFood by id, nothing more (s481 B1a-DORMANT).
 *
 * Diego's ruling, 2026-12-03: FatSecret is IDS ONLY; no new place may keep a FatSecret
 * name, panel or serving. This module had a second door: given `options.client`,
 * `ensureFoodCached()` fetched a FatSecret food live and wrote its name, its per-100 g
 * panel and every serving into AiGeneratedFood / AiGeneratedServing under
 * `aiModel: 'fatsecret-live-import'` (the writer was `upsertFoodFromDetails()`). No caller
 * ever passed a client: the one caller, /api/foods/barcode, passes the bare id alone, and
 * the box held 0 such rows (measured 2026-12-05). The door and its writer are deleted
 * rather than guarded, and `client` is no longer a field of CacheFoodOptions, so a live
 * client cannot be threaded back in. Comments elsewhere that name
 * `upsertFoodFromDetails()` describe that deleted writer.
 */
export interface CacheFoodOptions {
  source?: string;
  legacyFoodId?: string;
  searchQuery?: string;
  allowNextBest?: boolean;
}

export interface CachedFoodResult {
  food: AiGeneratedFood;
  refreshed: boolean;
}

export function isCacheEntryFresh(entry: any): boolean {
  return false;
}

export async function getCachedFood(id: string) {
  if (!id) return null;
  return prisma.aiGeneratedFood.findUnique({
    where: { id },
    include: {
      servings: true,
    },
  });
}

export async function ensureFoodCached(
  id: string,
  _options: CacheFoodOptions = {},
): Promise<CachedFoodResult | null> {
  if (!id) return null;
  const existing = await getCachedFood(id);
  if (existing) {
    return { food: existing, refreshed: false };
  }
  return null;
}

export async function upsertFoodFromApi(
  id: string,
  options: CacheFoodOptions = {},
): Promise<AiGeneratedFood | null> {
  const cachedResult = await ensureFoodCached(id, options);
  return cachedResult?.food ?? null;
}
