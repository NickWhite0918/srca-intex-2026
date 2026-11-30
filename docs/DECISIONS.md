# Team decisions · 2026-11-30

Nick chose a new private GitHub repository and a single connected application using the team's JavaScript/Express/AWS experience. The foundation uses Node 24, Express, EJS, PostgreSQL/Knex and plain browser JavaScript. A common service layer keeps HTML and field API behavior consistent. Review stack changes as team decisions rather than letting each AI choose a separate framework.

| Area | Choice and reason | Alternative / reason deferred |
|---|---|---|
| Staff CRM | Build a small shared-data CRM for course workflow, ownership and approval | Hosted CRM adds subscription, integration, data-export and permissions work; compare actual volume before client handoff |
| Public content | EJS shells now, small staff-managed content module next | WordPress/headless CMS buys editorial tooling but adds another service and authentication model |
| Offline field capture | Browser PWA + IndexedDB + idempotent Express API | KoboToolbox/ODK buy mature offline forms; evaluate consent, custom review, cost and client support before deciding whether a custom PWA is maintainable |
| Auth | Scrypt + TOTP foundation | Cognito buys account recovery and managed identity, with integration effort; do not silently swap identity systems |
| Hosting | EB + RDS to satisfy explicit course requirements | Supabase/Vercel do not meet the stated AWS hosting/database requirements |
| Email / AI | Provider integration deferred, no automatic sending | Buy provider delivery/model capability; build human review, audit and evaluation around it rather than custom mail/model infrastructure |

These are initial engineering tradeoffs, not a completed procurement analysis. Before handoff compare monthly cost, client skills, connectivity, lock-in, accessibility, backups, support and export for shortlisted products. Avoid paid accounts until the team approves the provider and budget.
