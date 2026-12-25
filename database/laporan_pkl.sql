-- Tabel laporan PKL
CREATE TABLE IF NOT EXISTS pkl_reports (
  id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  student_user_id BIGINT UNSIGNED NOT NULL,
  placement_id  BIGINT UNSIGNED,
  title         VARCHAR(255) NOT NULL,
  description   TEXT,
  status        ENUM('draft','diajukan','direvisi','disetujui') DEFAULT 'draft',
  created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (student_user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (placement_id)    REFERENCES student_placements(id) ON DELETE SET NULL,
  INDEX(student_user_id), INDEX(status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Tabel revisi/file laporan (setiap upload = 1 revisi)
CREATE TABLE IF NOT EXISTS pkl_report_revisions (
  id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  report_id   BIGINT UNSIGNED NOT NULL,
  version     INT UNSIGNED DEFAULT 1,
  file_path   VARCHAR(500) NOT NULL,
  file_name   VARCHAR(255) NOT NULL,
  file_size   INT UNSIGNED,
  notes       TEXT,
  uploaded_by BIGINT UNSIGNED NOT NULL,
  created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (report_id)   REFERENCES pkl_reports(id) ON DELETE CASCADE,
  FOREIGN KEY (uploaded_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Tabel komentar/koreksi pembimbing
CREATE TABLE IF NOT EXISTS pkl_report_comments (
  id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  report_id   BIGINT UNSIGNED NOT NULL,
  revision_id BIGINT UNSIGNED,
  user_id     BIGINT UNSIGNED NOT NULL,
  comment     TEXT NOT NULL,
  created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (report_id)   REFERENCES pkl_reports(id) ON DELETE CASCADE,
  FOREIGN KEY (revision_id) REFERENCES pkl_report_revisions(id) ON DELETE SET NULL,
  FOREIGN KEY (user_id)     REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
