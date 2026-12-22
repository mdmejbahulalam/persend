-- The product was renamed to PerSend. Earlier migrations stay as they were applied; this renames their role.
-- Roles belong to the whole PostgreSQL cluster, so another database may already have done it.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'persend_app') THEN
    -- This database's permissions are still on the old name; let the new one inherit them.
    GRANT tikitaka_app TO persend_app;
  ELSE
    ALTER ROLE tikitaka_app RENAME TO persend_app;
  END IF;
END $$;
