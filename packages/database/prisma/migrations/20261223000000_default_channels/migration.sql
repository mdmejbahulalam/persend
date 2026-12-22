-- Organizations created before messaging get a #general channel with every non-guest member.
DO $$
DECLARE org record; creator uuid; conversation uuid;
BEGIN
  FOR org IN SELECT o.id FROM organizations o
    WHERE NOT EXISTS (SELECT 1 FROM channels c WHERE c.organization_id = o.id AND c.name = 'general' AND c.deleted_at IS NULL)
  LOOP
    SELECT m.id INTO creator FROM organization_members m
      JOIN member_roles mr ON mr.member_id = m.id JOIN roles r ON r.id = mr.role_id
      WHERE m.organization_id = org.id AND r.key = 'owner' ORDER BY m.joined_at LIMIT 1;
    CONTINUE WHEN creator IS NULL;
    conversation := gen_random_uuid();
    INSERT INTO conversations (id, organization_id, type, created_by_id, updated_at) VALUES (conversation, org.id, 'CHANNEL', creator, now());
    INSERT INTO channels (id, organization_id, conversation_id, type, name, description, updated_at)
      VALUES (gen_random_uuid(), org.id, conversation, 'PUBLIC', 'general', 'Everyone in the organization', now());
    INSERT INTO conversation_members (organization_id, conversation_id, member_id, role, updated_at)
      SELECT org.id, conversation, m.id, (CASE WHEN m.id = creator THEN 'MANAGER' ELSE 'MEMBER' END)::"ConversationRole", now()
      FROM organization_members m
      WHERE m.organization_id = org.id AND m.status = 'ACTIVE'
        AND NOT EXISTS (SELECT 1 FROM member_roles mr JOIN roles r ON r.id = mr.role_id WHERE mr.member_id = m.id AND r.key = 'guest');
  END LOOP;
END $$;
