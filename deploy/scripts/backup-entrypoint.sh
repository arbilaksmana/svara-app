#!/bin/sh
# Membuat crontab supercronic dari BACKUP_SCHEDULE lalu menjalankannya sebagai PID 1.
set -eu

schedule=${BACKUP_SCHEDULE:-0 3 * * *}
# crontab lima field + perintah. awk dipakai agar tanda * tidak mengembang sebagai glob shell.
fields=$(printf '%s' "$schedule" | awk '{ print NF }')
if [ "$fields" != "5" ]; then
  printf '%s\n' '[backup] ERROR BACKUP_SCHEDULE harus lima field cron, contoh: 0 3 * * *' >&2
  exit 1
fi

printf '%s /usr/local/bin/svara-backup\n' "$schedule" > /tmp/svara-backup.cron
chmod 600 /tmp/svara-backup.cron
printf '[backup] scheduler aktif (UTC): %s\n' "$schedule"
exec supercronic /tmp/svara-backup.cron
