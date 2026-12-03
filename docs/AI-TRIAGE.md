# AI inquiry triage

**Brief:** "Classify each new inquiry by type, pillar, and likely value, flag spam, and suggest an owner. Staff can override, and overrides are logged to measure accuracy."

**Code:**
- `src/triage.js` holds the model, the suggestion, the staff review and the accuracy figures.
- `src/triage-training.js` holds the training examples.
- `scripts/triage-eval.js` and `scripts/triage-eval-cases.json` run the accuracy test.
- `db/migrations/202612030006_inquiry_triage.js` adds the tables.
- `test/triage.test.js` holds the tests.

## What staff see
- **On each lead page:** an **AI triage suggestion** card for the latest inquiry. It shows:
  - **Type**, with a confidence figure.
  - **Focus area**, with a confidence figure.
  - **Likely value**, with the reasons behind it.
  - **Spam check**, with a score.
  - **Suggested owner**, with the reason for the suggestion.
- **Reviewing a suggestion:** staff who can edit the lead confirm or change each item and click **Save triage decision**.
  - Saving updates the lead's type.
  - It also updates the owner, for people allowed to assign leads. That uses the normal assignment, with its version check and alerts.
- **On the CRM board:** cards are tagged **Possible spam** or **High value**. A staff decision always replaces the suggestion.
- **At `/admin/triage`** (linked from the bottom of Donor & Partners):
  - Live accuracy from staff reviews: how often staff kept each suggestion.
  - The pre-launch test results, including every miss.
  - The 25 most recent overrides.

## How it decides
The service is a **small machine-learning model built into the app**: a naive Bayes text classifier trained on the team's labeled examples. It is not an outside AI service.

| Suggestion | How |
|---|---|
| Type | The text model reads the message, organization, role and university program. That's combined with the type the person picked, using Bayes' rule. The form choice counts as strong but not certain evidence (people pick "Other" or a near miss), so the message can overrule it. |
| Focus area | The text model, combined with the ticked focus areas. One ticked area is good evidence; all three ticked says little. "General" means no single focus. |
| Likely value | A visible points score, shown with its reasons. Points come from the giving range, a grant-making organization, writing for an organization, ongoing or institutional support, and offering funding or in-kind help. Spam is always low. |
| Spam | The text model is trained on genuine inquiries and spam that gets past the hidden honeypot field. It also checks clear signals: two or more links, and typical spam wording. It flags at a score of 70% or more. |
| Owner | The active staff member allowed to contact leads who already looks after the most leads of that type. Ties go to the one with the fewest open leads. A repeat inquiry keeps the lead's existing owner. Spam gets no owner. |

## Brief requirements
- **A person approves anything that goes out.** Triage is internal. Its suggestions never reach anyone outside SRCA and nothing is sent automatically.
- **What it receives:** the inquiry's message, organization, role, university program, giving range, focus areas and support types, all inside SRCA's own server.
- **What leaves the server:** nothing. No inquiry or beneficiary information goes to an outside AI service, and no photos are involved.
- **What is stored:** only the prediction, with its confidence, reasons and the staff decision, never a copy of the message.
- **Monthly cost:** $0. It runs on the existing app server in a few milliseconds per inquiry.
- **If it fails:** it runs inside the inquiry's database transaction, behind a savepoint. If anything goes wrong, the inquiry is still saved, the lead page shows no suggestion card, and staff triage by hand as before. The log records `triage.failed` with an error code only. Because the model is part of the app, there is no outside service that can be down or rate-limited.
- **Overrides are logged.** Each changed field becomes a row in `triage_overrides`: field, suggestion, choice, staff member and time. Saving the decision is audited as `triage.reviewed`, and a type change as `crm.type-changed-by-triage`. Reviewing again replaces the earlier decision, so accuracy reflects the latest one.

## Accuracy test (36 inquiries)
`node scripts/triage-eval.js` runs the model on **36 realistic inquiries** in `scripts/triage-eval-cases.json`.
- The team wrote and labeled them separately from the training examples, so the model has never seen them.
- They include deliberately hard cases: a person who picked "Other" or a near-miss type, all focus areas ticked, a volunteer who chose "Donor", and spam that got past the honeypot.
- Type and focus area are scored on the 31 genuine inquiries, since a spam message's type doesn't matter.
- `test/triage.test.js` fails if accuracy drops below the bar: type 85%, focus area 80%, value 85%, spam 90%, and no false spam alarms.

| Field | First (blind) run | After one fix | Bar in tests |
|---|---|---|---|
| Type | 93.5% (29/31) | 93.5% (29/31) | 85% |
| Focus area | 87.1% (27/31) | 87.1% (27/31) | 80% |
| Likely value | 86.1% (31/36) | **97.2% (35/36)** | 85% |
| Spam | 97.2% (35/36) | 97.2% (35/36) | 90% |

**The one fix:** the first run showed that businesses offering goods or services in kind earned no value points, which was a gap in the rule rather than the model. In-kind support now adds a point. Nothing else was tuned to the test set, so the other figures are the blind results.

**Spam:** 4 of 5 spam messages caught, and no genuine inquiry wrongly flagged. The miss was a polite web-design sales pitch. Staff can mark spam themselves and the override is logged.

**What it still gets wrong (8 misses):**
- **Focus area (4):** a girls' education grant read as basic needs, an electrician training apprentices read as education, and a journalist and a church each read as general.
- **Type (2):** a volunteer who chose "Donor" (#21), and a "can you help my cousin start a bakery" question read as a donor.
- **Likely value (1):** a bank offering financial literacy training.
- **Spam (1):** the web-design sales pitch.

All misses are listed on `/admin/triage`.

**Live accuracy:** `/admin/triage` measures the same fields from real staff decisions, so SRCA can see whether the model holds up on real inquiries.

## Improving it
- Add real inquiries, with staff's final labels, to `src/triage-training.js` and change `MODEL_VERSION`. The overrides log shows which ones the model got wrong.
- Rerun `node scripts/triage-eval.js` and `npm test` before deploying.
- **An outside large language model** (for example Claude or OpenAI) could be added later behind the same `classify()` function, keeping this model as the fallback.
  - It would need an SRCA-owned API key in AWS Secrets Manager.
  - Costs would be roughly well under one US cent per inquiry on a small model.
  - Inquiry text would leave SRCA's server.
  - SRCA should decide on this deliberately.

The live report scopes totals and override links to the same assigned/shared contacts the signed-in staff member can view. Admin and staff with `crm.all` retain the complete report.

Current December 3 review changes, ownership rules, migration ordering and acceptance limits: [Selected review improvements](REVIEW-IMPROVEMENTS.md).
