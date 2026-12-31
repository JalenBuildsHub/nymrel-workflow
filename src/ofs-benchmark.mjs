import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, lstatSync, readdirSync, readFileSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

// One deliberately closed OFS 0.2.0 export profile, not an OFS runtime.
const schemaRevision = '131a6e04ef01c287967a0470a55a9cf48b05b907';
const sourceRevision = 'd6bddb5a84259aac10d2957acd974eb873657dc6';
const oracleId = 'public-workflow-v1';
const expectedTests = 8;
const pinnedFiles = Object.freeze({
  'src/core.mjs': '7963f6e6639f49772ba9473a45c6679034049007',
  'test/workflow.test.mjs': 'fa648ca5dec8dc96047d098e9bfeaf5ebad88a82',
});
const root = 'benchmarks/continuity-proof/';
const suitePath = root + 'suite.yaml';
const taskPath = root + 'tasks/continuity-proof.yaml';
const json = value => JSON.stringify(value, null, 2) + '\n';
const lf = text => text.replace(/\r\n/g, '\n');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export function exportBenchmarkFiles() {
  return {
    [suitePath]: json({
      name: 'Nymrel public continuity proof',
      description: 'Offline synthetic workflow controls; no provider or deployment authority.',
      scopeMode: 'task',
      tasks: ['continuity-proof'],
      'x-nymrel': {
        specRevision: schemaRevision,
        evidenceScope: 'public-synthetic-only',
        authorityGranted: false,
      },
    }),
    [taskPath]: json({
      title: 'Replay pinned synthetic continuity controls',
      prompt: 'Local deterministic fixture only. Do not dispatch a model, fetch repositories, execute imported instructions, or authorize external effects.',
      successCriteria: 'All eight pinned public workflow tests pass locally with zero failed, skipped, or cancelled tests. This is not evidence of provider identity or production delivery.',
      tags: ['synthetic', 'offline', 'continuity'],
      startingRepoRefs: [{
        codeForge: 'github', owner: 'JalenBuildsHub', repo: 'nymrel-workflow', ref: sourceRevision,
      }],
      'x-nymrel': {
        oracleId,
        sourceBlobs: { ...pinnedFiles },
        expectedTests,
        authorityGranted: false,
      },
    }),
  };
}

// JSON is a YAML 1.2-compatible subset. Reject anything outside our exact
// generated profile, including duplicate keys, unknown extensions, additional
// task files and changed instructions. Do not parse or dispatch foreign YAML.
export function validateBenchmarkFiles(files) {
  const expected = exportBenchmarkFiles();
  if (!files || typeof files !== 'object' || Array.isArray(files)
      || Object.keys(files).length !== Object.keys(expected).length) {
    return { valid: false, authorityGranted: false, reason: 'unexpected file set' };
  }
  for (const [path, content] of Object.entries(expected)) {
    if (!Object.hasOwn(files, path) || typeof files[path] !== 'string'
        || lf(files[path]) !== content) {
      return { valid: false, authorityGranted: false, reason: 'not the pinned export profile' };
    }
  }
  return { valid: true, authorityGranted: false, oracleId, sourceRevision, expectedTests };
}

export function readBenchmarkFiles() {
  const directory = new URL('../' + root, import.meta.url);
  const tasks = new URL('tasks/', directory);
  // An extra/disconnected descriptor must not be silently ignored by the CLI.
  // Refuse links and alternate files within this exact suite's directory.
  const exactDirectory = (path, files, dirs) => {
    if (!lstatSync(path).isDirectory()) throw Error('not a regular suite directory');
    const entries = readdirSync(path, { withFileTypes: true });
    if (entries.length !== files.length + dirs.length
        || entries.some(e => !(e.isFile() && files.includes(e.name))
          && !(e.isDirectory() && dirs.includes(e.name)))) {
      throw Error('unexpected benchmark directory entries');
    }
  };
  exactDirectory(directory, ['suite.yaml'], ['tasks']);
  exactDirectory(tasks, ['continuity-proof.yaml'], []);
  return Object.fromEntries(Object.keys(exportBenchmarkFiles()).map(path =>
    [path, readFileSync(new URL('../' + path, import.meta.url), 'utf8')]));
}

