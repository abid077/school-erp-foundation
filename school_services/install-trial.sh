#!/usr/bin/env bash
# Run from a clean v15 Bench with MariaDB and Redis running.
set -euo pipefail
test -f sites/apps.txt && test -x env/bin/python || { echo "Run from a Bench directory"; exit 1; }
source_dir=$(cd "$(dirname "$0")" && pwd)
test ! -e sites/school.localhost || { echo "Site already exists, stopping"; exit 1; }
test ! -e apps/school_services || { echo "App directory exists, stopping"; exit 1; }
check_version() {
  test "$(git -C "apps/$1" rev-parse HEAD)" = "$2" || { echo "Unexpected $1 revision"; exit 1; }
}
check_version frappe bbf0eab21ae92782fca79434a4aea45627759115
check_version erpnext 208e9fd2b8e773413d5ff00c86dc39283496d8f7
mkdir apps/school_services
cp -R "$source_dir/school_services" "$source_dir/pyproject.toml" apps/school_services/
env/bin/python -m pip install --no-deps -e apps/school_services
grep -qxF school_services sites/apps.txt || printf '\nschool_services\n' >> sites/apps.txt
bench build --apps frappe,erpnext
bench new-site school.localhost --install-app erpnext --install-app school_services
bench --site school.localhost execute school_services.verify.run
