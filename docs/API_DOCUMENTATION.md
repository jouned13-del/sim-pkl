# Endpoint saat ini

| Method | Path | Keterangan |
|---|---|---|
| GET | `/` | Landing page |
| GET/POST | `/login` | Form dan proses login |
| POST | `/logout` | Logout |
| GET | `/dashboard` | Dashboard terautentikasi |
| GET | `/applications` | Daftar pengajuan sesuai role |
| GET/POST | `/applications/new`, `/applications` | Form dan simpan pengajuan |
| POST | `/applications/:id/status` | Perubahan status oleh role berwenang |
| GET/POST | `/master/departments` | Daftar dan tambah program keahlian |
| POST | `/master/departments/:id/toggle` | Aktif/nonaktif program |
| GET | `/health` | Health check |

Semua form menggunakan session cookie. API publik dan token CSRF belum diekspos pada versi awal.
