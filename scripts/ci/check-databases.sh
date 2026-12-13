#!/usr/bin/env bash
set -euo pipefail

mysql_image=${CI_MYSQL_IMAGE:-mysql:8.4}
postgres_image=${CI_POSTGRES_IMAGE:-postgres:16.15}
export GOMAXPROCS=${GOMAXPROCS:-2}

mysql=$(docker run -d --rm -p 127.0.0.1::3306 -e MYSQL_ROOT_PASSWORD=ci_root -e MYSQL_DATABASE=newapi_ci \
    -e MYSQL_USER=newapi -e MYSQL_PASSWORD=ci_database "$mysql_image")
postgres=''
scratch=$(mktemp -d)
trap 'docker stop "$mysql" ${postgres:+"$postgres"} >/dev/null; python3 -c "import shutil,sys; shutil.rmtree(sys.argv[1])" "$scratch"' EXIT
postgres=$(docker run -d --rm -p 127.0.0.1::5432 -e POSTGRES_USER=newapi -e POSTGRES_PASSWORD=ci_database \
    -e POSTGRES_DB=newapi_ci "$postgres_image")
for ((i = 0; i < 90; i++)); do
    if docker exec "$mysql" mysql -h127.0.0.1 -unewapi -pci_database newapi_ci -se 'SELECT 1' >/dev/null 2>&1 &&
        docker exec "$postgres" pg_isready -h 127.0.0.1 -U newapi -d newapi_ci >/dev/null; then
        break
    fi
    sleep 1
done
(( i < 90 )) || { echo 'CI databases did not become ready' >&2; exit 1; }
docker exec "$mysql" mysql -h127.0.0.1 -unewapi -pci_database newapi_ci -se 'SELECT VERSION()'
docker exec "$postgres" psql -U newapi -d newapi_ci -Atc 'SHOW server_version'
export TEST_MYSQL_DSN="newapi:ci_database@tcp($(docker port "$mysql" 3306/tcp))/newapi_ci?parseTime=true"
export TEST_POSTGRES_DSN="postgresql://newapi:ci_database@$(docker port "$postgres" 5432/tcp)/newapi_ci?sslmode=disable"

# Model contract tests create a new schema in this disposable container.
docker exec -i "$mysql" mysql --protocol=socket -uroot -pci_root <<'SQL'
GRANT ALL PRIVILEGES ON `newapi\_audit\_%`.* TO 'newapi'@'%';
SQL

# Run packages serially because the dialect fixtures use some fixed table names.
GOWORK=off go test -p 1 -count=1 -v ./model -run '^Test(MigrationSchemaStability|RiceAdmissionDatabaseMatrix)$'
GOWORK=off go test -p 1 -count=1 -v ./controller -run '^TestTokenMigrationFromChar48ToVarchar128(MySQL|Postgres)?$'
GOWORK=off go test -p 1 -count=1 -v ./controller -run '^TestModelManagementDatabaseMatrix$/^(sqlite|mysql|postgres)$/^metadata_keeps_pricing_and_channel_identity$'

if [[ ${1:-} == --contracts-only ]]; then
    exit 0
fi
baseline=${UPGRADE_BASE_SHA:?Set UPGRADE_BASE_SHA to the full commit SHA of the previous application}
[[ $baseline =~ ^[0-9a-f]{40}$ ]]
mkdir -p "$scratch/old-source" web/dist
if [[ ! -e web/dist/index.html ]]; then touch web/dist/index.html; fi
git archive "$baseline" | tar -xf - -C "$scratch/old-source"
mkdir -p "$scratch/old-source/web/dist"
touch "$scratch/old-source/web/dist/index.html"
(cd "$scratch/old-source" && GOWORK=off go build -p 2 -o "$scratch/previous" .)
GOWORK=off go build -p 2 -o "$scratch/candidate" .
python3 -B scripts/ci/rehearse-database-upgrade.py "$scratch" "$scratch/previous" "$scratch/candidate" "$mysql" "$postgres"
