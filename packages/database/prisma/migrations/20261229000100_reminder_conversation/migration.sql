-- A reminder can be about a conversation without naming a message.
ALTER TABLE "reminders" ADD COLUMN "conversation_id" UUID;
