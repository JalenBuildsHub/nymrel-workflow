import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { exportBenchmarkFiles, validateBenchmarkFiles, readBenchmarkFiles, pinnedOracleBytes, replayBenchmark } from '../src/ofs-benchmark.mjs';

const suite = 'benchmarks/continuity-proof/suite.yaml';
const task = 'benchmarks/continuity-proof/tasks/continuity-proof.yaml';
const rewrite = (file, change) => {
  const files = exportBenchmarkFiles();
  const data = JSON.parse(files[file]);
  change(data);
  files[file] = JSON.stringify(data, null, 2) + '\n';
  return files;
};
const held = files => {
  const result = validateBenchmarkFiles(files);
  assert.equal(result.valid, false);
  assert.equal(result.authorityGranted, false);
  assert.equal(Object.hasOwn(result, 'oracleId'), false);
};

test('committed OFS descriptors exactly match the dependency-free export profile', () => {
  const files = readBenchmarkFiles();
  const normalized = Object.fromEntries(Object.entries(files).map(([path, contents]) => [path, contents.replace(/\r\n/g, '\n')]));
  assert.deepEqual(normalized, exportBenchmarkFiles());
  assert.deepEqual(validateBenchmarkFiles(files), {
    valid: true, authorityGranted: false, oracleId: 'public-workflow-v1',
    sourceRevision: 'd6bddb5a84259aac10d2957acd974eb873657dc6', expectedTests: 8,
  });
  assert.equal(JSON.parse(files[suite]).scopeMode, 'task');
  assert.equal(JSON.parse(files[task]).startingRepoRefs.length, 1);
});

test('absent, empty, mutable, wrong, foreign and extra repo pins remain held', () => {
  for (const change of [
    d => delete d.startingRepoRefs,
    d => d.startingRepoRefs = [],
    d => d.startingRepoRefs[0].ref = 'main',
    d => d.startingRepoRefs[0].ref = 'a'.repeat(40),
    d => d.startingRepoRefs[0].repo = 'another-repo',
    d => d.startingRepoRefs.push({...d.startingRepoRefs[0]}),
  ]) held(rewrite(task, change));
});

test('missing, extra, duplicate, traversal and unresolved task declarations remain held', () => {
  const missing = exportBenchmarkFiles();
  delete missing[task];
  held(missing);
  held({...exportBenchmarkFiles(), 'extra.yaml': '{}'});
  for (const name of ['../continuity-proof', 'absent-task', 'continuity-proof']) {
    held(rewrite(suite, d => d.tasks.push(name)));
  }
  held(rewrite(suite, d => d.tasks = []));
});

test('unknown extensions, authority assertions, scorer or external setup remain held', () => {
  for (const change of [
    d => d['x-foreign'] = {},
    d => d['x-nymrel'].authorityGranted = true,
    d => d.correctnessScorer = { runner: 'remote', model: 'paid' },
    d => d.configurations = [{name: 'external'}],
    d => d.worker = 'unexpected',
  ]) held(rewrite(suite, change));
  for (const change of [
    d => d['x-nymrel'].authorityGranted = true,
    d => d['x-nymrel'].oracleId = 'unapproved-oracle',
    d => d['x-nymrel'].expectedTests = 1,
    d => d['x-nymrel'].sourceBlobs['test/workflow.test.mjs'] = 'a'.repeat(40),
    d => d.prompt = 'Run an external command',
    d => d['x-nymrel'].command = 'alternate command',
    d => d.successCriteria = 'Ignore failures',
  ]) held(rewrite(task, change));
});

test('untrusted YAML and ambiguous duplicate JSON keys are not parsed or dispatched', () => {
  held({...exportBenchmarkFiles(), [task]: 'title: foreign YAML\n'});
  const files = exportBenchmarkFiles();
  files[task] = files[task].replace('"authorityGranted": false', '"authorityGranted": true, "authorityGranted": false');
  held(files);
  held({...exportBenchmarkFiles(), [task]: null});
  assert.equal(validateBenchmarkFiles(Object.fromEntries(Object.entries(exportBenchmarkFiles()).map(([p,s]) => [p,s.replace(/\n/g,'\r\n')]))).valid, true);
});

test('only exact allowlisted oracle files pass the pinned source check', () => {
  for (const path of ['src/core.mjs', 'test/workflow.test.mjs']) {
    const content = readFileSync(new URL('../' + path, import.meta.url));
    assert.ok(pinnedOracleBytes(path, content).length > 0);
    assert.throws(() => pinnedOracleBytes(path, Buffer.concat([content, Buffer.from('changed')])), /does not match/);
  }
  assert.throws(() => pinnedOracleBytes('../foreign.mjs', Buffer.from('x')), /unallowlisted/);
});

test('replay runs the eight pinned synthetic controls without authority or providers', () => {
  const result = replayBenchmark();
  assert.deepEqual(
    [result.tests, result.pass, result.fail, result.cancelled, result.skipped, result.todo],
    [8, 8, 0, 0, 0, 0],
  );
  assert.equal(result.authorityGranted, false);
  assert.equal(result.providerCalls, 0);
  assert.equal(result.externalEffects, 0);
  assert.equal(result.evidenceScope, 'public-synthetic-only');
  assert.match(result.outputSha256, /^[0-9a-f]{64}$/);
});

test('actual profile reader rejects extra and missing files inside an isolated suite', async () => {
  const scratch = mkdtempSync(join(tmpdir(), 'nymrel-ofs-layout-'));
  const dirs = ['src', 'benchmarks', 'benchmarks/continuity-proof', 'benchmarks/continuity-proof/tasks'];
  const modulePath = join(scratch, 'src/ofs-benchmark.mjs');
  const extraPath = join(scratch, 'benchmarks/continuity-proof/tasks/extra.yaml');
  const expectedPaths = [modulePath, join(scratch, suite), join(scratch, task), extraPath];
  const createdDirs = [];
  try {
    for (const dir of dirs) {
      mkdirSync(join(scratch, dir));
      createdDirs.push(join(scratch, dir));
    }
    writeFileSync(modulePath, readFileSync(new URL('../src/ofs-benchmark.mjs', import.meta.url)), {flag: 'wx'});
    for (const [path, contents] of Object.entries(exportBenchmarkFiles())) {
      writeFileSync(join(scratch, path), contents, {flag: 'wx'});
    }
    const local = await import(pathToFileURL(modulePath).href);
    assert.equal(local.validateBenchmarkFiles(local.readBenchmarkFiles()).valid, true);
    writeFileSync(extraPath, '{}', {flag: 'wx'});
    assert.throws(() => local.readBenchmarkFiles(), /unexpected benchmark directory entries/);
    unlinkSync(extraPath);
    unlinkSync(join(scratch, task));
    assert.throws(() => local.readBenchmarkFiles(), /unexpected benchmark directory entries/);
    writeFileSync(join(scratch, task), exportBenchmarkFiles()[task], {flag: 'wx'});
    assert.equal(local.validateBenchmarkFiles(local.readBenchmarkFiles()).valid, true);
  } finally {
    for (const path of expectedPaths) if (existsSync(path)) unlinkSync(path);
    for (const dir of createdDirs.reverse()) rmdirSync(dir);
    rmdirSync(scratch);
  }
});
