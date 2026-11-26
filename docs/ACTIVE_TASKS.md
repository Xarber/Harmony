# Harmony active tasks

Order follows the request to check builds, fix any defects and apply the new UADS.

| ID | Priority | Task | State | Evidence and next action |
| --- | --- | --- | --- | --- |
| H-01 | High | Check existing Apple and web builds and repair failures | Verified | Run 43592619392 at `c0d570f`. All five jobs passed. Native checksums and Mach-O platforms were verified. Simulator and physical-device launch checks remain separate. |
| H-02 | High | Integrate UADS governance, validation and CI | Implemented | Manifest validates and local source checks passed. Confirm the remote quality run after workflow registration. |
| H-03 | High | Reconcile applicable product gaps | Queued | Prioritize onboarding, current screenshots, isolated sample data and landing install controls. Native distribution remains authorization-gated. |
| H-04 | High | Recheck X-Center production reachability | Blocked | HTTPS did not connect and the appliance SSH path timed out on 15 November. Verify ingress and appliance reachability before attempting recovery. |
| H-05 | High | Integrate X-Center ID for settings sync, records, and saving downloaded files to the account’s global files folder | Queued | Preserve local use and existing data. Read the X-Center ID capability and session references, confirm Harmony’s exact registration, then map the sync records and explicit file-save action to the supported permissions. Existing work remains ahead of this request. |

## Usage checkpoint — 26 November 2026

Paused new work under UADS §0. The five-hour window had 55% remaining and resets at 09:58 CET on 26 November. The weekly window had 50% remaining and resets at 15:33 CET on 2 December, approximately 154 hours away. The applicable minimum was 55%, and no reset was available.

Resume by reconciling H-02 against the completed UADS quality run 43732772209, then continue H-03 and revisit H-04. H-05 awaits capability, registration, consent, implementation, and runtime verification. Keep this checkpoint local until the §8 build gate permits a push to testing, which triggers a production web export.
