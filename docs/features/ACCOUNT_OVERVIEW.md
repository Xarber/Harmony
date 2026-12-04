# X-Center ID AccountOverview

The top of Settings uses the X-Center ID SDK's Web Component and SwiftUI view. The SDK sources are pinned to 146c4fd9d49f18f8a15b114dcffe78e49038d7c7. The web copy loads its shadow stylesheet from the same origin to preserve Harmony's Content Security Policy. The SwiftUI copy accepts authenticated photo bytes. Both retain the provider's account-management links.

Harmony requests `openid profile app_data offline_access` at sign-in. UserInfo supplies the username, given name, surname, picture and positive verification badges after subject verification. The picture is an optional protected resource fetched by the account backend from the issuer with the user's token. Harmony serves it only to that user's authenticated product session and forbids caching. Profile fields and session credentials are excluded from sync records. Granting access to global Files is a separate consent step.

Use **Settings → Manage account & data → Syncing options**. Appearance settings are shared between web and native. The web library copy contains tracks, playlists and lyrics. The SwiftUI library copy uses the existing native metadata export format. Library restore merges missing records and preserves local entries. The web and native library record formats are separate. Sync writes use private X-Center ID app records with revision checks. Use a track's Files action to save an individual audio file to the global Files root. Device libraries remain usable offline, and audio is uploaded only after the user selects the Files action.

## Full library backup

Choose **Back up all library data** to save an explicit snapshot to Harmony’s private X-Center ID app container. Web includes available audio, tracks, playlists, lyrics, ideas, appearance and playback state. SwiftUI also includes available artwork. The snapshot is published after all referenced uploads commit. Media already in the container is reused by SHA-256. Restore checks file size and digest, adds missing library data and preserves existing entries. Retrying after a partial restore skips files already present. Snapshot formats are platform-specific.

Global Files remains a separate action with its own permission. Both private backups and Global Files send bounded chunks directly through the Harmony account service to X-Center ID. The service does not maintain a separate cloud library. Local libraries remain available offline. Backups exclude account credentials and sample libraries.
