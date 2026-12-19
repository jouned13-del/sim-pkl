# Deployment dan operasi VPS

- Node.js 20+; installer menyiapkan Node.js 22 bila diperlukan.
- Nginx reverse proxy ke `127.0.0.1:3000`; proses dikelola PM2.
- Perbarui domain pada konfigurasi Nginx dan APP_URL.
- Jalankan `pm2 status`, `pm2 logs sim-pkl`, `systemctl status nginx`, `systemctl status mariadb` untuk diagnosis.
- Backup: `bash scripts/backup.sh`. Restore: `bash scripts/restore.sh storage/backups/nama-file.sql.gz`.
- Batasi akses SSH, aktifkan firewall, pembaruan keamanan otomatis, backup offsite terenkripsi, dan pemantauan log.
- Sebelum produksi: aktifkan penyimpanan session persisten, CSRF token, verifikasi upload, validasi input, uji pemulihan, serta review keamanan.
