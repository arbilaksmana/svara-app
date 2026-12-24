#!/usr/bin/env bash
# Linux: watcher asli dengan Git, flock, curl, dan server SMTP lokal ber-STARTTLS sungguhan. Deploy-nya tiruan.
set -euo pipefail

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
tmp=$(mktemp -d /tmp/svara-alert.XXXXXX)
smtp_pid=
trap '[[ -z "$smtp_pid" ]] || kill "$smtp_pid" 2>/dev/null || true; rm -rf -- "$tmp"' EXIT
fail() { printf 'FAIL: %s\n' "$*" >&2; sed 's/^/  log: /' "$log" >&2 || true; exit 1; }

export GIT_ALLOW_PROTOCOL=file GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
export ARGV="$tmp/argv" ATTEMPTS="$tmp/attempts" OUTCOME="$tmp/outcome"
repo="$tmp/opt/svara"
origin="$tmp/origin.git"
env_file="$repo/deploy/.env"
log="$tmp/var/log/svara-deploy-watch.log"
run="$tmp/var/run"
marker="$tmp/var/lib/svara-deployed-production"
mail="$tmp/mail"
ref=refs/heads/deploy/production
secret='rahasia"SMTP\uji#1'

mkdir -p "$repo/deploy/scripts" "$tmp/var/"{lib,log,run} "$mail" "$tmp/bin"
: > "$log"; : > "$ATTEMPTS"; : > "$ARGV"
git init -q -b main "$repo"
git -C "$repo" config user.name 'Alert fixture'
git -C "$repo" config user.email alert@example.invalid
printf 'printf "%%s\\n" "$1" >> "$ATTEMPTS"\necho "TOKEN-RAHASIA-DI-LOG-DEPLOY"\n[ "$(cat "$OUTCOME")" = ok ]\n' > "$repo/deploy/scripts/deploy-production.sh"
git -C "$repo" add deploy
git -C "$repo" commit -qm 'Rilis A'
git clone -q --bare "$repo" "$origin"
git -C "$repo" remote add origin "$origin"
rilis() { # commit baru di ref produksi; mencetak SHA
  git -C "$repo" commit -q --allow-empty -m "$1"
  git -C "$repo" push -q "$origin" "+HEAD:$ref"
  git -C "$repo" rev-parse HEAD
}

# curl asli lewat pembungkus yang mencatat argumennya, untuk membuktikan kredensial tidak pernah masuk ke sana.
real_curl=$(command -v curl)
printf '#!/bin/sh\nprintf "%%s\\n" "$*" >> "$ARGV"\nexec %s "$@"\n' "$real_curl" > "$tmp/bin/curl"
chmod +x "$tmp/bin/curl"
export PATH="$tmp/bin:$PATH"

openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost -addext subjectAltName=DNS:localhost \
  -keyout "$tmp/key.pem" -out "$tmp/cert.pem" >/dev/null 2>&1
export CURL_CA_BUNDLE="$tmp/cert.pem"
cat > "$tmp/smtp.py" <<'PY'
import base64, os, socket, ssl, sys, threading, time
folder, cert, key, password = sys.argv[1:5]
context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
context.load_cert_chain(cert, key)

def serve(connection):
    stream, tls, body = connection.makefile('rwb'), False, None
    def say(text):
        stream.write(text.encode() + b'\r\n'); stream.flush()
    say('220 uji')
    while line := stream.readline():
        command = line.decode().strip()
        verb = command.split(' ')[0].upper()
        if verb == 'EHLO':
            say('250-uji\r\n250 AUTH PLAIN' if tls else '250-uji\r\n250 STARTTLS')
        elif verb == 'STARTTLS':
            say('220 siap')
            connection = context.wrap_socket(connection, server_side=True)
            stream, tls = connection.makefile('rwb'), True
        elif verb == 'AUTH':
            token = command.split(' ')[2] if len(command.split(' ')) > 2 else None
            if token is None:
                say('334 '); token = stream.readline().decode().strip()
            good = tls and base64.b64decode(token).decode().split('\0')[1:] == ['pengirim', password]
            say('235 ok' if good else '535 ditolak')
        elif verb == 'DATA':
            say('354 lanjut'); body = b''
            while (part := stream.readline()) != b'.\r\n':
                body += part
            name = os.path.join(folder, str(time.time_ns()))
            with open(name + '.tmp', 'wb') as file: file.write(body)
            os.rename(name + '.tmp', name + '.eml'); say('250 diterima')
        elif verb == 'QUIT':
            say('221 selesai'); return
        else:
            say('250 ok')

def listen(handler):
    server = socket.create_server(('127.0.0.1', 0))
    def loop():
        while True:
            connection, _ = server.accept()
            threading.Thread(target=handler, args=(connection,), daemon=True).start()
    threading.Thread(target=loop, daemon=True).start()
    return server.getsockname()[1]

