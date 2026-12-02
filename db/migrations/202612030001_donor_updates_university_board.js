// Donor updates drafted from approved field data, and the university project board.
// Additive only. The university board uses the worksheet tables from 202612020002 (opportunity, application,
// application_review, university_project, project_milestone, project_report) and adds the columns the
// application needs: public titles, rubric scores, funded milestone amounts and UUIDs for links.
exports.up = async db => {
  await db.raw(`
    SET LOCAL lock_timeout = '2s';
    CREATE TABLE donor_updates (
      id uuid PRIMARY KEY,
      title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
      body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 8000),
      pillar_id text REFERENCES pillars(id),
      period_start date NOT NULL, period_end date NOT NULL CHECK (period_end >= period_start),
      status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved')),
      version integer NOT NULL DEFAULT 1,
      created_by uuid NOT NULL REFERENCES staff_users(id), updated_by uuid REFERENCES staff_users(id),
      approved_by uuid REFERENCES staff_users(id), approved_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
      CHECK ((status = 'approved') = (approved_at IS NOT NULL))
    );
    CREATE INDEX donor_updates_created_idx ON donor_updates (created_at DESC);
    -- The approved field entries each update was drafted from (its supporting records).
    CREATE TABLE donor_update_sources (
      donor_update_id uuid NOT NULL REFERENCES donor_updates(id) ON DELETE CASCADE,
      field_entry_id uuid NOT NULL REFERENCES field_entries(id),
      PRIMARY KEY (donor_update_id, field_entry_id)
    );

    ALTER TABLE opportunity
      ADD COLUMN id uuid UNIQUE,
      ADD COLUMN title text CHECK (title IS NULL OR char_length(title) BETWEEN 1 AND 140),
      ADD COLUMN summary text NOT NULL DEFAULT '' CHECK (char_length(summary) <= 2000),
      ADD COLUMN skills text NOT NULL DEFAULT '' CHECK (char_length(skills) <= 300),
      ADD COLUMN board_status text NOT NULL DEFAULT 'draft' CHECK (board_status IN ('draft','open','closed')),
      ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
    ALTER TABLE application
      ADD COLUMN id uuid UNIQUE;
    ALTER TABLE application ADD CONSTRAINT application_status_check
      CHECK (application_status IS NULL OR application_status IN ('submitted','reviewing','accepted','declined','withdrawn'));
    ALTER TABLE application_review
      ADD COLUMN score_fit smallint CHECK (score_fit BETWEEN 1 AND 5),
      ADD COLUMN score_feasibility smallint CHECK (score_feasibility BETWEEN 1 AND 5),
      ADD COLUMN score_impact smallint CHECK (score_impact BETWEEN 1 AND 5),
      ADD COLUMN score_team smallint CHECK (score_team BETWEEN 1 AND 5),
      ADD COLUMN review_note text NOT NULL DEFAULT '' CHECK (char_length(review_note) <= 2000),
      ADD COLUMN reviewed_at timestamptz NOT NULL DEFAULT now();
    ALTER TABLE university_project
      ADD COLUMN id uuid UNIQUE,
      ADD COLUMN started_at timestamptz NOT NULL DEFAULT now();
    ALTER TABLE project_milestone
      ADD COLUMN id uuid UNIQUE,
      ADD COLUMN funding_cents bigint CHECK (funding_cents IS NULL OR funding_cents >= 0),
      ADD COLUMN completed_at timestamptz;
    ALTER TABLE project_milestone ADD CONSTRAINT project_milestone_status_check
      CHECK (university_milestone_status IS NULL OR university_milestone_status IN ('planned','funded','done'));
    ALTER TABLE project_report
      ADD COLUMN id uuid UNIQUE,
      ADD COLUMN submitted_at timestamptz NOT NULL DEFAULT now();
    ALTER TABLE project_report ADD CONSTRAINT project_report_status_check
      CHECK (university_report_status IS NULL OR university_report_status IN ('received','accepted','needs_changes'));
  `);
};
exports.down = async db => {
  await db.raw(`
    DROP TABLE donor_update_sources; DROP TABLE donor_updates;
    ALTER TABLE project_report DROP CONSTRAINT project_report_status_check, DROP COLUMN id, DROP COLUMN submitted_at;
    ALTER TABLE project_milestone DROP CONSTRAINT project_milestone_status_check, DROP COLUMN id, DROP COLUMN funding_cents, DROP COLUMN completed_at;
    ALTER TABLE university_project DROP COLUMN id, DROP COLUMN started_at;
    ALTER TABLE application_review DROP COLUMN score_fit, DROP COLUMN score_feasibility, DROP COLUMN score_impact, DROP COLUMN score_team, DROP COLUMN review_note, DROP COLUMN reviewed_at;
    ALTER TABLE application DROP CONSTRAINT application_status_check, DROP COLUMN id;
    ALTER TABLE opportunity DROP COLUMN id, DROP COLUMN title, DROP COLUMN summary, DROP COLUMN skills, DROP COLUMN board_status, DROP COLUMN created_at;
  `);
};
