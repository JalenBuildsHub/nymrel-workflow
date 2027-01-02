# Security Policy

## Scope & Prototype Boundary

`nymrel-workflow` is a **public, zero-dependency, offline protocol prototype** using synthetic fixtures only.

- Never place API keys, bearer tokens, private signing keys, customer data, or proprietary source code into packets, fixtures, benchmarks, or pull requests.
- Never treat an exported workflow packet, team lesson, OFS benchmark receipt, or offline Merkle bundle as live execution or publication authority.
- Production usage requires externally anchored trust roots, authenticated provider adapters, transactional compare-and-swap persistence, and provider-side idempotency controls.

## Automated Public-Repository Hygiene Gate

CI enforces `npm run check:hygiene` (`scripts/public-hygiene-check.mjs`) on every push and pull request to fail closed on:

- Hardcoded local OS user home paths (Windows, macOS, and Linux personal home directories)
- Committed private keys (`.pem`, `.key`, PEM blocks) or `.env` files
- Common token and credential prefixes
- Ephemeral tunnel or private cloud sandbox hostnames

## Reporting a Vulnerability

If you discover a security bug in validation, canonicalization, cryptographic proof verification, or fail-closed boundary enforcement, please report it privately via GitHub Security Advisories on this repository rather than opening a public issue with an exploit payload. Include reproduction steps and the affected module path.
