# Results of manual checks

The [user stories](user-stories.md#shared-rules-and-quality) say how a criterion without a test is checked.
This page says when that was done and what came out. Add a row for each run and keep the old ones. A criterion
marked "manual" or "review" that is not here has no recorded result: count it as UNVERIFIED.

| Criterion      | Date        | Commit                   | Checked by | Result                                                                              |
| -------------- | ----------- | ------------------------ | ---------- | ----------------------------------------------------------------------------------- |
| NFR-REL-04-AC1 | Jan 1, 2027 | 2b0e62a                  | AI agent   | PASS on demo data, with [two problems in the script](#nfr-rel-04-ac1)               |
| NFR-REL-04-AC1 | Jan 1, 2027 | 2b0e62a + the script fix | AI agent   | PASS on demo data, with the script run as documented                                |
| NFR-SEC-01-AC1 | Jan 1, 2027 | —                        | AI agent   | PASS: the four apps and the API redirect to `https://` ([details](#nfr-sec-01-ac1)) |

## NFR-REL-04-AC1

**Steps:** in a temporary PostgreSQL 17 server, run the migrations and the seed in one database, back it up with
`infra/scripts/backup-db.sh`, restore the file into a second, empty database with `psql -v ON_ERROR_STOP=1`, then
compare the two.

**Result:** in both runs the restore had no errors. Both databases have 172 ledger entries, 86 ledger transactions
and 9 wallets with the same content, so all balances match. Every other table has the same number of rows. In the
restored database every balance equals the sum of its ledger entries.

**Problems found in the first run, fixed before the second:**

1. The script failed with the `DATABASE_URL` form of `apps/api/.env.example`, because `pg_dump` refuses
   `?schema=public`, and left an empty `.sql.gz` that looked like a backup. It now drops that setting, and a failed
   dump leaves no file.
2. The file was not executable, so the cron line in its header ended in "permission denied".

`scripts/backup-db.test.mjs` checks both in CI, with a stand-in for `pg_dump`. The restore itself stays manual.

**Not checked:** the live database, which was not running; PostgreSQL 16, which `docker-compose.yml` uses; and the
daily schedule of NFR-REL-04.

## NFR-SEC-01-AC1

**Steps:** request `/` and a path under `/api/v1` over `http://` with `curl`, without following redirects. The API
was called on its four public addresses, as a browser outside the host's own network would.

| Host                      | Answer to `http://` |
| ------------------------- | ------------------- |
| `scoin-pos.vercel.app`    | 308 to `https://`   |
| `scoin-parent.vercel.app` | 308 to `https://`   |
| `scoin-kiosk.vercel.app`  | 308 to `https://`   |
| `scoin-admin.vercel.app`  | 308 to `https://`   |
| `huydu.tail3e013b.ts.net` | 302 to `https://`   |

**Not checked:** the VPS stack in `docker-compose.staging.yml`, which is not deployed.
