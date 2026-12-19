# Ringkasan ERD

- `users` menjadi identitas akun; `user_roles` menghubungkan akun dengan `roles` (many-to-many).
- `students` dan `teachers` merupakan profil ekstensi satu-ke-satu dari `users`.
- `departments` menaungi `classes`; `students.class_id` menunjuk kelas.
- `academic_years` memiliki banyak `pkl_periods`.
- `companies` memiliki banyak `industry_supervisors` dan `student_placements`.
- `pkl_applications` dimiliki satu siswa; perubahan status disimpan pada `application_status_histories`.
- `document_types` memiliki `document_templates` dan `approval_workflows`; workflow memiliki `approval_workflow_steps`.
- `generated_documents` menyimpan snapshot versi workflow; setiap langkah direkam pada `document_approvals`.
- `student_placements` menghubungkan siswa, perusahaan, periode, guru, dan pembimbing industri.
- `daily_journals`, `monitoring_reports`, `assessments`, dan `certificates` terhubung ke penempatan.
- `audit_logs`, `notifications`, `system_settings`, dan `login_attempts` mendukung operasional.
