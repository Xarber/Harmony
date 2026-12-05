# Harmony active tasks

Order follows the request to check builds, fix any defects and apply the new UADS.

| ID | Priority | Task | State | Evidence and next action |
| --- | --- | --- | --- | --- |
| H-01 | High | Check existing Apple and web builds and repair failures | Verified | Run 43592619392 at `c0d570f`. All five jobs passed. Native checksums and Mach-O platforms were verified. Simulator and physical-device launch checks remain separate. |
| H-02 | High | Integrate UADS governance, validation and CI | Verified | Prior local checks and GitHub Actions run 43732772209 passed. New requirements remain tracked separately. |
| H-03 | High | Reconcile applicable product gaps | In Progress | Landing installation, replayable web and SwiftUI tours, web sample workspace and shared release history are implemented. Six authentic web screenshots and live Chromium tests passed. Deployed 8b8ce7d also preserves the tour state of existing libraries. Native screenshots, sample UI, developer release notes and web update announcements remain open. |
| H-04 | High | Recheck X-Center production reachability | Verified | Public HTTPS health responded on 30 November. The previous timeout’s cause was not established. |
| H-05 | High | Integrate X-Center ID for settings sync, records, and saving downloaded files to the account’s global files folder | In Progress | Sole account provider, exact callback, proof-bound native handoff and web record merge are implemented. Backend 6cbbbb1 is live with d03963a retained for rollback. Public signed-out consent, pending and cancel checks passed. Live consent offered Stay signed in. Callback exposed a bad saved credential, which was corrected and verified at the issuer without rotating. An authenticated retry is pending because the Mac locked. Leave the production web account switch off pending this verification. |

## Usage checkpoint — 26 November 2026

Paused new work under UADS §0. The five-hour window had 55% remaining and resets at 09:58 CET on 26 November. The weekly window had 50% remaining and resets at 15:33 CET on 2 December, approximately 154 hours away. The applicable minimum was 55%, and no reset was available.

Resume by reconciling H-02 against the completed UADS quality run 43732772209, then continue H-03 and revisit H-04. H-05 awaits capability, registration, consent, implementation, and runtime verification. Keep this checkpoint local until the §8 build gate permits a push to testing, which triggers a production web export.

The 30 November request clarified that H-05 owns the backend at `harmony.xcenter.it` and uses `/api/account/callback`. H-03 and H-05 progressed in the same batch to prepare the existing web shell for account settings and install entry. No application build was started because independent implementation remains under §8.

## Usage checkpoint — 30 November 2026

UADS §0 pauses new work at 8% remaining in the five-hour window, resetting at 22:30 CET on 30 November. Weekly usage is 28% remaining and resets at 12:07 CET on 3 December. Local commits 5fb2940, d787785 and 0a2f08f carry the account service, deployment unit and PWA install test. Backend integration test, eight web tests, dependency audit and manifest validation passed. The HTTPS health probe passed. The live login and permissions are unverified.

Resume by confirming the registered callback and adding proof-bound native pickup for the existing SwiftUI clients, then implement safe record merge and continue the earlier onboarding, screenshot, and release-note work. Reconcile §8 before the next production export or push. The configured testing push triggers an application build, so these commits are preserved locally.

## 1 December deployment and usage checkpoint

H-05 remains In Progress. Backend commit d03963a deployed on the X-Center appliance using the existing Node 24 container image. Nginx validated and the first probe returned 404 during reload. A subsequent probe and public HTTPS checks passed. The unsigned session endpoint returns signedIn false, protected sync returns 401, and a callback without state returns to the app. A cookie-aware request reached the issuer sign-in page with the exact callback, S256 and offline_access. Account consent, exchange, authenticated sync and Files still need a signed-in test. Production web export still serves 588e8ec.

Paused under UADS §0 with 8% remaining in the five-hour window, resetting at 03:14 CET on 2 December. The weekly window was ignored as requested. Resume by running the authorized signed-in smoke test for the callback and permissions, then finish the missing native and record-merge implementation and reconcile the §8 gate before building, pushing and switching the public web export.

2 December: public account endpoint rechecked. H-05 web metadata merge implemented with an isolated merge test. Native browser pickup and authenticated production verification remain open. Next add the proof-bound native endpoints and SwiftUI account UI, then stage the web export under §8 and test through X-Center ID.

