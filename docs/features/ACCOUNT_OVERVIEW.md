# X-Center ID AccountOverview

The top of Settings uses the X-Center ID SDK's Web Component and SwiftUI view. The SDK sources are pinned to 146c4fd9d49f18f8a15b114dcffe78e49038d7c7. The web copy loads its shadow stylesheet from the same origin to preserve Harmony's Content Security Policy. The SwiftUI copy accepts authenticated photo bytes. Both retain the provider's account-management links.

Harmony requests `openid profile app_data offline_access` at sign-in. UserInfo supplies the username, given name, surname, picture and positive verification badges after subject verification. The picture is an optional protected resource fetched by the account backend from the issuer with the user's token. Harmony serves it only to that user's authenticated product session and forbids caching. Profile fields and session credentials are excluded from sync records. Granting access to global Files is a separate consent step.

Use **Settings → Manage account & data → Syncing options**. Appearance settings are shared between web and native. The web library copy contains tracks, playlists and lyrics. The SwiftUI library copy uses the existing native metadata export format. Library restore merges missing records and preserves local entries. The web and native library record formats are separate. Sync writes use private X-Center ID app records with revision checks. Use a track's Files action to save an individual audio file to the global Files root. Device libraries remain usable offline, and audio is uploaded only after the user selects the Files action.

## Full library backup (development)

The follow-up adds a full-backup action in Syncing options. It uses the delegated private app container for media and a versioned manifest. Transfers use bounded chunks and restore verifies SHA-256 before using media. The file IDs and checksums are in the private manifest. Global Files uses a separate consent-bound chunk upload. Web and native snapshots use separate formats. Full backups are explicit user actions and the offline library remains intact. Complete transfer, restore and live verification are pending.
