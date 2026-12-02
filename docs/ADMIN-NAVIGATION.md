# Staff workspace navigation

The admin workspace groups related tools behind section links and server-rendered page tabs. Public navigation and the installable field app are unchanged. Existing URLs continue to work; no schema migration is required.

| Section | Pages/tabs | Existing access checks |
|---|---|---|
| Overview | Scoped metrics and links to permitted sections | Signed-in staff |
| CRM & relationships | Pipeline, All contacts, Donors & partners, Donations | `crm.view`, `donors.view`, `donations.view` independently |
| Field operations | All entries, Pending review, Approved, Rejected, Sync conflicts, Open field app | Entries/app: `field.view`; conflicts: `field.conflicts` |
| Business pitches | Pitches and individual reviews | `pitches.view`; review actions retain `pitches.edit` |
| Site content | Pages, Photos, Businesses, Stories | `content.view`; existing edit/publish checks remain |
| Communications | Message templates, Alert delivery, Lead team Slack | Templates/delivery: Admin; Slack: `crm.contact` |
| Team & access | People, Invitations, Roles & access | Admin only |
| Settings & activity | Connections & defaults, Audit history, Handoff | Admin only |
| Team resources | Project resources / repository guides | `roadmap.view` |

`src/admin-navigation.js` builds a permission-filtered navigation model. An empty section is hidden and its link opens its first permitted page. This supports custom roles and personal exceptions without assuming that a staff member can see every page in a section. Tabs are ordinary links with current-page styling; they work without JavaScript and remain keyboard accessible. CRM board/list links preserve current filters. Field status tabs filter the existing record-scoped query before its existing 200-row limit.

Navigation does not grant access. Route guards, SQL record scope, mutation services, CSRF, Admin protection and role preview remain authoritative and unchanged. No roles, staff assignments or permissions are updated. The Settings and Communications tabs reuse the existing Admin-only communication endpoints, including their validation, version checks and error postbacks. Slack invitation/channel guidance stays restricted to Contact leads permission. Website membership still does not grant Slack membership.

Content and staff lists now render the selected tab rather than every section in one long page. The staff invitation result still appears immediately after creating/replacing a private link. Content detail/edit/history pages keep their existing URLs and highlight the matching content category. Embedded content editors keep their compact layout.

## Demo and checks

1. Sign in as Admin, open CRM & relationships, and switch among Pipeline, All contacts, Donors & partners and Donations.
2. Open Team & access → Invitations to create a private link; use People for account management and Roles & access for permissions.
3. Preview Field worker: only permitted sections/tabs remain, Slack/CRM/staff management remain hidden, and direct restricted URLs still deny access. Exit preview to restore Admin.
4. Open Site content → Photos or Stories. Connections and Slack invitation configuration are in Settings & activity → Connections & defaults; message wording and delivery attempts are in Communications.

Focused automated checks cover preset/single-permission navigation, existing record restrictions, direct URL denials, tab rendering, validation-error tab context, and signed-in Chromium/iPhone WebKit navigation and role preview. Use a dedicated `_test` database with `node --test --test-concurrency=1 test/admin-navigation.test.js test/access.test.js` and `npm run test:admin-browser`. Browser emulation does not replace physical-device acceptance. No database migration or new dependency is needed.
