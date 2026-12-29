-- The app no longer keeps a routine in anyone's Hevy account.
ALTER TABLE users DROP COLUMN routine_id;
ALTER TABLE users DROP COLUMN routine_hash;
UPDATE users SET problem = NULL WHERE problem IN ('limit', 'routine');
