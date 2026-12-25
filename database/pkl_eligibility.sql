-- Tambah kolom eligibilitas PKL ke students
ALTER TABLE students
  ADD COLUMN IF NOT EXISTS is_pkl_eligible TINYINT(1) DEFAULT 0 COMMENT '1=boleh PKL, 0=belum';

-- Tambah kolom supervisor ke teachers  
ALTER TABLE teachers
  ADD COLUMN IF NOT EXISTS is_pkl_supervisor TINYINT(1) DEFAULT 0 COMMENT '1=guru pembimbing PKL';

-- Setting grade mana yang PKL (default grade 11 = XI)
INSERT INTO system_settings(setting_key, setting_value)
  VALUES('pkl_eligible_grades', '11,12')
  ON DUPLICATE KEY UPDATE setting_value=setting_value;

-- Set siswa kelas XI dan XII sebagai eligible PKL secara otomatis
UPDATE students s
  JOIN classes c ON c.id = s.class_id
  SET s.is_pkl_eligible = 1
  WHERE c.grade IN (11, 12);
