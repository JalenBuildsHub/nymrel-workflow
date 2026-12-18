import {readFile} from 'node:fs/promises';
import {compareRuns,summarizeRun} from './economics.mjs';
try {
  if (process.argv.length !== 3) throw Error('Usage: node src/economics-cli.mjs [paired-runs.json]');
  const raw=await readFile(process.argv[2]);
  if (raw.length>2_000_000) throw Error('usage ledger exceeds limit');
  const runs=JSON.parse(raw);
  console.log(JSON.stringify({comparison:compareRuns(runs),runs:runs.map(summarizeRun)},null,2));
} catch(e) { console.error(e.message); process.exitCode=1; }
