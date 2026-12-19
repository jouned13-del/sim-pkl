# SIM-PKL SMK NEGERI 1 KRAS — v1.0.0

Starter application modular monolith berbasis Node.js, Express, EJS, Bootstrap 5 dan MariaDB untuk pengelolaan PKL SMKN 1 Kras.

## Quick start lokal
1. Salin `.env.example` menjadi `.env`, lalu isi kredensial database dan secret.
2. Buat database MariaDB dan user khusus.
3. `npm install`
4. `npm run db:migrate && npm run db:seed`
5. `npm run create-admin`
6. `npm start`
7. Buka `http://127.0.0.1:3000`.

## Status build
Build ini menyediakan fondasi aplikasi yang dapat dijalankan: autentikasi dasar, role, dashboard, pengajuan PKL, CRUD program keahlian, skema database relasional yang luas, pencatatan audit dasar, service persetujuan berjenjang, skrip deploy dan backup/restore.

**Belum setara seluruh daftar fitur pada master prompt dan belum boleh dianggap siap produksi.** Belum diimplementasikan penuh: CSRF, session store MariaDB yang aktif, reset password/email, registrasi siswa, CRUD seluruh master data, upload aman dan pemindaian MIME, document generator PDF, builder workflow UI, penomoran surat, tanda tangan/QR verifikasi, penempatan, jurnal/absensi, monitoring, penilaian, sertifikat, ekspor, notifikasi, impor Excel, uji beban, dan integration tests.

## Catatan keamanan penting
- Login menggunakan Argon2 dan session cookie dasar.
- Sebelum produksi, wajib menyelesaikan kontrol keamanan yang disebut pada `docs/VPS_DEPLOYMENT.md`, melakukan penetration test, dan meninjau seluruh otorisasi per objek.
- CDN Bootstrap dan Google Fonts membutuhkan koneksi internet klien. Untuk deployment intranet/offline, vendorkan asset lokal.
- File ZIP tidak berisi `.env`, data nyata, atau `node_modules`.

## Dokumen
Lihat `docs/INSTALLATION.md`, `docs/ADMIN_GUIDE.md`, `docs/USER_GUIDE.md`, `docs/API_DOCUMENTATION.md`, `docs/VPS_DEPLOYMENT.md`, dan `database/erd.md`.
