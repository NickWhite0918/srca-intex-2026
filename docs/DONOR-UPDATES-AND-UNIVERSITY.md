# Donor updates and the university project board

## Donor updates (`/admin/updates`, linked from Donor & Partners)
- **Who:** staff with `crm.contact` can draft and edit updates. Only staff with `content.publish` can approve them.
- **Drafting:** choose a period (up to a year) and optionally a focus area. The draft is written **only from approved field entries** in that period. Each figure keeps links to the entries it came from (`donor_update_sources`), and example projects are labeled as examples.
- **Editing:** the text is freely editable. Editing an approved update returns it to draft for another approval.
- **Approval:** an update is "Approved for donors" only after approval. If a supporting entry is later rejected, the update shows a warning and can't be approved; staff draft a new one.
- **Audit:** drafted, edited and approved events are recorded.

## University project board
- **Public board (`/university-projects`):** lists **open** problems only, each tied to a project or business, with skills, apply-by date and project window. **Apply** opens the contact form as a university inquiry. Saving the inquiry also records an `application` linked to it. If the problem has closed, the inquiry still reaches the CRM.
- **Staff pages (`/admin/university`, linked from Donor & Partners):** `crm.view` to see, `crm.edit` to change.
  - **Open problems:** post, edit, open, close or keep as a hidden draft.
  - **Applications:** each reviewer scores four parts from 1 to 5: fit, feasibility, likely impact, and team and support. The list shows the average. A decision needs at least one score. Accepting creates a **university project**.
  - **Projects and milestones:** add milestones with an optional due date and **funding amount**, mark them done, and record progress reports (received, accepted, needs changes).
- **Data:** this builds on the worksheet tables from migration `202612020002` (`opportunity`, `application`, `application_review`, `university_project`, `project_milestone`, `project_report`). Migration `202612030001` adds the columns the app needs: titles and board status, rubric scores, funding, and UUIDs for links. It is additive only.


## Access and integration verification

Application/project lists and detail/write routes honor the existing CRM lead scope. CRM access without crm.all covers owned/shared leads only; university scoring and milestone changes additionally require edit access to that lead. Opportunities remain visible to the existing CRM-view permission. The two new donor-update tables and added university columns are reflected in the generated ERD and SQL export.

The December 2 integration checks used a dedicated srca_lasttwo_test database and mocked AI: policies, donor approval/source checks, university scoring/milestones and record scope, and reviewed AI-summary consent/redaction passed. Staff invitation/MFA/role/revocation flows passed on desktop and iPhone WebKit, with staff-page Lighthouse accessibility 100. These checks do not establish physical-device, paid-provider or client policy approval.
