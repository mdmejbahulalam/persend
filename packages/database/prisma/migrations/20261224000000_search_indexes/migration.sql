-- Full-text search over messages. The 'simple' configuration does not assume a language.
CREATE INDEX messages_text_search ON messages USING gin (to_tsvector('simple', plain_text));
