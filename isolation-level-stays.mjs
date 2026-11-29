// Since 0.28 connections are not reset on release, so the isolation level of a transaction
// stays on the pooled connection, and a later plain update runs under snapshot isolation.
import { make, sql, describe, check, run, spid, blocked } from './db.mjs'

const level = async (db) =>
  (await sql`select transaction_isolation_level as l from sys.dm_exec_sessions where session_id = @@spid`.execute(db)).rows[0].l

async function round(name, config, fail) {
  const db = make(config) // a pool of one connection
  const before = { spid: await spid(db), level: await level(db) }
  await db
    .transaction()
    .setIsolationLevel('snapshot')
    .execute(async (trx) => {
      await sql`select v from isolation_test`.execute(trx)
      if (fail) throw new Error('roll back')
    })
    .catch(() => {})
  const after = { spid: await spid(db), level: await level(db) }
  const what = `${name}, spid ${before.spid} -> ${after.spid}: isolation level (2 read committed, 5 snapshot)`
  check(what, String(before.level), String(after.level))
  return db
}

await run(async (admin) => {
  await sql`drop table if exists isolation_test; create table isolation_test (id int primary key, v int)`.execute(admin)
  await sql`insert into isolation_test values (1, 0)`.execute(admin)
  await (await round('after a commit, resetConnectionsOnRelease: true', { resetConnectionsOnRelease: true })).destroy()
  await (await round('after a rollback', {}, true)).destroy()
  const db = await round('after a commit', {})

  const writer = make()
  const dbSpid = await spid(db)
  let update
  await writer.transaction().execute(async (trx) => {
    await sql`update isolation_test set v = 1 where id = 1`.execute(trx)
    update = sql`update isolation_test set v = 2 where id = 1`.execute(db).then(() => 'updated', describe)
    await blocked(admin, dbSpid, await spid(trx))
  })
  check('a plain update on that connection that waited for another writer', 'updated', await update)
})
