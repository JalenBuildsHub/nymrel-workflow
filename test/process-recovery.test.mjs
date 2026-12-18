import { fork, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { digest, create, append } from '../src/core.mjs';

const worker = fileURLToPath(new URL('../fixtures/recovery-worker.mjs', import.meta.url));
test('process dies after effect, cold worker reconciles durable synthetic state without a second attempt',
  {timeout:15000}, async t => {
  const root = mkdtempSync(join(tmpdir(),'nymrel-recovery-'));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  const write = (name, value) => writeFileSync(join(root,name),JSON.stringify(value));
  const resume = () => JSON.parse(execFileSync(process.execPath,[worker,'resume',root],{encoding:'utf8',timeout:3000}));
  const {publicKey, privateKey} = generateKeyPairSync('ed25519');
  write('synthetic-signer.json',privateKey.export({type:'pkcs8',format:'pem'}));
  write('synthetic-trust.json',publicKey.export({type:'spki',format:'pem'}));
  const intent = {key:'release-operation-a',revision:'a'.repeat(40),artifact:digest('artifact-a'),host:'https://example.com',hold:false};
  const forIntent = i => {
    const logDigest = digest('test log');
    let j = create({revision:i.revision,host:i.host,providers:['synthetic'],allowPublish:true});
    j = append(j,'route',{provider:'synthetic',model:'fixture',disclosure:'synthetic-only',costMicros:0});
    j = append(j,'tested',{revision:i.revision,logDigest});
    j = append(j,'built',{revision:i.revision,testDigest:logDigest,artifactDigest:i.artifact});
    j = append(j,'intent',{key:i.key,artifactDigest:i.artifact});
    return {intent:i,journal:j,engineStep:'step-1'};
  };
  const queued = forIntent(intent);
  write('queued.json',queued);
  const proc = fork(worker,['initial',root],{stdio:['ignore','ignore','inherit','ipc']});
  const exited = once(proc,'exit');
  const ready = Promise.race([once(proc,'message'), exited.then(([code]) => {throw Error('worker exited early: '+code)})]);
  let watchdog;
  try {
    const [message] = await Promise.race([ready,new Promise((_,reject)=>{
      watchdog=setTimeout(()=>reject(Error('worker did not persist effect')),5000);
    })]);
    assert.equal(message,'effect-persisted');
  } finally {
    clearTimeout(watchdog);
    proc.kill('SIGKILL');
    const [code, signal]=await exited;
    assert.ok(signal || code !== 0);
  }
  assert.deepEqual(JSON.parse(readFileSync(join(root,'queued.json'),'utf8')),queued);
  const dest = {host:intent.host,artifact:intent.artifact,deployment:'synthetic-release',healthy:true};
  write('destination.json',{...dest,deployment:'older-release'});
  assert.equal(resume().stage,'deployed-unverified');
  write('destination.json',dest);
  assert.equal(resume().stage,'destination-attested');

  const other = forIntent({...intent,key:'release-operation-b',artifact:digest('artifact-b')});
  assert.equal(queued.engineStep,other.engineStep);
  write('queued.json',other);
  assert.equal(resume().reason,'receipt-does-not-match-intent');
  write('queued.json',queued);
  renameSync(join(root,'provider.json'),join(root,'temporarily-invisible.json'));
  assert.equal(resume().reason,'outcome-unknown');
  assert.equal(resume().mayRetry,false);
  assert.ok(!existsSync(join(root,'provider.json')));
  assert.equal(readFileSync(join(root,'attempts.txt'),'utf8'),'attempt\n');
});
