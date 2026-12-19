# Instalasi SIM-PKL pada Ubuntu VPS

## Persiapan
- Ubuntu Server 22.04/24.04 LTS, akses sudo, domain mengarah ke IP VPS.
- Minimal rekomendasi awal 2 vCPU dan RAM 2 GB untuk uji coba; kapasitas produksi harus diuji sesuai beban aktual.
- Ekstrak ZIP ke `/var/www/sim-pkl-smkn1kras`.

## Langkah
1. `cd /var/www/sim-pkl-smkn1kras`
2. `sudo bash scripts/install.sh` — script memasang paket OS dan membuat `.env.example` menjadi `.env` pada eksekusi pertama.
3. Edit `.env`: isi password DB kuat, `APP_URL`, `SESSION_SECRET` acak minimal 48 karakter. Contoh secret: `openssl rand -hex 48`.
4. Jalankan ulang `sudo bash scripts/install.sh`.
5. Buat akun admin: `npm run create-admin` (password dimasukkan secara interaktif).
6. Edit `/etc/nginx/sites-available/sim-pkl`, ubah `server_name` ke domain Anda, lalu `sudo nginx -t && sudo systemctl reload nginx`.
7. Aktifkan HTTPS: `sudo apt install certbot python3-certbot-nginx && sudo certbot --nginx -d pkl.domain-anda.sch.id`.
8. Buka `https://pkl.domain-anda.sch.id`.

## Firewall
Buka hanya SSH, HTTP dan HTTPS. MariaDB tetap bind lokal; jangan membuka TCP/3306 ke internet. Terapkan UFW sesuai kebijakan server.

## Catatan instalasi
Installer membutuhkan akses internet pada VPS untuk memasang Node.js dan dependency npm. Jangan menjalankan aplikasi dengan `.env.example` atau secret contoh.