ports = f'{listen(serve)} {listen(lambda connection: time.sleep(600))}\n'
with open(os.path.join(folder, '..', 'ports.tmp'), 'w') as file: file.write(ports)
os.rename(os.path.join(folder, '..', 'ports.tmp'), os.path.join(folder, '..', 'ports'))
time.sleep(600)
PY
python3 "$tmp/smtp.py" "$mail" "$tmp/cert.pem" "$tmp/key.pem" "$secret" & smtp_pid=$!
for _ in $(seq 1 50); do [[ -s "$tmp/ports" ]] && break; sleep 0.1; done
read -r smtp_port hang_port < "$tmp/ports"

setelan() { # setelan <penerima> <port> [sandi]
  printf 'SMTP_HOST=localhost\nSMTP_PORT=%s\nSMTP_USER=pengirim\r\nSMTP_PASS=%s\nSMTP_FROM=Svara <kirim@example.org>\nDEPLOY_ALERT_TO=%s\n' "$2" "${3-$secret}" "$1" > "$env_file"
}
# Hanya salinan yang jalurnya dialihkan dan batas waktunya dipendekkan; jangan pernah memakai instalasi host.
sed -e "s@/opt/svara@$tmp/opt/svara@g" -e "s@/var/@$tmp/var/@g" -e "s@/tmp/\\.deploy-run@$tmp/.deploy-run@g" \
  -e 's/max-time = 20/max-time = 4/' "$root/deploy/scripts/deploy-watch.sh" > "$tmp/watch.sh"
grep -q 'max-time = 4' "$tmp/watch.sh" || fail 'batas waktu kirim hilang dari watcher'
tick() { bash "$tmp/watch.sh" >> "$log"; }
lewat_15_menit() { for file in "$run"/svara-deploy-fail-* "$run"/svara-alert-*.coba; do [[ ! -e "$file" ]] || touch -d '16 minutes ago' "$file"; done; }
jumlah() { find "$mail" -name '*.eml' | wc -l; }
percobaan() { wc -l < "$ATTEMPTS"; }
tunggu_email() { for _ in $(seq 1 100); do [[ $(jumlah) -ge $1 ]] && break; sleep 0.1; done; tunggu_diam; [[ $(jumlah) -eq $1 ]] || fail "$2: $(jumlah) email, seharusnya $1"; }
tunggu_diam() { for _ in $(seq 1 100); do grep -qs "${tmp##*/}[/]watch.sh" /proc/[0-9]*/cmdline || return 0; sleep 0.1; done; fail 'pengirim latar belakang tidak pernah selesai'; }
terakhir() { find "$mail" -name '*.eml' | sort | tail -n 1; }
status_kabar() { find "$run" -name 'svara-alert*' | wc -l; }

# 1. Tanpa penerima: berkas status dan perilaku sama dengan watcher sebelum fitur ini ada.
echo gagal > "$OUTCOME"
sha=$(rilis 'Rilis B')
setelan '' "$smtp_port"
tick; tick; lewat_15_menit; tick
rm "$env_file"; lewat_15_menit; tick; tunggu_diam
[[ $(percobaan) -eq 3 && $(jumlah) -eq 0 && $(status_kabar) -eq 0 && ! -s "$ARGV" ]] || fail 'tanpa penerima perilaku watcher berubah'
[[ $(cat "$run/svara-deploy-fail-production") == "$sha" && ! -e "$marker" ]] || fail 'penanda gagal berubah'
! grep -q kabar "$log" || fail 'log berubah tanpa penerima'
echo 'OK: tanpa penerima tidak ada email, berkas status, atau log tambahan; percobaan ulang tetap berjalan'

# 2. Gagal pertama, gagal ulang, lalu pulih.
setelan 'owner@example.org, ops@example.org' "$smtp_port"
lewat_15_menit; tick; tunggu_email 1 'gagal pertama'
grep -q '^Subject: \[Svara\] Deploy produksi gagal: '"${sha:0:7}" "$(terakhir)" && grep -q "$sha" "$(terakhir)" || fail 'isi kabar gagal salah'
lewat_15_menit; tick; lewat_15_menit; tick; tunggu_diam
[[ $(percobaan) -eq 6 ]] || fail 'percobaan ulang berhenti'
tunggu_email 1 'gagal ulang'
echo ok > "$OUTCOME"; lewat_15_menit; tick; tunggu_email 2 'pulih'
grep -q '^Subject: \[Svara\] Deploy produksi berhasil lagi: '"${sha:0:7}" "$(terakhir)" || fail 'isi kabar pulih salah'
[[ $(cat "$marker") == "$sha" && ! -e "$run/svara-deploy-fail-production" ]] || fail 'status sukses tidak dicatat'
tick; tick; tunggu_email 2 'sesudah pulih'
sha=$(rilis 'Rilis C'); tick; tunggu_email 2 'sukses biasa'
echo 'OK: satu email saat gagal, tidak ada email untuk percobaan ulang, satu email saat pulih'

