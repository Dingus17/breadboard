-- Version 2: a house market can stand out with a golden border. The ones
-- already open get it. The default keeps older versions of the site working.
ALTER TABLE markets ADD COLUMN golden INTEGER NOT NULL DEFAULT 0;
UPDATE markets SET golden = 1 WHERE creator_starter = 0;
