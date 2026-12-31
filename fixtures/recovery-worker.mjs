// Synthetic harness only. No network, provider SDKs, or deployment commands.
import { openSync, writeFileSync, fsyncSync, closeSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sign } from 'node:crypto';
import { digest, validate, append } from '../src/core.mjs';
import { inspectRecovery } from '../src/recovery.mjs';

const [mode, root] = process.argv.slice(2);
const read = name => JSON.parse(readFileSync(join(root, name), 'utf8'));
function persist(name, value) {
  const fd = openSync(join(root, name), 'wx');
  try { writeFileSync(fd, JSON.stringify(value)); fsyncSync(fd); }
  finally { closeSync(fd); }
}
const { intent, journal } = read('queued.json');
if (validate(journal).stage !== 'reconcile-before-retry' ||
    journal.events.at(-1).data.key !== intent.key ||
    journal.events.at(-1).data.artifactDigest !== intent.artifact ||
    journal.policy.revision !== intent.revision ||
    journal.policy.host !== intent.host) throw new Error('queue scope mismatch');
if (mode === 'initial') {
  const { key, revision, artifact, host } = intent;
  const receipt = { key, revision, artifact, host, deployment: 'synthetic-release', status: 'found' };
  // Separate attempt log also catches a repeated attempt rejected by exclusive creation.
  const attempts = openSync(join(root, 'attempts.txt'), 'a');
  try { writeFileSync(attempts, 'attempt\n'); fsyncSync(attempts); }
  finally { closeSync(attempts); }
  persist('provider.json', { receipt, signature: sign(null, Buffer.from(digest(receipt),'hex'),
    read('synthetic-signer.json')).toString('base64url') });
  process.send('effect-persisted');
  // The supervisor kills this process while its queue record still awaits acknowledgment.
  setInterval(() => {}, 1000);
} else if (mode === 'resume') {
  let signed = null;
  try { signed = read('provider.json'); } catch (err) { if (err.code !== 'ENOENT') throw err; }
  const result = inspectRecovery(intent, signed, read('synthetic-trust.json'));
  if (result.next !== 'verify-destination') {
    console.log(JSON.stringify({ stage: validate(journal).stage, ...result }));
  } else {
    const next = append(journal, 'deployed', {key:intent.key, artifactDigest:intent.artifact, deployment:result.deployment});
    const probe = read('destination.json');
    const exact = probe.host === intent.host && probe.artifact === intent.artifact &&
      probe.deployment === result.deployment && probe.healthy === true;
    const observed = exact ? append(next,'observed',{host:probe.host, artifactDigest:probe.artifact,
      deployment:probe.deployment, probeDigest:digest(probe)}) : next;
    console.log(JSON.stringify({ stage:validate(observed).stage, ...result }));
  }
} else throw new Error('unknown mode');
