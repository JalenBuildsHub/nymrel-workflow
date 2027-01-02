// Zero-dependency syntax check across all repository ESM (.mjs) files.

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const scanDirs = ['src', 'test', 'fixtures', 'scripts'];
const files = [];

function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.isFile() && entry.name.endsWith('.mjs')) files.push(full);
  }
}

for (const dir of scanDirs) {
  const full = join(repoRoot, dir);
  if (existsSync(full)) walk(full);
}

files.sort();
for (const file of files) {
  execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
}
console.log(`PASS: Syntax verified for ${files.length} ESM module(s): ${files.map(f => relative(repoRoot, f).replace(/\\/g, '/')).join(', ')}`);
