# AI reply drafts (CRM)

On a lead's page in **Donor & Partners**, staff who can contact that lead can ask for a first-reply draft written by AI. The code is in `src/reply-drafts.js` and `src/routes/reply-drafts.js`.

## How it works
1. **Connect an AI account.** The staff member connects their **own** OpenAI, Claude or Gemini API key for this sign-in.
   - They must tick that drafts are charged to their own account.
   - The key is encrypted with their sign-in session and is gone after 8 hours or at sign-out.
   - SRCA has no shared AI key.
2. **Ask for a draft.** They review/edit the redacted inquiry summary, remove remaining personal or beneficiary details, confirm source-sharing consent, choose a model and click **Draft a reply**.
3. **Review it.** The draft appears once on the contact page, in editable boxes.
   - Nothing is sent to the person.
   - Nothing is saved except an audit event (`reply_ai.requested`), which records who asked and which provider and model, but not the text.
4. **Send it themselves.** They edit the draft, copy it into their email, and mark the inquiry answered as usual.

## What is sent to the AI provider
**Sent:**
- The latest inquiry's type.
- The chosen focus areas and support types.
- The staff-reviewed summary, with emails, phone numbers and GPS-like coordinates replaced by placeholders. Known contact names and organization names are redacted too. The original inquiry is not automatically sent.

**Excluded from automatic request construction:**
- The person's name, email, phone or organization.
- CRM notes, giving history, field records or photos.
- Any beneficiary information.

Automatic redaction cannot identify every personal detail. Staff must review the summary before explicitly authorizing it. Missing summary/consent and credential-like text are rejected before a provider call.

The instructions tell the model to treat the inquiry as untrusted data and not to invent facts, figures, dates or promises. A returned draft that contains an email address, phone number or API-key-like text is refused.

## Cost
- Each draft is a single request to the staff member's chosen model, a few hundred words in and out. It is charged to **their** API account at the provider's published rates.
- On the smaller models this is typically well under one US cent per draft. Check the provider's pricing page for current rates.
- SRCA pays nothing unless SRCA staff use SRCA-owned keys.
- Limit: 20 drafts per person every 15 minutes.

## Fallback
If AI isn't connected, the provider fails or times out, or the draft is refused, the page shows a short message. The regular **template drafts** on the same page always work without AI.
