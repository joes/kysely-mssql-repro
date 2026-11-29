// kysely#2208: with abortTransactionOnError, the server has already rolled back when a statement fails,
// Kysely's own rollback then fails with 3903, and that error replaces the one the statement raised.
import { make, sql, describe, check, run, spid, blocked } from './db.mjs'

await run(async (admin) => {
  await sql`drop table if exists unique_test; create table unique_test (id int primary key, k int)`.execute(admin)
  await sql`create unique index ux_k on unique_test (k); insert into unique_test values (1, 1)`.execute(admin)
  await sql`drop table if exists deadlock_test; create table deadlock_test (id int primary key, v int)`.execute(admin)
  await sql`insert into deadlock_test values (1, 0), (2, 0)`.execute(admin)
  const db = make({ tedious: { abortTransactionOnError: true } })
  const other = make({ tedious: { abortTransactionOnError: true } })

  const duplicate = await db
    .transaction()
    .execute((trx) => sql`insert into unique_test values (2, 1)`.execute(trx))
    .then(() => 'resolved', describe)
  check('unique violation inside db.transaction().execute()', 'error 2601', duplicate)

  const victimSpid = await spid(db)
  const holder = await other.startTransaction().execute()
  await sql`update deadlock_test set v = 1 where id = 2`.execute(holder)
  const victim = db
    .transaction()
    .execute(async (trx) => {
      await sql`update deadlock_test set v = 1 where id = 1`.execute(trx)
      // in the same batch: each statement runs in sp_executesql, and a SET ends with it
      await sql`set deadlock_priority low; update deadlock_test set v = 1 where id = 2`.execute(trx)
    })
    .then(() => 'resolved', describe)
  await blocked(admin, victimSpid, await spid(holder))
  await sql`update deadlock_test set v = 2 where id = 1`.execute(holder)
  await holder.commit().execute()
  check('deadlock victim inside db.transaction().execute()', 'error 1205', await victim)
})
