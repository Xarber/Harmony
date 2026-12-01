# X-Center ID account integration

The optional web integration uses X-Center ID as its sole account authority. Harmony creates short-lived session handles for the verified issuer subject and keeps issuer tokens in server memory. Local playback and IndexedDB remain available without an account. Process restarts require sign-in again. iOS and macOS client integration is pending.

The confidential callback is `https://harmony.xcenter.it/api/account/callback`. The Node 24 backend uses Authorization Code with S256 PKCE, state and nonce, X-Center discovery, ID-token signature checks, and live UserInfo. It listens on loopback port 8788 behind the Harmony TLS virtual host. Supply `HARMONY_XID_CLIENT_ID` and `HARMONY_XID_CLIENT_SECRET` through protected backend configuration. The public export enables the UI only for an explicitly configured `HARMONY_ACCOUNT_ENABLED=1`.

Settings can explicitly save or read appearance preferences with `app_data`. Library records can be saved as a metadata snapshot and retrieved as a local JSON export. Applying or merging a snapshot into a second library is pending. Writes use provider revisions and private visibility. Files consent is separate. Each audio upload is explicit and lands in the account Files root. The web action is limited to 10 MB and respects provider quotas and revocations.

The protected assets are issuer credentials, audio and library metadata. Browser writes require the exact HTTPS Origin, the session cookie is host-only and HttpOnly, and the callback consumes its browser-bound transaction. The Files action requests the provider's broader write scope, while Harmony exposes only upload. Untrusted text renders as text, and the backend sends requests only to fixed issuer endpoints. Residual risks include same-origin script compromise and duplicate uploads after a user retries an ambiguous network failure.

Local backend tests exercise state and replay, cross-origin rejection, identity binding during permission changes, private revisions, file permissions and logout with an isolated provider adapter. Registration and live end-user sign-in, sync and upload still require direct verification before production activation. Deployment and packaging follow the UADS build gate.

The issuer displays **Stay signed in** through `offline_access` and `prompt=consent`. If granted, Harmony renews on account requests near access-token expiry and serializes refreshes per session. Failed refreshes end the session. The refresh token stays in backend memory, so a backend restart still requires sign-in.
