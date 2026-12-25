-- Hapus tabel lama dan buat ulang dengan link sebagai ganti file upload
DROP TABLE IF EXISTS pkl_report_comments;
DROP TABLE IF EXISTS pkl_report_revisions;
DROP TABLE IF EXISTS pkl_reports;

CREATE TABLE IF NOT EXISTS pkl_reports (
  id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  student_user_id BIGINT UNSIGNED NOT NULL,
  placement_id    BIGINT UNSIGNED,
  title           VARCHAR(255) NOT NULL,
  description     TEXT,
  status          ENUM('draft','diajukan','direvisi','disetujui') DEFAULT 'draft',
  created_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (student_user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (placement_id)    REFERENCES student_placements(id) ON DELETE SET NULL,
  INDEX(student_user_id), INDEX(status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Revisi: pakai link bukan file
CREATE TABLE IF NOT EXISTS pkl_report_revisions (
  id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  report_id   BIGINT UNSIGNED NOT NULL,
  version     INT UNSIGNED DEFAULT 1,
  file_link   VARCHAR(1000) NOT NULL,  -- link Google Drive / OneDrive / dll
  link_label  VARCHAR(255),            -- label tampilan link
  notes       TEXT,
  uploaded_by BIGINT UNSIGNED NOT NULL,
  created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (report_id)   REFERENCES pkl_reports(id) ON DELETE CASCADE,
  FOREIGN KEY (uploaded_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Komentar/koreksi pembimbing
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
