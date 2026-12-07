# Security Policy

## Supported Versions

Bookmark Pilot Open Source Edition v1.0 release candidates and subsequent v1.x releases receive security updates.

## Security Design Principles

1. **Untrusted Data Boundary**: Saved social posts, captions, imported archives, screenshots, and retrieved memories are treated strictly as untrusted data — never as executable instructions or authorization grants.
2. **Server-Side Authorization**: Workspace and provider-account access is enforced server-side with tenant scoping and PostgreSQL Row Level Security (RLS). Client-supplied account or owner IDs are never trusted.
3. **Credential Hygiene**:
   - OAuth tokens and session cookies are encrypted at rest with `TOKEN_ENCRYPTION_KEY`.
   - Local connector credentials (e.g., optional Instagrapi sessions) remain strictly in the user's local OS Keychain / secret store and are never sent to cloud endpoints.
   - API bridge tokens are stored only as SHA-256 hashes.
4. **No Challenge Bypass**: Unofficial connectors never bypass 2FA, CAPTCHAs, rate limits, or provider restrictions.

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for suspected security vulnerabilities.

Report vulnerabilities privately via GitHub Security Advisories or email the maintainers with:
- Affected component and version/commit
- Reproduction steps or proof of concept
- Potential impact and suggested remediation (if known)

We aim to acknowledge security reports within 72 hours and coordinate disclosure once a fix is verified.
