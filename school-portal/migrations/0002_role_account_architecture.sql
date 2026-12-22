-- K.P. Rose Valley School portal: role and account architecture
-- Teacher-to-class assignment foundation. No production data is created.
-- Attendance is intentionally excluded.

CREATE TABLE IF NOT EXISTS teacher_class_sections (
  id TEXT PRIMARY KEY,
  teacher_id TEXT NOT NULL REFERENCES teacher_profiles(id) ON DELETE CASCADE,
  class_section_id TEXT NOT NULL REFERENCES class_sections(id) ON DELETE RESTRICT,
  assigned_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (teacher_id, class_section_id)
);

CREATE INDEX IF NOT EXISTS idx_teacher_class_sections_teacher_active
  ON teacher_class_sections(teacher_id, is_active);

CREATE INDEX IF NOT EXISTS idx_teacher_class_sections_class_active
  ON teacher_class_sections(class_section_id, is_active);
