import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { run, sha } from './predict.js';
import { evaluate } from './score.js';

const output = fileURLToPath(new URL('../../../docs/verification/r2-reflex/', import.meta.url));
for (const split of ['development', 'reserved'] as const) {
  const archived = gunzipSync(await readFile(path.join(output, split + '.predictions.jsonl.gz')), { maxOutputLength: 4 * 1024 * 1024 });
  const report = JSON.parse(await readFile(path.join(output, split + '.json'), 'utf8'));
  const computed = Buffer.from((await run(split)).map(r => JSON.stringify(r) + '\n').join(''));
  if (!archived.equals(computed) || report.predictionSha256 !== sha(computed)) throw new Error('Prediction replay mismatch: ' + split);
  if (JSON.stringify(await evaluate(split, archived)) !== JSON.stringify(report)) throw new Error('Scoring replay mismatch: ' + split);
  console.log('Verified ' + split + ': ' + report.cases + ' cases, all four methods, scores and examples.');
}