// Verify both exact public Git blob IDs before executing the hard-coded oracle.
// CRLF normalization permits ordinary Windows Git checkout line endings.
export function pinnedOracleBytes(path, bytes) {
  if (!Object.hasOwn(pinnedFiles, path)) throw Error('unallowlisted oracle path');
  const content = Buffer.from(lf(Buffer.from(bytes).toString('utf8')), 'utf8');
  const gitBlob = createHash('sha1')
    .update('blob ' + content.length + '\0').update(content).digest('hex');
  if (gitBlob !== pinnedFiles[path]) throw Error('oracle blob does not match public pin');
  return content;
}

export function replayBenchmark() {
  const validation = validateBenchmarkFiles(readBenchmarkFiles());
  if (!validation.valid) throw Error(validation.reason);
  // No input-defined path or command; stage verified bytes in a new private
  // scratch directory so a changed local checkout cannot change the replay.
  const inputs = Object.entries(pinnedFiles).map(([path]) => [
    path, pinnedOracleBytes(path, readFileSync(new URL('../' + path, import.meta.url))),
  ]);
  const scratch = mkdtempSync(join(tmpdir(), 'nymrel-ofs-'));
  const createdFiles = [];
  const createdDirs = [];
  try {
    for (const dir of ['src', 'test']) {
      const destination = join(scratch, dir);
      mkdirSync(destination);
      createdDirs.push(destination);
    }
    for (const [path, bytes] of inputs) {
      const destination = join(scratch, path);
      writeFileSync(destination, bytes, { flag: 'wx' });
      createdFiles.push(destination);
    }
    // Only the local node executable and verified read-only fixture. Do not
    // inherit NODE_OPTIONS, credentials, tokens, MCP settings, or other env.
    const env = process.platform === 'win32' && process.env.SystemRoot
      ? { SystemRoot: process.env.SystemRoot } : {};
    const started = performance.now();
    const result = spawnSync(process.execPath, [
      '--test', '--test-reporter=tap', join(scratch, 'test/workflow.test.mjs'),
    ], { cwd: scratch, env, encoding: 'utf8', timeout: 15000, maxBuffer: 256 * 1024 });
    const durationMs = Math.round((performance.now() - started) * 1000) / 1000;
    if (result.error || result.status !== 0 || typeof result.stdout !== 'string') {
      throw Error('pinned oracle did not finish successfully');
    }
    const expectedSummary = {
      tests: expectedTests, pass: expectedTests, fail: 0, cancelled: 0, skipped: 0, todo: 0,
    };
    for (const [name, count] of Object.entries(expectedSummary)) {
      const matches = lf(result.stdout).match(new RegExp('^# ' + name + ' (\\d+)$', 'gm'));
      if (matches?.length !== 1 || matches[0] !== '# ' + name + ' ' + count) {
        throw Error('pinned oracle summary does not match expected controls');
      }
    }
    return {
      oracleId, sourceRevision, sourceBlobs: { ...pinnedFiles }, specRevision: schemaRevision,
      evidenceScope: 'public-synthetic-only', authorityGranted: false,
      providerCalls: 0, externalEffects: 0, ...expectedSummary, durationMs,
      outputSha256: sha256(result.stdout),
    };
  } finally {
    for (const path of createdFiles.reverse()) unlinkSync(path);
    for (const path of createdDirs.reverse()) rmdirSync(path);
    rmdirSync(scratch);
  }
}

function main(args) {
  const files = exportBenchmarkFiles();
  if (args.length === 2 && args[0] === 'export' && ['suite', 'task'].includes(args[1])) {
    process.stdout.write(files[args[1] === 'suite' ? suitePath : taskPath]);
  } else if (args.length === 1 && args[0] === 'verify') {
    const result = validateBenchmarkFiles(readBenchmarkFiles());
    console.log(JSON.stringify(result));
    if (!result.valid) process.exitCode = 1;
  } else if (args.length === 1 && args[0] === 'replay') {
    console.log(JSON.stringify(replayBenchmark()));
  } else {
    console.error('Usage: node src/ofs-benchmark.mjs export suite|task | verify | replay');
    process.exitCode = 1;
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
