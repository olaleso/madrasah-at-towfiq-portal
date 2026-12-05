-- Issued class-completion certificates. Records contain the exact pupil/class
-- snapshot at issue time, so future class promotions cannot alter certificates.
CREATE TABLE IF NOT EXISTS student_completion_certificates (
 id TEXT PRIMARY KEY,
 reference TEXT NOT NULL UNIQUE,
 student_id TEXT NOT NULL REFERENCES students(id),
 student_name TEXT NOT NULL,
 student_number TEXT NOT NULL,
 class_id TEXT NOT NULL REFERENCES classes(id),
 class_name TEXT NOT NULL,
 academic_year TEXT NOT NULL,
 graduation_date TEXT NOT NULL,
 issued_by TEXT NOT NULL REFERENCES users(id),
 issued_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(student_id,class_id,academic_year)
);
CREATE INDEX IF NOT EXISTS idx_completion_certificates_issue
 ON student_completion_certificates(issued_at DESC);
CREATE INDEX IF NOT EXISTS idx_completion_certificates_student
 ON student_completion_certificates(student_id,issued_at DESC);
