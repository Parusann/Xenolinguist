#!/usr/bin/env bash
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${CI:-}" == true ]]
cd "${XENO_RESEARCH_ROOT:?}"
mkdir -p runtime/restic runtime/postgres/pgsql/bin cache/restic data/atlas-backups
curl --fail --location --retry 3 --silent --show-error \
  https://github.com/restic/restic/releases/download/v0.19.1/restic_0.19.1_linux_amd64.bz2 -o runtime/restic/restic.bz2
echo 'f415415624dcc452f2a02b8c33641791a8c6d6d3b65bbb3543fcf9a25151585c  runtime/restic/restic.bz2' | sha256sum -c -
bzip2 -d runtime/restic/restic.bz2
chmod 700 runtime/restic/restic

# Use the exact service image for both client programs, independent of the runner's installed PostgreSQL major.
for tool in pg_dump pg_restore; do
  cat > "runtime/postgres/pgsql/bin/$tool" <<'CLIENT'
#!/usr/bin/env bash
set -euo pipefail
exec docker run --rm --network host --user "$(id -u):$(id -g)" \
  -e PGHOST -e PGPORT -e PGUSER -e PGPASSWORD -e PGDATABASE -e PGCONNECT_TIMEOUT -e PGCLIENTENCODING \
  --volume "$XENO_RESEARCH_ROOT/data/atlas-backups:$XENO_RESEARCH_ROOT/data/atlas-backups" \
  --volume "$XENO_RESEARCH_ROOT/temp:$XENO_RESEARCH_ROOT/temp" \
  --entrypoint "$(basename "$0")" postgres:17.11@sha256:748a18a54d3842d43bc156f0840d78029b8d349e0feca98c12b9c4ce3404a6b3 "$@"
CLIENT
  chmod 700 "runtime/postgres/pgsql/bin/$tool"
done
mkdir -p temp
