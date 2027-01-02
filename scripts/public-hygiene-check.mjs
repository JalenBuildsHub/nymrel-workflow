// Zero-dependency public-repository zero-leak and hygiene gate.
// Scans tracked repository files for hardcoded local OS user paths, private keys,
// common credential prefixes, private cloud tunnel/sandbox domains, and committed .env files.

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SECRET_RULES = Object.freeze([
  {
    id: 'local-windows-user-path',
    pattern: new RegExp('[A-Za-z]:\\\\' + 'Users\\\\[A-Za-z0-9._-]+', 'g'),
    message: 'Hardcoded Windows user home path detected',
  },
  {
    id: 'local-macos-user-path',
    pattern: new RegExp('(?<![A-Za-z0-9._-])/' + 'Users/[A-Za-z0-9._-]+/', 'g'),
    message: 'Hardcoded macOS user home path detected',
  },
  {
    id: 'local-linux-home-path',
    pattern: new RegExp('(?<![A-Za-z0-9._-])/' + 'home/[A-Za-z0-9._-]+/', 'g'),
    message: 'Hardcoded Linux user home path detected',
  },
  {
    id: 'private-key-pem',
    pattern: new RegExp('-----BEGIN ' + '(?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----', 'g'),
    message: 'PEM private key block detected',
  },
  {
    id: 'github-token',
    pattern: new RegExp('\\b(?:' + 'ghp' + '_[A-Za-z0-9]{30,}|' + 'github_pat' + '_[A-Za-z0-9_]{30,})\\b', 'g'),
    message: 'GitHub personal access token pattern detected',
  },
  {
    id: 'aws-access-key',
    pattern: new RegExp('\\b' + 'AKIA' + '[0-9A-Z]{16}\\b', 'g'),
    message: 'AWS access key ID pattern detected',
  },
  {
    id: 'slack-token',
    pattern: new RegExp('\\b' + 'xox' + '[baprs]-[0-9A-Za-z-]{10,}\\b', 'g'),
    message: 'Slack token pattern detected',
  },
  {
    id: 'provider-secret-key',
    pattern: new RegExp('\\b' + 'sk-' + '(?:proj-|ant-|live_)?[A-Za-z0-9_-]{20,}\\b', 'g'),
    message: 'Secret API key pattern detected',
  },
  {
    id: 'private-worker-endpoint',
    pattern: new RegExp('[a-z0-9-]+\\.' + 'workers' + '\\.dev\\b', 'gi'),
    message: 'Cloudflare Workers sandbox endpoint detected',
  },
  {
    id: 'private-supabase-endpoint',
    pattern: new RegExp('[a-z0-9-]+\\.' + 'supabase' + '\\.co\\b', 'gi'),
    message: 'Hosted Supabase project endpoint detected',
  },
  {
    id: 'ephemeral-tunnel-endpoint',
    pattern: new RegExp('[a-z0-9-]+\\.(?:' + 'ngrok' + '\\.io|' + 'ngrok-free' + '\\.app|' + 'trycloudflare' + '\\.com)\\b', 'gi'),
    message: 'Ephemeral tunnel endpoint detected',
  },
]);

const FORBIDDEN_FILE_PATTERNS = Object.freeze([
  {
    id: 'committed-env-file',
    test: relPath => {
      const base = relPath.split('/').at(-1) ?? '';
      return base === '.env' || (base.startsWith('.env.') && !['.env.example', '.env.sample', '.env.template'].includes(base));
    },
    message: 'Committed .env file detected',
  },
  {
    id: 'committed-key-file',
    test: relPath => /\.(?:pem|key|p12|pfx)$/i.test(relPath),
    message: 'Committed private key or certificate bundle file detected',
  },
]);

export function scanTextForLeaks(text, filePath = '<memory>') {
  const findings = [];
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    for (const rule of SECRET_RULES) {
      rule.pattern.lastIndex = 0;
      if (rule.pattern.test(line)) {
        findings.push({
          file: filePath,
          line: idx + 1,
          rule: rule.id,
          message: rule.message,
        });
      }
    }
  }
  return findings;
}

function listTrackedFiles(repoRoot) {
  try {
    const raw = execFileSync('git', ['-C', repoRoot, 'ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
      encoding: 'utf8',
      timeout: 5000,
    });
    return [...new Set(raw.split('\0').filter(Boolean))].sort();
  } catch {
    const files = [];
    const walk = dir => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === '.workflow') continue;
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.isFile()) files.push(relative(repoRoot, full).replace(/\\/g, '/'));
      }
    };
    walk(repoRoot);
    return files.sort();
  }
}

export function runPublicHygieneCheck(repoRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))) {
  const files = listTrackedFiles(repoRoot);
  const findings = [];

  for (const relPath of files) {
    for (const rule of FORBIDDEN_FILE_PATTERNS) {
      if (rule.test(relPath)) {
        findings.push({ file: relPath, line: 0, rule: rule.id, message: rule.message });
      }
    }
    const fullPath = join(repoRoot, relPath);
    if (!existsSync(fullPath)) continue;
    const stats = statSync(fullPath);
    if (!stats.isFile() || stats.size > 2_000_000) continue;
    const bytes = readFileSync(fullPath);
    if (bytes.includes(0)) continue; // skip binary blobs
    const text = bytes.toString('utf8');
    findings.push(...scanTextForLeaks(text, relPath));
  }

  const pkgPath = join(repoRoot, 'package.json');
  const licensePath = join(repoRoot, 'LICENSE');
  if (!existsSync(licensePath)) {
    findings.push({ file: 'LICENSE', line: 0, rule: 'missing-license', message: 'Missing LICENSE file' });
  }
  if (existsSync(pkgPath)) {
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    if (pkg.license !== 'MIT') {
      findings.push({ file: 'package.json', line: 0, rule: 'license-metadata-mismatch', message: 'package.json license must be MIT' });
    }
  }

  return {
    ok: findings.length === 0,
    filesScanned: files.length,
    findings,
  };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const result = runPublicHygieneCheck();
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
}
