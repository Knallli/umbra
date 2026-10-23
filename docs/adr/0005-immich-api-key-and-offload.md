# 0005: Immich API key auth and verified offload

## Status
Accepted

## Context
Umbra backs up to the user's own Immich server. Immich's OAuth support only federates its own web login through an external identity provider; it is not an authorization server for third-party clients. API keys are the supported mechanism for third-party apps: they are created in the user's account, can be scoped to specific permissions, and need no redirect flow. Freeing local storage by deleting originals is irreversible if the upload was incomplete or corrupt.

## Decision
- Authenticate with an Immich API key (header `x-api-key`), stored in `expo-secure-store` (`immich.apiKey`), with the minimal permissions listed in CONTRACTS.md section 5.
- Upload originals on import and edits on save; send `x-immich-checksum` (SHA-1) so duplicates are detected server-side.
- "Offload originals" deletes the local original only after `GET /api/assets/{id}` returns a `checksum` equal to the local SHA-1. Originals can be rehydrated from the server on demand.

## Consequences
- Setup is two fields (URL, key); no browser flow, works with any self-hosted URL.
- The user must create the key with the right scopes; the app reports missing permissions on first failure.
- Offload is safe against partial uploads but depends on server availability for rehydration; the setting is opt-in and off by default.
- Endpoint shapes can change between Immich versions; check `GET /api/server/version` at runtime.
