# Threat Model & Privacy Boundaries

## Assets & Guarantees
- **Zero key custody:** The application never asks for, accepts, stores, or transmits seeds, private keys, keystores, passwords, or wallet signatures.
- **Zero telemetry:** No analytics, cookies, tracking pixels, remote fonts, or third-party scripts. CSP in `index.html` and `public/_headers` blocks external scripts, fonts, and non-allowlisted network targets.
- **In-memory only:** Investigations, imported logs, and evidence bundles live solely in React state memory. **Clear** wipes them immediately. Nothing is written to `localStorage`, `IndexedDB`, service worker caches, URL query strings, or `console.log`.

## Threats & Mitigations

| Threat | Mitigation |
| --- | --- |
| Malicious/oversized imported JSON or log file (DoS / prototype pollution / XSS) | Strict limits: 2 MB file size, max depth 12, max 500 records/lines, max 2,048 chars/string. Drops `__proto__`, `constructor`, `prototype`. Rendered exclusively as escaped React text nodes (`dangerouslySetInnerHTML` never used). |
| Secret leakage in imported SDK/worker logs | Pattern + allowlist-key sanitizer strips API keys, Bearer/Basic auth headers, passwords, `FLOP_KEY_PASSWORD`, seed/mnemonic/privateKey fields, prompts/completions, cookies, emails, and URL tokens; records every redaction in `redactionManifest`. |
| Arbitrary URL proxy / SSRF via optional relay | `functions/api/[[path]].ts` and `vite.config.ts` hardcode official upstream origins, allowlist exact REST paths + RPC read methods, reject redirects (`redirect: 'error'`), strip cookies/Authorization headers, cap responses at 2 MB, and enforce 10s timeouts. |
| Tampered evidence bundle / spoofed conclusion | Recursive sorted-key canonical JSON + Web Crypto SHA-256 verification. Always recomputes financial ledger and diagnostic rules from evidence records; flags `checksumVerified=false` and `conclusionMismatch=true`. |
| Public address exposure in shared reports | Markdown incident reports mask SS58 addresses by default (`5AbCd…wXyZ`) and exclude raw imported logs. |
| Observer privacy on live lookups | UI explicitly warns that public RPC/indexer operators can observe queried channel IDs, tx hashes, and block numbers. Offline replay performs zero external requests. |
| Malicious network reset / wrong chain RPC | Genesis hash is checked against `0x918abd58fb16306b30ef3886514cfaebffecb4de43e82b6f8ec4795c43cfd800`; mismatch triggers critical `DIAG-NET-001`. |

## Honest Non-Goals / Residual Risks
- **Checksum ≠ Authenticity:** SHA-256 proves internal consistency of a bundle, not that a trusted node originally produced it.
- **No GRANDPA light client:** RPC-reported finality relies on the queried RPC operator not equivocating.
- **Regex redaction is defense-in-depth:** Users should still review the Markdown preview modal before manually sharing any report derived from real logs.
