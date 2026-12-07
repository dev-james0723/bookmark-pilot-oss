# Contributing to Bookmark Pilot

Thank you for your interest in contributing to Bookmark Pilot Open Source Edition.

## Local Development

```bash
./scripts/install.sh --install
npm run verify
```

## Contribution Guidelines

1. **Preserve Feature Parity & Local-First Operation**: Changes must keep standalone local mode (`BOOKMARK_PILOT_AUTH_MODE=local`, `BOOKMARK_AI_PROVIDER=none`) working without requiring paid APIs or social accounts.
2. **Security & Privacy**:
   - Never commit secrets, personal bookmarks, private vault paths, or real account tokens.
   - Maintain strict tenant isolation and untrusted-data framing for all social/imported content.
3. **Truthful Capabilities**: Never fabricate provider capabilities, simulate sync receipts, or bypass provider authentication challenges.
4. **Tests**: Include unit and regression tests under `tests/` and verify `npm run verify` passes before opening a PR.
5. **Licensing**: Contributions are submitted under the repository's Apache-2.0 license.
