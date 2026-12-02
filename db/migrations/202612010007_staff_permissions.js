const PRESETS = {
  "admin": {
    "name": "Admin",
    "permissions": {}
  },
  "editor": {
    "name": "Editor (existing)",
    "permissions": {
      "crm.view": true,
      "crm.create": true,
      "crm.edit": true,
      "crm.contact": true,
      "crm.archive": true,
      "crm.all": true,
      "crm.assign": true,
      "donors.view": true,
      "donations.view": true,
      "field.view": true,
      "field.submit": true,
      "field.all": true,
      "field.review": true,
      "field.consent": true,
      "field.conflicts": true,
      "pitches.view": true,
      "pitches.edit": true,
      "content.view": true,
      "content.edit": true,
      "content.publish": true,
      "roadmap.view": true
    }
  },
  "viewer": {
    "name": "Viewer",
    "permissions": {
      "content.view": true,
      "roadmap.view": true
    }
  },
  "crm-manager": {
    "name": "CRM manager",
    "permissions": {
      "crm.view": true,
      "crm.create": true,
      "crm.edit": true,
      "crm.contact": true,
      "crm.archive": true,
      "crm.all": true,
      "crm.assign": true,
      "donors.view": true,
      "donations.view": true
    }
  },
  "relationship-staff": {
    "name": "Relationship staff",
    "permissions": {
      "crm.view": true,
      "crm.create": true,
      "crm.edit": true,
      "crm.contact": true,
      "donors.view": true,
      "donations.view": true
    }
  },
  "field-worker": {
    "name": "Field worker",
    "permissions": {
      "field.view": true,
      "field.submit": true
    }
  },
  "field-reviewer": {
    "name": "Field reviewer",
    "permissions": {
      "field.view": true,
      "field.all": true,
      "field.review": true,
      "field.consent": true,
      "field.conflicts": true
    }
  },
  "content-editor": {
    "name": "Content editor",
    "permissions": {
      "content.view": true,
      "content.edit": true
    }
  }
};
exports.up=async db=>{
  await db.raw(`CREATE TABLE staff_roles (
    slug text PRIMARY KEY CHECK(slug ~ '^[a-z][a-z0-9-]{0,59}$'), name text NOT NULL,
    permissions jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(permissions)='object'),
    version integer NOT NULL DEFAULT 1 CHECK(version>0), updated_by uuid, updated_at timestamptz NOT NULL DEFAULT now()
  );`);
  const quote=s=>"'"+s.replaceAll("'","''")+"'";
  for(const [slug,row] of Object.entries(PRESETS))await db.raw('INSERT INTO staff_roles(slug,name,permissions) VALUES ('+[slug,row.name,JSON.stringify(row.permissions)].map(quote).join(',')+');');
  await db.raw(`ALTER TABLE staff_users DROP CONSTRAINT staff_users_role_check;
    ALTER TABLE staff_invitations DROP CONSTRAINT staff_invitations_role_check;
    ALTER TABLE staff_users ADD CONSTRAINT staff_users_role_fk FOREIGN KEY(role) REFERENCES staff_roles(slug);
    ALTER TABLE staff_invitations ADD CONSTRAINT staff_invitations_role_fk FOREIGN KEY(role) REFERENCES staff_roles(slug);
    ALTER TABLE staff_users ADD COLUMN permission_override jsonb CHECK(permission_override IS NULL OR jsonb_typeof(permission_override)='object');
    CREATE TABLE contact_access (
      contact_id uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
      staff_id uuid NOT NULL REFERENCES staff_users(id), access text NOT NULL CHECK(access IN ('view','edit')),
      granted_by uuid REFERENCES staff_users(id), updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(contact_id,staff_id)
    );
    CREATE INDEX contact_access_staff_idx ON contact_access(staff_id,contact_id);
    ALTER TABLE communication_settings ADD COLUMN slack_join_url text, ADD COLUMN slack_channel_url text NOT NULL DEFAULT 'https://app.slack.com/client/T0CND8K4K8B/C0CNHGZKA4E';
    CREATE FUNCTION protect_admin_role() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF OLD.slug='admin' THEN RAISE EXCEPTION 'Admin role is permanently protected'; END IF;
      RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
    END $$;
    CREATE TRIGGER staff_roles_protect_admin BEFORE UPDATE OR DELETE ON staff_roles FOR EACH ROW EXECUTE FUNCTION protect_admin_role();`);
};
exports.down=async()=>{throw Error('Keep the additive permissions schema during application rollback.');};
