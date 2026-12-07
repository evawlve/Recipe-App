/**
 * Chain-lane replay (CHAIN-READER, s481): run the pure chain reader over a FROZEN population of logged lines that name
 * a loaded chain, and print one decision row per line. Offline and read-only: no POST, no database, no cache.
 *
 * WHAT IT ANSWERS. For each line: did the reader find a chain and a dish (`decision`, `strategy`), would the lane fire
 * (`fires`: an `exact` or `set` hit that `laneSkipReason()` lets through), and what it would bill (`billedKcal`, from
 * `chainWireItem()`). Grading those rows against the live winner (BETTER / SAME / WORSE) is a person's or a
 * refuter's job, never this script's: it prints, it does not judge.
 *
 * THE POPULATION. `scripts/eval/chain-lane-population-2026-12-05.tsv`, cut once from `MappingEventLog` on the box
 * (read-only, 2026-12-05; query and seat notes in mobile `sync-docs/reports/`, s481 CHAIN-READER). Never append to it:
 * a new population is a new dated file, as with `coverage-corpus-*.tsv`. It carries the live winner's foodId ONLY:
 * FatSecret is ids-only everywhere (Diego, 2026-12-03), so no FatSecret name, panel or serving is committed. A grader
 * passes a richer copy kept OUTSIDE the repo; when its header has `winnerName` / `winnerKcal`, they are echoed.
 *
 * The menus come from `CHAIN_MENUS_DIR` (the private copy, s483 MENUS-PRIVATE), as the reader reads them; a missing one throws.
 * Usage (from the repo root):
 *   CHAIN_MENUS_DIR=<private dir> npx ts-node --project tsconfig.scripts.json --transpile-only -r tsconfig-paths/register \
 *     scripts/eval/chain-lane-replay.ts [population.tsv] > decisions.tsv
 * The decision TSV goes to stdout; a one-line JSON summary goes to stderr.
 */
import * as fs from 'fs';
import * as path from 'path';
import { loadChainMenus, chainLaneDecision, chainFoodId, unitGrams } from '@/lib/chains/reader';

const DEFAULT_POPULATION = path.join(process.cwd(), 'scripts', 'eval', 'chain-lane-population-2026-12-05.tsv');

export function replay(populationPath: string): { tsv: string; summary: Record<string, number> } {
  const menus = loadChainMenus();
  if (menus.error) throw new Error(`chain menus did not load: ${menus.error}`);
  const [head, ...body] = fs.readFileSync(populationPath, 'utf8').trim().split('\n');
  const cols = head.split('\t');
  const at = (name: string) => cols.indexOf(name);
  for (const need of ['chain', 'line', 'events', 'seedKind', 'winnerFoodId']) {
    if (at(need) < 0) throw new Error(`population has no ${need} column`);
  }
  const echo = ['winnerName', 'winnerKcal'].filter(c => at(c) >= 0);
  const out = [[
    'chain', 'line', 'events', 'seedKind', 'qty', 'unit', 'parsedName', 'removal', 'decision', 'strategy', 'chainFoodId',
    'chainItemName', 'variant', 'unitKcal', 'servingG', 'gramsEstimated', 'billedKcal', 'candidates', 'skip', 'fires',
    'winnerFoodId', ...echo,
  ].join('\t')];
  const summary: Record<string, number> = { lines: 0, fires: 0 };
  const bump = (k: string) => { summary[k] = (summary[k] ?? 0) + 1; };
  for (const l of body) {
    const r = l.split('\t');
    const line = r[at('line')];
    const res = chainLaneDecision(line, menus);
    const d = res.decision;
    let tail: string[] = [d.kind, '', '', '', '', '', '', '', '', '', '', 'false'];
    summary.lines++;
    if (d.kind === 'hit') {
      const billed = res.wire ? res.wire.nutrition.calories : (d.item.panel.kcal ?? 0) * res.qty;
      tail = [d.kind, d.strategy, chainFoodId(d.slug, d.item.key), d.item.name, d.item.variant ?? '', String(d.item.panel.kcal),
        String(d.item.servingG ?? ''), String(unitGrams(d.item).estimated), String(Math.round(billed * 10) / 10), '', res.skip ?? '',
        String(res.fires)];
      bump(`hit:${d.strategy}`);
      if (res.skip) bump(`skip:${res.skip}`);
      if (res.fires) summary.fires++;
    } else {
      bump(d.kind);
      if (d.kind === 'ambiguous') tail[9] = d.candidates.slice(0, 6).map(c => c.name + (c.variant ? `{${c.variant}}` : '')).join(' | ');
      if (d.kind === 'no-item') tail[9] = d.phrase.join(' ');
      if (d.kind === 'other-chain') tail[9] = d.other;
    }
    out.push([r[at('chain')], line, r[at('events')], r[at('seedKind')], String(res.qty), res.unit, res.name, res.removal, ...tail,
      r[at('winnerFoodId')], ...echo.map(c => r[at(c)])].join('\t'));
  }
  return { tsv: out.join('\n') + '\n', summary };
}

if (require.main === module) {
  const { tsv, summary } = replay(process.argv[2] ?? DEFAULT_POPULATION);
  process.stdout.write(tsv);
  process.stderr.write(JSON.stringify(summary) + '\n');
}