# 3. SHA baru yang gagal mendapat kabarnya sendiri; skrip yang hilang dari commit ikut dikabarkan sekali.
echo gagal > "$OUTCOME"
rilis 'Rilis D' >/dev/null; tick; tunggu_email 3 'SHA lain'
git -C "$repo" rm -q deploy/scripts/deploy-production.sh
sha=$(rilis 'Skrip hilang')
tick; tunggu_email 4 'skrip hilang'; tick; lewat_15_menit; tick; tunggu_email 4 'skrip hilang berulang'
grep -q 'tidak ditemukan di commit' "$(terakhir)" || fail 'sebab skrip hilang tidak disebut'
git -C "$repo" checkout -q HEAD~1 -- deploy
echo ok > "$OUTCOME"; sha=$(rilis 'Rilis E'); tick; tunggu_email 5 'pulih lewat SHA lain'
echo 'OK: tiap SHA dikabarkan sekali, termasuk skrip deploy yang tidak ada'

# 4. SMTP menggantung: hasil deploy, lamanya, dan lock tidak terpengaruh; kiriman dicoba lagi sesudahnya.
echo gagal > "$OUTCOME"; setelan owner@example.org "$hang_port"
sha=$(rilis 'Rilis F'); mulai=$(date +%s%N); sebelum=$(percobaan)
tick
[[ $(( ($(date +%s%N) - mulai) / 1000000 )) -lt 3000 ]] || fail 'SMTP yang menggantung menahan watcher'
[[ $(cat "$run/svara-deploy-fail-production") == "$sha" ]] || fail 'hasil deploy tidak dicatat saat SMTP menggantung'
echo ok > "$OUTCOME"; sha2=$(rilis 'Rilis G'); tick
[[ $(cat "$marker") == "$sha2" && $(percobaan) -eq $((sebelum + 2)) ]] || fail 'kiriman yang menggantung menahan lock'
tunggu_diam; [[ $(jumlah) -eq 5 ]] || fail 'email muncul dari server yang menggantung'
grep -q 'kabar: email gagal dikirim (kode curl' "$log" || fail 'kegagalan kirim tidak dicatat'
echo gagal > "$OUTCOME"; rilis 'Rilis H' >/dev/null; setelan owner@example.org "$smtp_port" sandi-salah
tick; tunggu_diam; [[ $(jumlah) -eq 5 ]] || fail 'email terkirim dengan sandi salah'
setelan owner@example.org "$smtp_port"; tick; tunggu_diam; [[ $(jumlah) -eq 5 ]] || fail 'kiriman gagal diulang tanpa jeda'
lewat_15_menit; tick; tunggu_email 6 'kiriman diulang setelah SMTP pulih'
echo ok > "$OUTCOME"; lewat_15_menit; tick; tunggu_email 7 'pulih setelah SMTP pulih'
echo 'OK: SMTP yang menggantung atau menolak tidak mengubah, menunda, atau mengunci deploy'

# 5. Fetch gagal: gangguan sesaat diam, 30 menit dikabarkan sekali, lalu satu kabar pulih.
mv "$origin" "$origin.mati"
tick; tick; tunggu_email 7 'fetch gagal sesaat'
touch -d '31 minutes ago' "$run/svara-alert-production-fetch.sejak"
tick; tunggu_email 8 'fetch gagal lama'; tick; lewat_15_menit; tick; tunggu_email 8 'fetch gagal berulang'
grep -q 'tidak bisa membaca GitHub' "$(terakhir)" || fail 'isi kabar fetch salah'
mv "$origin.mati" "$origin"
tick; tunggu_email 9 'fetch pulih'; tick; tunggu_email 9 'sesudah fetch pulih'
mv "$origin" "$origin.mati"; tick; tunggu_email 9 'gangguan sesaat berikutnya'; mv "$origin.mati" "$origin"
echo 'OK: fetch baru dikabarkan setelah 30 menit, sekali, dan sekali lagi saat pulih'

# Uji manual setelan berjalan walau lock dipegang dan tidak menyentuh deploy.
rilis 'Rilis I' >/dev/null; sebelum=$(percobaan)
( exec 8>>"$run/svara-deploy-watch.lock"; flock -xn 8; bash "$tmp/watch.sh" --uji-kabar >> "$log" 8>&- ) || fail 'uji kabar gagal'
tunggu_email 10 'uji kabar'; [[ $(percobaan) -eq $sebelum ]] || fail 'uji kabar menjalankan deploy'
setelan '' "$smtp_port"; if bash "$tmp/watch.sh" --uji-kabar >> "$log"; then fail 'uji kabar tanpa penerima dianggap berhasil'; fi
echo 'OK: --uji-kabar hanya mengirim email uji'

# 6. Rahasia tidak bocor ke log, argumen proses, isi email, atau berkas sisa.
[[ $(wc -l < "$ARGV") -ge 9 && $(sort -u "$ARGV") == '-q --config -' ]] || fail 'argumen curl tidak seperti yang diharapkan'
! grep -rqF "$secret" "$log" "$ARGV" "$mail" "$run" || fail 'sandi SMTP bocor'
! grep -rq 'TOKEN-RAHASIA' "$mail" || fail 'keluaran deploy masuk ke email'
[[ -z $(find "$run" -name 'svara-alert.??????') ]] || fail 'berkas pesan tertinggal'
echo 'OK: kredensial dan keluaran deploy tidak muncul di log, argumen proses, atau email'
