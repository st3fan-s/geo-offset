#!/usr/bin/env bash
# HTTPS (Let's Encrypt) für GEO Offset einrichten. Aufruf: sudo bash /opt/geo-offset/scripts/ssl.sh
set -euo pipefail
DOMAIN="${DOMAIN:-geo.eatto100.de}"
ok() { printf '  \033[32m✓\033[0m %s\n' "$*"; }
die() { printf '\n\033[31mAbbruch:\033[0m %s\n' "$*"; exit 1; }
[[ $EUID -eq 0 ]] || die "Bitte mit sudo starten."

WEB=other
if [[ -d /usr/local/psa ]]; then WEB=plesk
elif systemctl is-active --quiet nginx 2>/dev/null; then WEB=nginx
elif systemctl is-active --quiet apache2 2>/dev/null; then WEB=apache
fi
ok "Webserver: $WEB"
curl -fs -o /dev/null http://127.0.0.1:3100/api/health && ok "GEO Offset läuft intern (Port 3100)" || echo "  ! GEO Offset antwortet intern nicht. Bitte: cd /opt/geo-offset && docker compose logs --tail 30 app"

case "$WEB" in
  nginx|apache)
    if [[ "$WEB" == nginx && ! -f /etc/nginx/sites-enabled/geo-offset ]] || [[ "$WEB" == apache && ! -f /etc/apache2/sites-enabled/geo-offset.conf ]]; then
      die "Die Weiterleitung für $DOMAIN fehlt noch. Bitte zuerst: sudo bash /opt/geo-offset/scripts/install.sh (Schritt 6 mit j bestätigen)."
    fi
    ok "Weiterleitung für $DOMAIN vorhanden"
    if ! command -v certbot >/dev/null || ! dpkg -s "python3-certbot-$WEB" >/dev/null 2>&1; then
      apt-get update -qq && apt-get install -y -qq certbot "python3-certbot-$WEB" >/dev/null
      ok "certbot installiert"
    fi
    # Vorhandenes Zertifikat nutzen, wenn es die Domain schon abdeckt (z. B. Wildcard *.eatto100.de)
    parent="*.${DOMAIN#*.}"; existing=""
    for c in /etc/letsencrypt/live/*/cert.pem; do
      [[ -f "$c" ]] || continue
      if openssl x509 -in "$c" -noout -ext subjectAltName 2>/dev/null | grep -qE "DNS:(${DOMAIN//./\\.}|\\*\\.${DOMAIN#*.})(,|$)"; then existing=$(basename "$(dirname "$c")"); break; fi
    done
    if [[ -n "$existing" ]]; then
      ok "Vorhandenes Zertifikat \"$existing\" deckt $DOMAIN ab ($parent), wird mitgenutzt"
      certbot install --"$WEB" --cert-name "$existing" -d "$DOMAIN" --non-interactive --redirect
    else
      ok "Kein passendes Zertifikat vorhanden, hole ein eigenes für $DOMAIN (das bestehende bleibt unberührt)"
      certbot --"$WEB" -d "$DOMAIN" --non-interactive --agree-tos --register-unsafely-without-email --redirect
    fi
    ok "HTTPS aktiv, Zertifikat verlängert sich automatisch"
    curl -fsS -o /dev/null "https://$DOMAIN/api/health" && ok "https://$DOMAIN antwortet" || echo "  Hinweis: Test-Aufruf von hier aus fehlgeschlagen, bitte im Browser prüfen."
    ;;
  plesk)
    echo "  Plesk verwaltet die Zertifikate selbst. Bitte in Plesk:"
    echo "  Websites & Domains > $DOMAIN anlegen (Subdomain) > SSL/TLS-Zertifikate > Let's Encrypt."
    echo "  Danach unter Apache & nginx > Zusätzliche nginx-Anweisungen eintragen:"
    echo "    location / { proxy_pass http://127.0.0.1:3100; proxy_set_header Host \$host; proxy_set_header X-Forwarded-Proto \$scheme; }"
    ;;
  *)
    echo "  Kein nginx/Apache als Systemdienst gefunden. Diese Angaben bitte an Claude schicken:"
    echo "  --- Ports 80/443 ---"; ss -ltnp | grep -E ':(80|443) ' || echo "  (niemand)"
    echo "  --- Docker ---"; docker ps --format '{{.Names}}  {{.Image}}  {{.Ports}}' 2>/dev/null || true
    ;;
esac
