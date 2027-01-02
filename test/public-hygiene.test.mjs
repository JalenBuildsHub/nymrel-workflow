import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runPublicHygieneCheck, scanTextForLeaks } from '../scripts/public-hygiene-check.mjs';

test('repository passes the public zero-leak hygiene gate with zero findings', () => {
  const result = runPublicHygieneCheck();
  assert.equal(result.ok, true, JSON.stringify(result.findings, null, 2));
  assert.ok(result.filesScanned >= 25);
  assert.deepEqual(result.findings, []);
});

test('scanTextForLeaks detects local user paths, private keys, tokens, and private sandbox endpoints', () => {
  const samples = [
    ['local-windows-user-path', 'path = ' + 'C:\\' + 'Users\\alice\\project'],
    ['local-macos-user-path', 'path = /' + 'Users/alice/workspace/file.mjs'],
    ['local-linux-home-path', 'path = /' + 'home/alice/repo/index.mjs'],
    ['private-key-pem', '-----BEGIN ' + 'PRIVATE KEY-----'],
    ['github-token', 'token = ' + 'ghp' + '_1234567890abcdef1234567890abcdef1234'],
    ['aws-access-key', 'key = ' + 'AKIA' + '1234567890ABCDEF'],
    ['slack-token', 'slack = ' + 'xox' + 'b-1234567890-abcdefghij'],
    ['provider-secret-key', 'api = ' + 'sk-' + '1234567890abcdefghijklmnop'],
    ['private-worker-endpoint', 'url = https://internal-test.' + 'workers' + '.dev/api'],
    ['private-supabase-endpoint', 'url = https://demo-proj.' + 'supabase' + '.co/rest/v1'],
  ];

  for (const [expectedRule, syntheticLine] of samples) {
    const findings = scanTextForLeaks(syntheticLine, 'synthetic-fixture.txt');
    assert.ok(
      findings.some(f => f.rule === expectedRule),
      `Expected rule "${expectedRule}" to match synthetic test line`,
    );
  }
});

test('scanTextForLeaks allows standard RFC 2606 example domains and public GitHub URLs', () => {
  const clean = [
    'host = https://example.com',
    'mirror = https://example.org',
    'agentrail = https://github.com/nymrel/agentrail',
    'traceforge = https://github.com/nymrel/traceforge',
  ].join('\n');
  assert.deepEqual(scanTextForLeaks(clean, 'clean.txt'), []);
});
