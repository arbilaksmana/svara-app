# Di-source oleh deploy-production.sh dan deploy-staging.sh dari repo yang sudah berada di commit target.
#
# tunggu_layanan <awalan log> <layanan wajib...>
# Memakai array DC milik pemanggil. Berhasil bila api dan web sehat, layanan wajib lain berjalan, dan tidak ada
# container yang restart selama 15 detik terakhir. Gagal setelah 3 menit; `docker compose up -d` sendiri tetap
# exit 0 walau container berhenti atau terus restart sesudahnya.
tunggu_layanan() {
  local awalan="$1" layanan id status restart health n masalah hitungan sebelumnya="" stabil=0
  shift
  local -a wajib=("$@") ids=()
  for layanan in "${wajib[@]}"; do
    id=$("${DC[@]}" ps -aq "$layanan" | head -n 1) || id=""
    if [ -z "$id" ]; then
      echo "$awalan ERROR: container $layanan tidak ada" >&2
      return 1
    fi
    ids+=("$id")
  done

  for _ in $(seq 1 90); do
    n=0 masalah="" hitungan=""
    while read -r status restart health; do
      layanan=${wajib[n]}
      n=$((n + 1))
      hitungan+="$restart "
      if [ "$status" != running ]; then
        masalah+=" $layanan($status)"
      elif [[ $layanan == api || $layanan == web ]] && [ "$health" != healthy ]; then
        masalah+=" $layanan($health)"
      fi
    done < <(docker inspect --format '{{.State.Status}} {{.RestartCount}} {{if .State.Health}}{{.State.Health.Status}}{{else}}tanpa-healthcheck{{end}}' "${ids[@]}" 2>/dev/null)
    [ "$n" -eq "${#wajib[@]}" ] || masalah+=" container-hilang"
    if [ -z "$masalah" ] && [ "$hitungan" = "$sebelumnya" ]; then stabil=$((stabil + 1)); else stabil=0; fi
    if [ "$stabil" -ge 8 ]; then
      echo "$awalan layanan sehat: ${wajib[*]}"
      return 0
    fi
    sebelumnya=$hitungan
    sleep 2
  done

  echo "$awalan ERROR: layanan belum sehat dalam 3 menit:${masalah:- container terus restart (jumlah restart $hitungan)}" >&2
  for n in "${!wajib[@]}"; do
    echo "--- ${wajib[n]}: $(docker inspect --format '{{.State.Status}}, restart {{.RestartCount}}x' "${ids[n]}" 2>&1)" >&2
    case "$masalah" in *" ${wajib[n]}("*|"") docker logs "${ids[n]}" --tail 20 >&2 || true ;; esac
  done
  return 1
}
