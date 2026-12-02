# Personal AI accounts in edit mode

The instructions below describe **wording mode**. The new **Code, design & features** section can propose application code in GitHub and, after explicit approval by an edit-mode user, deploy through AWS. It needs separate owner integration setup and has broader access/cost limits: see [SITE-CHANGES.md](SITE-CHANGES.md). Wording mode retains its existing record, publication and Admin-interface restrictions.

Editors can open **Ask AI** in edit mode, choose OpenAI, Claude or Gemini, and connect their own API key. This is API access, not chat-subscription login. Each request can charge that editor's provider account, including retries they choose to send. SRCA supplies no fallback project key. Subscription-included credits and provider free tiers depend on the editor's account and billing settings.

## Demo path

1. Sign in with MFA, enable Edit text, and select a heading or other registered wording.
2. Open Ask AI. Choose a provider/model; expand Connect or disconnect your account.
3. Follow Get an API key to the provider. Enter your own key privately and accept the billing notice. Saving a connection does not make a provider call or verify its balance/model access.
4. Ask for a change, for example “Make this shorter and more welcoming.” Only the selected registered field and this chat are submitted. Save or cancel any manual changes first.
5. Review Before and Suggested wording. Edit the suggestion if wanted, then Apply to draft. Visitors still see the published version. Use the existing Draft & history/review controls to publish with your normal permissions.
6. Disconnect when finished. Connections last for this staff session only, at most eight hours. Logout destroys the session; other sign-ins are separate. To disable a key everywhere, revoke it at its provider.

On phones the panel fills the screen. Close it to select another text field, then reopen. New chat, provider/model changes and a different selection clear the current conversation/suggestion. Chats and unapplied suggestions live only in the page and are lost on navigation/refresh; applied drafts retain normal revision history.

## Scope and permissions

- `content.edit` and enabled edit mode are required on every endpoint. Viewer and read-only role preview sessions cannot connect or request. Existing Admin-only interface wording remains Admin-only. AI does not grant page or record access.
- AI proposes one descriptive wording field at a time. Contact-team details, explicit email/amount fields and registered identity/factual-value fields are excluded. No CRM, staff, donation, note, consent record, GPS, HTML page dump or secret is discovered or attached. Obvious email/phone/coordinate/key patterns in the selected text, chat or returned result are rejected; this is a best-effort screen, not a guarantee of identifying all private information. Editors must not paste private data.
- AI cannot run code, change layout, modify permissions, read the database, contact leads or publish. Returned text is schema/length validated and rendered as plain text. Apply calls the same version-checked `/api/content/inline` draft service as manual editing.
- The server checks access again after the provider responds and rejects stale source versions. A failed apply preserves suggested wording on the page; the existing editing status explains the failure. Copy it before navigation.

## Keys, billing and limits

The password input is cleared after submission. Keys never enter localStorage/sessionStorage, HTML, audit payloads or URLs. The server stores AES-256-GCM ciphertext in the existing PostgreSQL session, using a purpose-derived key from the existing encryption secret and binding the payload to staff ID/provider. There is no new credential table, migration, package, shared provider key or AWS secret. Session ciphertext is part of the existing session store/its normal backup retention. No recovery UI exposes keys.

The app allows **20 provider attempts per staff member per 15 minutes**, shared across sessions/providers, and at most **4,096 output tokens per call**. Context is one field, a 1,500-character request and at most six bounded chat messages. Calls time out after 45 seconds and are never automatically retried. Redirects, arbitrary endpoints and arbitrary models are forbidden. Provider timeouts/errors can still incur charges. These are request/context limits, **not a dollar budget**. Set provider-side spending limits and disable auto-reload if unwanted; an API account may fall back from included credits to purchased credits according to its own settings.

Provider-specific privacy/retention terms apply. OpenAI requests use `store:false`; this does not itself promise zero provider retention. Gemini free-tier content may be used to improve Google's products. Use appropriate provider/account settings and approved non-private wording. All chat/request logs in the UI are page-local; SRCA audit events retain only actor, provider/model and action, not prompts, replies or keys.

## Maintenance and provider contracts

`src/editor-ai.js` contains the fixed provider/model catalog, session credential helpers, input/output limits and native fetch adapters. `src/routes/editor-ai.js` owns permissions, CSRF-protected connections, shared database rate limits, minimal audits and post-response authorization. `public/edit-mode.js` contains the nonmodal desktop/full-screen phone panel and draft application. Existing session/CSRF/publishing services remain authoritative.

Current catalog: OpenAI GPT-5.4 mini/GPT-6.2 Sol; Claude Haiku 5.5/Sonnet 5.5; Gemini 3.8 Flash. Availability depends on the API account. Update the explicit catalog and adapter tests when models retire; do not silently switch providers/models or bill a shared fallback account. A new provider requires a fixed HTTPS endpoint and reviewed native schema/credential handling, not a user-supplied base URL.

Official contracts checked December 2, 2026: [OpenAI Responses](https://developers.openai.com/api/reference/resources/responses/methods/create), [Claude structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs), [Gemini structured outputs](https://ai.google.dev/gemini-api/docs/structured-output). OpenAI uses Responses JSON schema, Claude uses Messages `output_config.format`, and Gemini uses generateContent `generationConfig.responseJsonSchema`. The server validates every returned result independently of the provider's schema guarantee.

## Subscription connections and delivery status

Nick authorized personal paid API accounts. This pass implements those connections; it does not enroll SRCA in any provider program. Embedded ChatGPT subscription sharing for this remotely hosted site still requires eligibility/partner access: [OpenAI overview](https://developers.openai.com/siwc/token-sharing-open-source). Claude [Linked billing](https://support.claude.com/en/articles/18467148-use-your-claude-platform-account-in-a-third-party-app) is separate API billing and cannot use subscription-included API credits; eligible [included credits](https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers) can cover direct API-key calls. No unsupported chat-login token reuse is implemented.

All automated provider calls use mocks, never paid accounts. Unit/API checks exercise adapter requests, malformed/errors/refusals, key encryption/expiry/isolation, access/CSRF, private inputs, version conflicts, draft-only changes and request limits. Signed-in desktop/iPhone WebKit flows cover the panel, connection, preview, edited draft, refresh/public isolation, errors, switching and disconnect. A real request from each provider with the editor's own key, current model entitlement and billing remains acceptance work; no physical-phone or new accessibility score is claimed. No production rollout is implied by passing local checks.

## Troubleshooting provider errors

Connected means the key is saved for this sign-in; it does not confirm provider credit or model access. Sanitized errors now distinguish rejected keys, billing quota, model access, rate limits, request-format problems, incomplete results and suggestions exceeding a field's character limit. The global API handler exposes only errors constructed by the AI module on the suggestion route; unexpected errors remain generic. Raw provider messages, keys and account details are never returned. Nick's first reported OpenAI/GPT-5.4 mini failure displayed the old generic error; its underlying cause has not yet been established. Ten focused checks pass, including actual HTTP-response tests for safe billing/length messages and suppression of unexpected private errors. No paid provider request was made for this fix.
