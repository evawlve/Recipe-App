import { NextRequest, NextResponse } from 'next/server';
import { toClientSource } from '@/lib/attribution';
import { authenticateRequest } from '@/lib/auth/request-auth';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const runtime = 'nodejs';

/**
 * Foods by id, up to 20 at once, each in the search wire's shape.
 * GET /api/foods/by-id?ids=off_0001,fs_95103,fdc_173944
 *
 * 200 { success: true, data: [{ id, status, food?, fetchedAt? }] }: one entry per distinct id, in
 * the order asked, `id` exactly as sent. `food` is present only on `ok`, `fetchedAt` only on a
 * FatSecret `ok`; the other statuses, and what a client does with each, are FoodByIdStatus in
 * src/lib/foods/foods-by-id.ts. 429 carries Retry-After in seconds: 1 = three requests are already
 * running, 60 = the minute is full, 3600 = the day is.
 *
 * GET, because it reads: 20 ids are about 600 characters, and a client may repeat it safely.
 * `no-store`, because FatSecret content must not settle in a cache we do not control.
 * The static folder wins over the sibling `[id]` segment, as `barcode` and `search` already do.
 * It writes nothing, so it takes no `nosave=1`: there is nothing for that flag to stop.
 */
export async function GET(req: NextRequest) {
  // Skip execution during build time
  if (process.env.NEXT_PHASE === 'phase-production-build' ||
    process.env.BUILD_TIME === 'true') {
    return NextResponse.json({ error: "Not available during build" }, { status: 503 });
  }

  // The dev key or a Supabase bearer, like /api/foods/search. No cookie: no web page calls this.
  const auth = await authenticateRequest(req, { accept: ['key', 'bearer'] });
  if (!auth.via) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { parseFoodIds, releaseFoodsById, resolveFoodsById, takeFoodsById } = await import('@/lib/foods/foods-by-id');

  const parsed = parseFoodIds(req.nextUrl.searchParams.get('ids'));
  if ('error' in parsed) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  // Bearer callers only; the dev key is exempt, as on /api/nlp/parse.
  const limitedUser = auth.via === 'key' ? null : auth.userId;
  if (limitedUser) {
    const refused = takeFoodsById(limitedUser);
    if (refused) {
      return NextResponse.json(
        { error: refused === 'day' ? 'Daily food lookup limit reached.' : 'Too many food lookups. Please wait a moment.' },
        { status: 429, headers: { 'Retry-After': refused === 'busy' ? '1' : refused === 'minute' ? '60' : '3600' } },
      );
    }
  }

  try {
    const results = await resolveFoodsById(parsed.ids);
    return NextResponse.json(
      {
        success: true,
        data: results.map(r =>
          r.status === 'ok'
            ? {
                ...r,
                food: {
                  ...r.food,
                  // THE CHOKEPOINT (src/lib/attribution.ts). No floor: this wire's `source` is
                  // nullable, and null ("no provider claim") is the honest reading of an unknown.
                  source: toClientSource(r.food.source),
                },
              }
            : r,
        ),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    console.error('Foods by id error:', error);
    return NextResponse.json({ error: 'Failed to load foods' }, { status: 500 });
  } finally {
    if (limitedUser) releaseFoodsById(limitedUser);
  }
}
