#!/usr/bin/env bash
# GEO Offset: Einrichtung und Update auf dem eigenen Server (Ubuntu 24.04).
# Aufruf:  curl -fsSLo install.sh https://raw.githubusercontent.com/st3fan-s/geo-offset/main/scripts/install.sh && sudo bash install.sh
# Das Skript fragt vor jedem Schritt, der etwas am Server ändert. Erneut ausführen = Update.
set -euo pipefail

DOMAIN="${DOMAIN:-geo.eatto100.de}"
DIR="${DIR:-/opt/geo-offset}"
REPO="${REPO:-https://github.com/st3fan-s/geo-offset.git}"
PORT=3100

b() { printf '\n\033[1m%s\033[0m\n' "$*"; }
ok() { printf '  \033[32m✓\033[0m %s\n' "$*"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$*"; }
die() { printf '\n\033[31mAbbruch:\033[0m %s\n' "$*"; exit 1; }
ask() { local a; read -r -p "  $1 [j/N] " a < /dev/tty || true; [[ "$a" =~ ^[jJyY] ]]; }
secret() { openssl rand -base64 36 | tr -d '/+=' | cut -c1-40; }

[[ $EUID -eq 0 ]] || die "Bitte mit sudo starten: sudo bash install.sh"

# Schon eingerichtet und erreichbar? Dann nur Update: Code holen, neu bauen, neu starten. Keine Fragen.
if [[ -d "$DIR/.git" && -f "$DIR/.env" ]] && command -v docker >/dev/null && curl -fsI "https://$DOMAIN/api/health" >/dev/null 2>&1; then
  cd "$DIR"
  b "Update von GEO Offset"
  old=$(git log -1 --format=%h)
  git pull --ff-only -q
  new=$(git log -1 --format=%h)
  [[ "$old" == "$new" ]] && ok "Code ist schon aktuell ($new), baue trotzdem neu" || ok "Neuer Code: $old → $new"
  echo "  Baue neu (1 bis 3 Minuten) ..."
  docker compose build -q || die "Bauen fehlgeschlagen, die alte Version läuft weiter. Bitte die Ausgabe oben an Claude schicken."
  docker compose up -d --quiet-pull 2>&1 | grep -vE "^\s*$" | sed 's/^/  /'
  echo -n "  Warte auf den Start "
  for i in $(seq 1 60); do
    if curl -fs "http://127.0.0.1:$PORT/api/health" >/dev/null; then echo; ok "Läuft wieder"; break; fi
    echo -n "."; sleep 3
    [[ $i -eq 60 ]] && { echo; docker compose logs --tail 40 app; die "Die App startet nicht. Bitte die Ausgabe oben an Claude schicken."; }
  done
  docker image prune -f >/dev/null 2>&1 || true
  ok "Fertig: https://$DOMAIN"
  exit 0
fi

b "1/6  Server prüfen"
. /etc/os-release; ok "System: $PRETTY_NAME"
mem=$(awk '/MemAvailable/{printf "%.1f", $2/1048576}' /proc/meminfo); ok "Freier Arbeitsspeicher: ${mem} GB (GEO Offset braucht max. ca. 2,4 GB)"
disk=$(df -BG --output=avail / | tail -1 | tr -dc 0-9); ok "Freier Speicherplatz: ${disk} GB"
WEB=none
if [[ -d /usr/local/psa ]]; then WEB=plesk
elif systemctl is-active --quiet nginx 2>/dev/null; then WEB=nginx
elif systemctl is-active --quiet apache2 2>/dev/null; then WEB=apache
elif pgrep -x caddy >/dev/null; then WEB=caddy
elif command -v docker >/dev/null && docker ps --format '{{.Image}} {{.Ports}}' 2>/dev/null | grep -E ':(80|443)->' | grep -qiE 'nginx|traefik|caddy|proxy'; then WEB=docker-proxy
fi
ok "Webserver: $WEB"
if ss -ltn | grep -q ":$PORT "; then
  docker ps --format '{{.Names}}' 2>/dev/null | grep -q '^geo-offset-app' || die "Port $PORT ist schon von einem anderen Programm belegt. Bitte Claude Bescheid geben."
fi

b "2/6  Docker"
if command -v docker >/dev/null && docker compose version >/dev/null 2>&1; then
  ok "Docker ist vorhanden: $(docker --version)"
else
  echo "  Docker fehlt. Installiert wird die offizielle Version von docker.com (apt-Paketquelle)."
  ask "Docker jetzt installieren?" || die "Ohne Docker geht es nicht weiter."
  apt-get update -qq
  apt-get install -y -qq ca-certificates curl gnupg >/dev/null
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" > /etc/apt/sources.list.d/docker.list
  apt-get update -qq
  apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin >/dev/null
  systemctl enable --now docker >/dev/null
  ok "Docker installiert: $(docker --version)"
fi

b "3/6  Programmcode nach $DIR"
command -v git >/dev/null || apt-get install -y -qq git >/dev/null
if [[ -d "$DIR/.git" ]]; then
  git -C "$DIR" pull --ff-only -q && ok "Auf den neuesten Stand gebracht ($(git -C "$DIR" log -1 --format=%h))"
else
  git clone -q "$REPO" "$DIR" && ok "Heruntergeladen ($(git -C "$DIR" log -1 --format=%h))"
fi
cd "$DIR"

b "4/6  Einstellungen (.env)"
if [[ -f .env ]]; then
  ok ".env existiert schon, bleibt unverändert"
else
  setup_key=$(secret)
  {
    echo "APP_URL=https://$DOMAIN"
    echo "SESSION_SECRET=$(secret)"
    echo "POSTGRES_PASSWORD=$(secret)"
    echo "SETUP_KEY=$setup_key"
    echo "GEMINI_MODEL=gemini-3.5-flash-lite"
  } > .env
  echo "  Jetzt die Schlüssel. Eingaben bleiben unsichtbar und nur auf diesem Server."
  echo "  Leer lassen (nur Enter) geht auch, dann später in $DIR/.env nachtragen."
  for k in GEMINI_API_KEY SERPAPI_KEY GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET; do
    read -r -s -p "  $k: " v < /dev/tty || v=""; echo
    echo "$k=$v" >> .env
  done
  chmod 600 .env
  ok ".env angelegt (nur für root lesbar)"
  echo "  Einrichtungsschlüssel für die erste Anmeldung: $setup_key"
  echo "  (steht auch in $DIR/.env unter SETUP_KEY)"
fi

b "5/6  GEO Offset bauen und starten (dauert beim ersten Mal 5 bis 10 Minuten)"
docker compose up -d --build
echo -n "  Warte auf den Start "
for i in $(seq 1 60); do
  if curl -fs "http://127.0.0.1:$PORT/api/health" >/dev/null; then echo; ok "Läuft auf 127.0.0.1:$PORT"; break; fi
  echo -n "."; sleep 3
  [[ $i -eq 60 ]] && { echo; docker compose logs --tail 40 app; die "Die App startet nicht. Bitte die Ausgabe oben an Claude schicken."; }
done

b "6/6  $DOMAIN mit dem Webserver verbinden"
case "$WEB" in
  nginx)
    conf=/etc/nginx/sites-available/geo-offset
    if [[ -f $conf ]]; then ok "nginx-Eintrag existiert schon"
    elif ask "Neuen nginx-Eintrag nur für $DOMAIN anlegen? (Bestehende Seiten bleiben unberührt)"; then
      cat > "$conf" <<EOF
