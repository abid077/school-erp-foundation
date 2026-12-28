# School ERP and ERPNext trial

This branch adds a separate ERPNext Desk and a Frappe policy app. It does not migrate Supabase, synchronise data, share authentication, or replace the existing finance screens. Do not double-enter real transactions. Use a fresh trial site.

## Runtime

The trial uses the upstream version-15 branches at the following revisions.

| App | Version | Revision |
| --- | --- | --- |
| [Frappe](https://github.com/frappe/frappe) | 15.132.1 | bbf0eab21ae92782fca79434a4aea45627759115 |
| [ERPNext](https://github.com/frappe/erpnext) | 15.129.5 | 208e9fd2b8e773413d5ff00c86dc39283496d8f7 |

Use a new Linux Bench with Python 3.12, MariaDB, Redis, Node, Yarn Classic and the Frappe system dependencies. Keep the original app licenses. On a development machine with Bench and prerequisites installed, prepare the two pinned checkouts as follows. Change the path to the School ERP repository as needed.

```bash
school_repo="$PWD"
bench init --frappe-branch version-15 --python python3.12 --skip-assets school-trial
cd school-trial
bench get-app --branch version-15 --skip-assets https://github.com/frappe/erpnext.git
git -C apps/frappe fetch origin bbf0eab21ae92782fca79434a4aea45627759115
git -C apps/frappe checkout --detach bbf0eab21ae92782fca79434a4aea45627759115
git -C apps/erpnext fetch origin 208e9fd2b8e773413d5ff00c86dc39283496d8f7
git -C apps/erpnext checkout --detach 208e9fd2b8e773413d5ff00c86dc39283496d8f7
bench setup requirements
```

Run the Bench Redis services and MariaDB, then from the new bench run the trial installer. It prompts for database and Administrator credentials. Keep these out of source control.

```bash
bash "$school_repo/school_services/install-trial.sh"
bench start
```

Open http://school.localhost:8000 and finish setup using test data. To enable the optional account-menu link, set VITE_ERPNEXT_ORIGIN to the ERPNext HTTPS origin or http://school.localhost:8000 in local development, then rebuild the School ERP frontend. An unset origin hides the link. No credentials or company IDs are passed. Signing out of one app leaves the other session intact.

## Scope

Stock tables remain installed for upstream compatibility. Ordinary users should not see the Stock workspace. Workspace Managers can see hidden workspaces. Item and invoice controls default to non-stock. Document hooks reject stock items, stock updates and core inventory movements, including stock ledger inserts. This is not removal of every Stock report, link, permission or configuration page. The policy applies to the Frappe document lifecycle, not direct SQL or privileged code bypassing hooks.

Use service items. Stock-dependent manufacturing, fulfilment, POS, receiving and subcontracting flows may be unavailable. Do not use this trial to manage physical goods. Run the smoke checks after any upgrade and test the required workflows end to end before rollout. The smoke checks cover metadata and hooks only.
