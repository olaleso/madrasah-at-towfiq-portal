-- Digital and printable reward stickers. Run once with Wrangler D1 migrations.
-- The catalogue is seeded for a one-administrator setup; teachers can award.
CREATE TABLE IF NOT EXISTS reward_sticker_templates (
 id TEXT PRIMARY KEY,
 title TEXT NOT NULL,
 category TEXT NOT NULL,
 icon TEXT NOT NULL DEFAULT '⭐',
 colour TEXT NOT NULL DEFAULT 'blue',
 message TEXT NOT NULL DEFAULT '',
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS reward_sticker_awards (
 id TEXT PRIMARY KEY,
 student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
 template_id TEXT NOT NULL REFERENCES reward_sticker_templates(id),
 awarded_by TEXT NOT NULL REFERENCES users(id),
 note TEXT NOT NULL DEFAULT '',
 awarded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 visible_to_parent INTEGER NOT NULL DEFAULT 1 CHECK(visible_to_parent IN (0,1)),
 revoked_at TEXT,
 revoked_by TEXT REFERENCES users(id),
 revoke_reason TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_reward_sticker_awards_student ON reward_sticker_awards(student_id,awarded_at DESC);
CREATE INDEX IF NOT EXISTS idx_reward_sticker_awards_template ON reward_sticker_awards(template_id);
INSERT OR IGNORE INTO reward_sticker_templates(id,title,category,icon,colour,message) VALUES
 ('excellent-work','Excellent Work!','Achievement','🏆','navy','Mā shā’ Allāh!'),
 ('quran-star','Qur’an Star','Qur’an','📖','gold','Beautiful Qur’an learning'),
 ('great-progress','Great Progress!','Effort','📚','purple','Keep growing'),
 ('great-behaviour','Great Behaviour!','Character','🌟','green','Excellent manners'),
 ('well-done','Well Done!','Achievement','⭐','red','You did it!'),
 ('homework-complete','Homework Completed!','Homework','✅','sky','Great dedication'),
 ('improving','Improving Well!','Effort','📈','yellow','Keep it up'),
 ('kind-respectful','Kind & Respectful','Character','🤝','mint','Jazāk Allāhu khayran'),
 ('helpful','Helpful Student!','Character','❤️','pink','Thank you for helping'),
 ('islamic-studies','Islamic Studies Star','Islamic Studies','📚','sky','Wonderful learning'),
 ('attendance','Regular Attendance!','Attendance','🌙','purple','Well done for showing up'),
 ('mashallah','Mā shā’ Allāh!','Achievement','✨','gold','Keep it up'),
 ('star-student','Star Student!','Achievement','💎','navy','You are a star'),
 ('consistent','Consistent Effort!','Effort','🥇','orange','Every effort counts'),
 ('neat-work','Neat & Tidy Work!','Homework','✏️','blue','Excellent presentation');