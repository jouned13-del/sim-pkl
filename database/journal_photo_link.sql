-- Tambah kolom photo_link ke journal_attachments untuk link Google Drive/Photos
ALTER TABLE journal_attachments 
  ADD COLUMN IF NOT EXISTS photo_link VARCHAR(1000) DEFAULT NULL COMMENT 'Link Google Drive/Photos/OneDrive',
  ADD COLUMN IF NOT EXISTS photo_label VARCHAR(255) DEFAULT NULL COMMENT 'Keterangan foto';

-- Tambah kolom photo_link langsung di daily_journals untuk kemudahan (opsional, 1 foto per jurnal)
ALTER TABLE daily_journals
  ADD COLUMN IF NOT EXISTS photo_link VARCHAR(1000) DEFAULT NULL COMMENT 'Link foto bukti kegiatan',
  ADD COLUMN IF NOT EXISTS photo_label VARCHAR(255) DEFAULT NULL;
