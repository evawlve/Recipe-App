/**
 * A chain's nutrition PDF -> a text-layout TSV, so a PDF chain's adapter stays a pure, synchronous `parse()` over text
 * (CHAIN-PDF, mobile repo s476, 2026-12-01).
 *   npx ts-node --project tsconfig.scripts.json --transpile-only scripts/chains/pdf-text.ts <file.pdf> > <raw>/<chain>.tsv
 * The ONLY code that loads `pdfjs-dist`, a devDependency: nothing under src/ imports it, so the API, `next build` and
 * the Vercel functions never load it, and no jest suite does (the adapters' tests read synthetic TSV text).
 *
 * The PDF is untrusted data: it is parsed for its text only (pdfjs-dist 6 has no eval path; no font loading, no
 * rendering, no XFA, no scripts) and nothing in it is executed; a damaged file rejects (stopAtErrors) rather than
 * yielding part of its text. Output, deterministic for one PDF and one pdfjs-dist version:
 *   line 1  "# pdf-text v1 sha256=<the PDF's sha256> pages=<n> pdfjs=<version>"
 *   line 2  "page\ty\tx\tw\tr\ttext"
 *   then one line per text run with visible text: the page (1-based), the run's baseline y and start x in PDF points
 *   (origin bottom-left) and its width, each to one decimal; r = 1 for a rotated run (a vertical column header), else 0;
 *   the text with tabs and line breaks as spaces, trimmed. Sorted by page, then y DOWN the page, then x, then text.
 * A raw directory keeps the PDF beside this TSV; the TSV is the source body the adapter's manifest hashes (as the
 * Panda TSV is), and re-running this on the kept PDF must reproduce it byte for byte.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

type Run = { page: number; y: number; x: number; w: number; r: 0 | 1; text: string };

const fix1 = (n: number): string => {
  const s = (Math.round(n * 10) / 10).toFixed(1);
  return s === '-0.0' ? '0.0' : s;
};

export function layoutTsv(pdfSha256: string, pages: number, version: string, runs: Run[]): string {
  const sorted = [...runs].sort((a, b) =>
    a.page - b.page || b.y - a.y || a.x - b.x || (a.text < b.text ? -1 : a.text > b.text ? 1 : 0));
  const lines = [`# pdf-text v1 sha256=${pdfSha256} pages=${pages} pdfjs=${version}`, 'page\ty\tx\tw\tr\ttext'];
  for (const r of sorted) lines.push([r.page, fix1(r.y), fix1(r.x), fix1(r.w), r.r, r.text].join('\t'));
  return `${lines.join('\n')}\n`;
}

/** A PDF's bytes -> the pdf-text v1 TSV, exactly what `main()` prints (CHAIN-WATCH re-reads a PDF source through this). */
export async function pdfToTsv(bytes: Buffer): Promise<string> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes), stopAtErrors: true, enableXfa: false, disableFontFace: true, useSystemFonts: false, verbosity: 0,
  });
  try {
    const doc = await task.promise;
    const runs: Run[] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      for (const item of content.items) {
        if (!('str' in item)) continue;
        const text = item.str.replace(/[\t\r\n]+/g, ' ').trim();
        if (text === '') continue;
        const [, b, c, , e, f] = item.transform as number[];
        runs.push({ page: p, y: f, x: e, w: item.width, r: b !== 0 || c !== 0 ? 1 : 0, text });
      }
    }
    const sha = createHash('sha256').update(bytes).digest('hex');
    return layoutTsv(sha, doc.numPages, pdfjs.version, runs);
  } finally {
    await task.destroy();
  }
}

async function main(): Promise<void> {
  const file = process.argv[2];
  if (!file) { console.error('usage: pdf-text.ts <file.pdf>'); process.exit(2); }
  process.stdout.write(await pdfToTsv(readFileSync(file)));
}

if (require.main === module) {
  main().catch((e: unknown) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
}
