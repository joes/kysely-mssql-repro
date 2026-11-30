# Kysely MSSQL reproductions

- `2208-rollback-hides-error.mjs` ([kysely#2208](https://github.com/kysely-org/kysely/issues/2208)): with `abortTransactionOnError: true`, a unique violation and a deadlock inside `db.transaction().execute()` both come out as 3903.
- `2208-writes-after-abort.mjs` ([kysely#2208](https://github.com/kysely-org/kysely/issues/2208)): a callback that catches the error and keeps writing on `trx` leaves its later rows committed, and a controlled transaction still says `isRolledBack` false.
- `isolation-level-stays.mjs`: the isolation level of a transaction stays on the pooled connection (same spid), for all four levels, after a commit and after a rollback. After snapshot, a plain update then fails with 3960.
- `failed-reset-loses-slot.mjs`: with `resetConnectionsOnRelease: true`, a connection the server ended never gives its pool place back.

Each script runs alone too (`node isolation-level-stays.mjs`) and exits 1 when it reproduces, 0 when it does not, 2 when the setup is wrong.

```sh
npm ci
docker compose -p kysely-mssql-repro up -d --wait
npm run all
docker compose -p kysely-mssql-repro down -v
```

Two optional environment variables:

- `MSSQL_PORT` (default `21433`): the host port, if 21433 is taken. `docker compose` and the scripts both read it, so export it in the shell you run both from. A `.env` file only reaches `docker compose`.
- `MSSQL_TAG` (default `2019-CU30-ubuntu-20.04`): the SQL Server image tag, read by `docker compose` only. `latest` is Kysely's CI image. SQL Server 2019 or newer is required.

All four reproduce 10 times of 10 on each of these (Node 24.22.2, kysely 0.29.9, tarn 3.1.2):

| SQL Server | tedious 20.4.2 | tedious 20.3.9 |
| --- | --- | --- |
| 2019-CU30-ubuntu-20.04 (15.0.4415.2) | REPRODUCED | REPRODUCED |
| latest (17.0.5065.9) | REPRODUCED | REPRODUCED |

`isolation-level-stays.mjs` on 2019-CU30: not reproduced with kysely 0.27.6, reproduced with 0.28.2 and 0.29.9.

```
$ node 2208-rollback-hides-error.mjs
SQL Server 15.0.4415.2, kysely 0.29.9, tedious 20.4.2
NOT AS EXPECTED  unique violation inside db.transaction().execute(): expected error 2601, got error 3903
NOT AS EXPECTED  deadlock victim inside db.transaction().execute(): expected error 1205, got error 3903
REPRODUCED

$ node 2208-writes-after-abort.mjs
SQL Server 15.0.4415.2, kysely 0.29.9, tedious 20.4.2
NOT AS EXPECTED  callback: a statement on trx after the caught 2601: expected rejected, got ran with @@trancount = 0
  execute() answered: error 3903
NOT AS EXPECTED  callback: rows 2 and 4 of the failed transaction in the table: expected none, got 4
NOT AS EXPECTED  controlled: trx.isRolledBack after the caught 2601: expected true, got false
NOT AS EXPECTED  controlled: a statement on trx after it: expected rejected, got ran with @@trancount = 0
  commit() answered: error 3902
NOT AS EXPECTED  controlled: rows 2 and 4 of the failed transaction in the table: expected none, got 4
REPRODUCED

$ node isolation-level-stays.mjs
SQL Server 15.0.4415.2, kysely 0.29.9, tedious 20.4.2
levels: 1 read uncommitted, 2 read committed, 3 repeatable read, 4 serializable, 5 snapshot
NOT AS EXPECTED  read uncommitted, after a commit, spid 53 -> 53: level: expected 2, got 1
NOT AS EXPECTED  read uncommitted, after a rollback, spid 53 -> 53: level: expected 2, got 1
NOT AS EXPECTED  repeatable read, after a commit, spid 53 -> 53: level: expected 2, got 3
NOT AS EXPECTED  repeatable read, after a rollback, spid 53 -> 53: level: expected 2, got 3
NOT AS EXPECTED  serializable, after a commit, spid 53 -> 53: level: expected 2, got 4
NOT AS EXPECTED  serializable, after a rollback, spid 53 -> 53: level: expected 2, got 4
NOT AS EXPECTED  snapshot, after a commit, spid 53 -> 53: level: expected 2, got 5
NOT AS EXPECTED  snapshot, after a rollback, spid 53 -> 53: level: expected 2, got 5
as expected      snapshot, after a commit, resetConnectionsOnRelease: true, spid 53 -> 53: level: expected 2, got 2
NOT AS EXPECTED  snapshot, after a commit, spid 53 -> 53: level: expected 2, got 5
NOT AS EXPECTED  a plain update on that connection that waited for another writer: expected updated, got error 3960
REPRODUCED

$ node failed-reset-loses-slot.mjs
SQL Server 15.0.4415.2, kysely 0.29.9, tedious 20.4.2
  kysely logged: Connection lost - socket hang up
  connection 1 ended by the server, release answered: resolved
  kysely logged: Connection lost - socket hang up
  connection 2 ended by the server, release answered: resolved
as expected      resetConnectionsOnRelease: false, a query on the pool (max 2) after that: expected answers, got answers
  kysely logged: Connection lost - socket hang up
  connection 1 ended by the server, release answered: Error: Requests can only be made in the LoggedIn state, not the Final state
  kysely logged: Connection lost - socket hang up
  connection 2 ended by the server, release answered: Error: Requests can only be made in the LoggedIn state, not the Final state
NOT AS EXPECTED  resetConnectionsOnRelease: true, a query on the pool (max 2) after that: expected answers, got Error: operation timed out for an unknown reason
REPRODUCED
```
