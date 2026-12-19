#!/usr/bin/env bash
set -euo pipefail
if [[ $EUID -ne 0 ]]; then echo "Jalankan dengan sudo: sudo bash scripts/install.sh"; exit 1; fi
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
apt-get update
apt-get install -y curl ca-certificates gnupg nginx mariadb-server build-essential
if ! command -v node >/dev/null || [[ "$(node -p 'Number(process.versions.node.split(".")[0])')" -lt 20 ]]; then
  install -d -m 0755 /etc/apt/keyrings
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main" >/etc/apt/sources.list.d/nodesource.list
  apt-get update && apt-get install -y nodejs
fi
npm install -g pm2
if [[ ! -f "$APP_DIR/.env" ]]; then cp "$APP_DIR/.env.example" "$APP_DIR/.env"; chmod 600 "$APP_DIR/.env"; echo "File .env dibuat. Edit DB_PASSWORD dan SESSION_SECRET, lalu jalankan installer lagi."; exit 0; fi
set -a; source "$APP_DIR/.env"; set +a
if [[ "$SESSION_SECRET" == "GANTI_DENGAN_RANDOM_SECRET_MINIMAL_64_KARAKTER" || ${#SESSION_SECRET} -lt 48 ]]; then echo "Atur SESSION_SECRET acak minimal 48 karakter di .env"; exit 1; fi
systemctl enable --now mariadb
mysql -e "CREATE DATABASE IF NOT EXISTS \`$DB_NAME\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; CREATE USER IF NOT EXISTS '$DB_USER'@'127.0.0.1' IDENTIFIED BY '$DB_PASSWORD'; GRANT ALL PRIVILEGES ON \`$DB_NAME\`.* TO '$DB_USER'@'127.0.0.1'; FLUSH PRIVILEGES;"
cd "$APP_DIR"; npm install --omit=dev; npm run db:migrate; npm run db:seed
mkdir -p storage/{documents,signatures,reports,backups}; chown -R www-data:www-data storage; chmod -R 750 storage
pm2 start ecosystem.config.js --env production || pm2 restart sim-pkl
pm2 save; pm2 startup systemd -u root --hp /root
cp nginx/sim-pkl.conf /etc/nginx/sites-available/sim-pkl
ln -sf /etc/nginx/sites-available/sim-pkl /etc/nginx/sites-enabled/sim-pkl
nginx -t; systemctl reload nginx
echo "Instalasi aplikasi selesai. Buat admin: cd $APP_DIR && npm run create-admin. Atur server_name Nginx dan HTTPS Certbot secara manual."