server {
    listen 80;
    listen [::]:80;
    server_name $DOMAIN;
    client_max_body_size 10m;
    location / {
        proxy_pass http://127.0.0.1:$PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 120s;
    }
}
EOF
      ln -sf "$conf" /etc/nginx/sites-enabled/geo-offset
      if nginx -t 2>/dev/null; then systemctl reload nginx; ok "nginx leitet $DOMAIN weiter"
      else rm -f /etc/nginx/sites-enabled/geo-offset "$conf"; nginx -t || true; die "nginx-Prüfung fehlgeschlagen, Eintrag wieder entfernt. Nichts verändert."; fi
    fi
    ;;
  apache)
    conf=/etc/apache2/sites-available/geo-offset.conf
    if [[ -f $conf ]]; then ok "Apache-Eintrag existiert schon"
    elif ask "Neuen Apache-Eintrag nur für $DOMAIN anlegen? (Bestehende Seiten bleiben unberührt)"; then
      a2enmod -q proxy proxy_http headers >/dev/null
      cat > "$conf" <<EOF
<VirtualHost *:80>
    ServerName $DOMAIN
    ProxyPreserveHost On
    ProxyPass / http://127.0.0.1:$PORT/
    ProxyPassReverse / http://127.0.0.1:$PORT/
    RequestHeader set X-Forwarded-Proto "http"
</VirtualHost>
EOF
      a2ensite -q geo-offset >/dev/null
      if apachectl configtest 2>/dev/null; then systemctl reload apache2; ok "Apache leitet $DOMAIN weiter"
      else a2dissite -q geo-offset >/dev/null; rm -f "$conf"; apachectl configtest || true; die "Apache-Prüfung fehlgeschlagen, Eintrag wieder entfernt. Nichts verändert."; fi
    fi
    ;;
  caddy)
    if curl -fsI "https://$DOMAIN/api/health" >/dev/null 2>&1; then ok "$DOMAIN ist schon verbunden (HTTPS)"
    else ask "Caddy um einen Eintrag nur für $DOMAIN ergänzen (inkl. HTTPS)? Bestehende Seiten bleiben unberührt" && bash "$DIR/scripts/ssl.sh"; fi
    ;;
  *)
    warn "Webserver \"$WEB\" richte ich nicht automatisch ein."
    echo "  Bitte diese Zeile an Claude schicken, dann bekommst du die passende Anleitung."
    echo "  Ziel der Weiterleitung: http://127.0.0.1:$PORT für $DOMAIN"
    ;;
esac

if [[ "$WEB" == nginx || "$WEB" == apache ]]; then
  if curl -fsI "https://$DOMAIN/api/health" >/dev/null 2>&1; then ok "HTTPS funktioniert bereits"
  elif command -v certbot >/dev/null; then
    if ask "Kostenloses HTTPS-Zertifikat (Let's Encrypt) für $DOMAIN holen?"; then
      certbot --"$WEB" -d "$DOMAIN" --non-interactive --agree-tos --register-unsafely-without-email --redirect && ok "HTTPS aktiv"
    fi
  else
    warn "certbot fehlt. Installieren mit: apt install certbot python3-certbot-$WEB  und dann dieses Skript erneut starten."
  fi
fi

b "Fertig"
docker compose ps --format 'table {{.Service}}\t{{.Status}}'
echo
echo "  Adresse:  https://$DOMAIN  (beim ersten Aufruf Konto anlegen mit dem Einrichtungsschlüssel)"
echo "  Update:   sudo bash $DIR/scripts/install.sh"
echo "  Logs:     cd $DIR && docker compose logs -f app worker"
