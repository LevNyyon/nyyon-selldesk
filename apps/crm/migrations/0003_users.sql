-- People who can log in. pass = "pbkdf2$<iterations>$<salt b64>$<hash b64>" (the format the sales desks use),
-- set by scripts/users.mjs, never plain text. Owners are not marked here: they are the ADMIN_EMAILS in wrangler.jsonc.
-- Everyone else in this table is a member.
CREATE TABLE IF NOT EXISTS users (email TEXT PRIMARY KEY, name TEXT, pass TEXT, created_at TEXT);
