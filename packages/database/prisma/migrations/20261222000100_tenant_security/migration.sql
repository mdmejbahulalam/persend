-- Restricted role used for every tenant-scoped transaction (SET LOCAL ROLE).
DO $$ BEGIN
  CREATE ROLE tikitaka_app NOLOGIN NOSUPERUSER NOBYPASSRLS;
EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL;
END $$;
GRANT tikitaka_app TO CURRENT_USER;
GRANT USAGE ON SCHEMA public TO tikitaka_app;

CREATE FUNCTION app_current_organization() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT NULLIF(current_setting('app.organization_id', true), '')::uuid $$;

-- Every table carrying organization_id gets row-level security.
-- A test fails if a later migration adds such a table without it.
DO $$
DECLARE t text;
BEGIN
  FOR t IN
    SELECT c.table_name FROM information_schema.columns c
    JOIN information_schema.tables tb USING (table_schema, table_name)
    WHERE c.table_schema = 'public' AND c.column_name = 'organization_id' AND tb.table_type = 'BASE TABLE'
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO tikitaka_app USING (organization_id = app_current_organization()) WITH CHECK (organization_id = app_current_organization())', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO tikitaka_app', t);
  END LOOP;
END $$;

-- Written by the platform only (webhooks, metering).
REVOKE INSERT, UPDATE, DELETE ON subscriptions, invoices, payments, usage_records FROM tikitaka_app;
-- Append-only.
REVOKE UPDATE, DELETE ON audit_logs FROM tikitaka_app;
REVOKE UPDATE, DELETE ON outbox_events, support_tickets FROM tikitaka_app;

ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON organizations TO tikitaka_app
  USING (id = app_current_organization()) WITH CHECK (id = app_current_organization());
GRANT SELECT, UPDATE ON organizations TO tikitaka_app;

-- Global identity tables: only people who belong to the current organization, and no secret columns.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
CREATE POLICY members_visible ON users FOR SELECT TO tikitaka_app
  USING (EXISTS (SELECT 1 FROM organization_members m WHERE m.user_id = users.id AND m.organization_id = app_current_organization()));
GRANT SELECT (id, email, status, created_at) ON users TO tikitaka_app;

ALTER TABLE user_profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY members_visible ON user_profiles FOR SELECT TO tikitaka_app
  USING (EXISTS (SELECT 1 FROM organization_members m WHERE m.user_id = user_profiles.user_id AND m.organization_id = app_current_organization()));
GRANT SELECT ON user_profiles TO tikitaka_app;

ALTER TABLE user_statuses ENABLE ROW LEVEL SECURITY;
CREATE POLICY members_visible ON user_statuses FOR SELECT TO tikitaka_app
  USING (EXISTS (SELECT 1 FROM organization_members m WHERE m.user_id = user_statuses.user_id AND m.organization_id = app_current_organization()));
GRANT SELECT ON user_statuses TO tikitaka_app;

-- Global reference data.
GRANT SELECT ON permissions, subscription_plans TO tikitaka_app;

-- Integrity Prisma cannot express.
CREATE UNIQUE INDEX channels_name_per_org ON channels (organization_id, name) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX departments_name_per_org ON departments (organization_id, lower(name)) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX teams_name_per_org ON teams (organization_id, lower(name)) WHERE deleted_at IS NULL;

ALTER TABLE organizations ADD CONSTRAINT organizations_slug_format
  CHECK (slug::text ~ '^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$');
ALTER TABLE conversations ADD CONSTRAINT conversations_direct_key
  CHECK ((type = 'DIRECT') = (direct_key IS NOT NULL));
ALTER TABLE messages ADD CONSTRAINT messages_seq_positive CHECK (seq > 0);
ALTER TABLE file_shares ADD CONSTRAINT file_shares_one_target
  CHECK (num_nonnulls(conversation_id, project_id) = 1);
ALTER TABLE announcement_targets ADD CONSTRAINT announcement_targets_shape CHECK (
  (type = 'ORGANIZATION' AND department_id IS NULL AND team_id IS NULL) OR
  (type = 'DEPARTMENT' AND department_id IS NOT NULL AND team_id IS NULL) OR
  (type = 'TEAM' AND team_id IS NOT NULL AND department_id IS NULL));

-- A reply stays in its root's conversation, and threads are one level deep.
CREATE FUNCTION check_thread_root() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.thread_root_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM messages r
    WHERE r.id = NEW.thread_root_id AND r.conversation_id = NEW.conversation_id AND r.thread_root_id IS NULL
  ) THEN
    RAISE EXCEPTION 'invalid thread root' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER messages_thread_root BEFORE INSERT OR UPDATE OF thread_root_id, conversation_id ON messages
  FOR EACH ROW EXECUTE FUNCTION check_thread_root();
