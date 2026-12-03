# Live staff workflow checks

Environment: https://srca.3-06.is404.net, Chrome desktop, authenticated admin. The deployed commit was not independently identified during this session.

| Action | Observed result |
| --- | --- |
| Open Review from Overview | Review loaded. Twelve pending entries and one rejected synthetic deployment check were visible. |
| Open Site content, Team, and Guide & settings | All three pages loaded. The guide included field review, publication, and database recovery sections. |
| Open Donor & Partners and select Export CSV | Chrome reported a download. File contents and viewer restrictions were not verified in this run. |
| Visit public impact map and select Businesses (previous session) | The business filter activated. Zero approved sites were available for a populated marker check. |

Pending: independent staff publication, approval and export walkthrough; populated map details and consent withdrawal; real participant observations; physical Android offline capture and sync. The live review records belong to other staff. No pending entry was approved as part of these checks.

## Android emulation and field form fix

Jackson recorded a Chrome desktop and Android emulation run against a fresh test database on Dec 1. The app reopened offline with all ten queued photo reports still present. After reconnecting and recovering from an interrupted upload, admin showed exactly ten entries and ten photos with the expected metrics. A second sync produced no duplicates. Reports missing location or consent were blocked. [Ten-photo sync evidence](https://trello.com/c/E0rYXtuK/26-release-qa-prove-ten-offline-photo-reports-sync-exactly-once)

The initial offline reopen put the form in read-only mode. The team retested offline entry after the fix in merged PR #28. Physical Android installation and offline reopening still require device evidence or instructor acceptance of emulation. [Offline reopening evidence](https://trello.com/c/iY9HJ90J/19-release-qa-verify-android-pwa-installation-and-offline-reopening) · [PR #28](https://github.com/NickWhite0918/srca-intex-2026/pull/28)