The independent account and onboarding implementation batch is committed through 13b42e5. Under UADS §8, a QA web export is the smallest prerequisite for real screenshots and playback verification. Stage the resulting production export after screenshots and browser validation. Native simulator and device work depend on a working SDK/device or workflow artifact.

The public PWA is deployed at 4588af4. The staged rollback points to 588e8ec. See [the verification report](reports/2026-12-02-xcenter-and-onboarding.md) for Chromium and macOS results. Native packaging can now be checked via the existing GitHub Actions matrix after the testing push. Real account verification still depends on interactive sign-in.

The public PWA is now 8b8ce7d. Safari applied the update and the production Chromium pass confirmed fresh, unfinished, and existing-user tour behavior. The macOS QA app confirmed tour replay, Back, Skip and opening verified Harmony consent. Build matrix 46829141957 passed all five jobs for ebc7b51. The follow-up build will validate the newer browser handoff and web migration commits independently.

## 4 December AccountOverview

H-05 follow-up. Replace the custom web and native account UI with the provider component, populate the authorized profile and photo, and nest private account copies and global Files controls under Syncing options. Backend integration tests cover normalized names, authenticated photo transport, logout, and denied anonymous access. Next stage the backend, build the production export, and verify the actual provider callback and Settings UI.

## 4 December full account storage checkpoint

H-05: AccountOverview at 040b7c3 is deployed and pushed. Live Safari showed name, username, actual photo, verification badges, account settings and nested Syncing options. Stay signed in was selected at the issuer and the callback returned successfully. Private appearance and library records were created and read successfully. The library was empty at the time of the live test. Global Files consent/upload and full native runtime are still pending.

Full-backup development adds explicit app-container backups for web and SwiftUI, chunked private file transport and global Files uploads, validated media hashes, current metadata, lyrics, playlists, ideas, appearance and playback state. Existing local data is preserved. This implementation is pending targeted regression verification and deployment. Local Swift compile and 21 existing tests, nine web tests, two backend tests and production export validation passed; these did not exercise the complete new transfer or restore paths. Web and native backup formats remain distinct.

Five-hour remaining usage 6%, reset 2026-12-04 18:28:48 CET. Under UADS §0 pause new work. Next: add focused backend file-scope and transfer tests, web full-backup/restore roundtrip tests and native snapshot/media restore tests; guard native QA global Files action; review conflict and interrupted transfer behavior, then build and stage the backend and enabled web export after §8. Verify live full backup and restore using isolated authorized data, then push to testing and check the native matrix. Preserve the already working public AccountOverview.


## Backup verification resumed

Five-hour usage recovered. H-05 predeployment checks now cover private upload scope, rejected stale account binding, protected file downloads, web audio and playlist round trip, and cancellation of an interrupted transfer. Native regression coverage checks audio integrity and idempotent restoration of audio, lyrics, ideas and playback. Stage the backend and account-enabled web export after local checks. Verify production with the already linked account and test only the authorized file scopes.


## Backup deployment evidence

X-Center serves web and backend commit d2e213b. The previous web symlink and stopped account container at 040b7c3 are available for rollback. Safari applied the waiting PWA update, signed into the existing X-Center ID registration and saved and restored an empty-library snapshot through Settings. The actual provider committed the manifest and served it back for checksum verification. Test fixtures cover nonempty audio and repeated playlists in web, and native audio, lyrics, ideas and playback restore. Local checks passed for 22 Swift, ten web and two backend tests. The native matrix is [run 47405709139](https://github.com/Xarber/Harmony/actions/runs/47405709139). Live private audio transfer, native runtime and global Files upload remain unverified. A live global Files test on this account requires authorizing the separate Files permission.

## 5 December native build recovery

Build matrix 47405709139 initially reported failure because GitHub cancelled the macOS and unsigned iOS jobs before assigning a hosted ARM64 runner. Both annotations identify runner capacity constraints. Web, Swift tests and simulator had already succeeded. Retrying only the unsuccessful jobs on the original source revision d2e213b completed successfully on attempt 2. All five jobs passed. Downloaded the three Apple packages, verified each SHA-256 checksum and confirmed the embedded Mach-O platforms (macOS, iOS Simulator and iOS device). Physical device runtime remains unverified. The testing branch's subsequent documentation-only revision e7e0788 also passed UADS quality run 47406027160.
