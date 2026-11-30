// Since 0.28 connections are not reset on release, so the isolation level of a transaction
// stays on the pooled connection, and a later plain update runs under snapshot isolation.
import { make, sql, describe, check, run, spid, blocked } from './db.mjs'

const level = async (db) =>
  (await sql`select transaction_isolation_level as l from sys.dm_exec_sessions where session_id = @@spid`.execute(db)).rows[0].l

async function round(isolation, end, config) {
  const db = make(config) // a pool of one connection
  const before = { spid: await spid(db), level: await level(db) }
  await db
    .transaction()
    .setIsolationLevel(isolation)
    .execute(async (trx) => {
      await sql`select v from isolation_test`.execute(trx)
      if (end === 'rollback') throw new Error('roll back')
    })
    .catch(() => {})
  const after = { spid: await spid(db), level: await level(db) }
  const reset = config?.resetConnectionsOnRelease ? ', resetConnectionsOnRelease: true' : ''
  check(`${isolation}, after a ${end}${reset}, spid ${before.spid} -> ${after.spid}: level`, String(before.level), String(after.level))
  return db
}

await run(async (admin) => {
  await sql`drop table if exists isolation_test; create table isolation_test (id int primary key, v int)`.execute(admin)
  await sql`insert into isolation_test values (1, 0)`.execute(admin)
  console.log('levels: 1 read uncommitted, 2 read committed, 3 repeatable read, 4 serializable, 5 snapshot')
  for (const isolation of ['read uncommitted', 'repeatable read', 'serializable', 'snapshot']) {
    for (const end of ['commit', 'rollback']) await (await round(isolation, end)).destroy()
  }
  await (await round('snapshot', 'commit', { resetConnectionsOnRelease: true })).destroy()

  const db = await round('snapshot', 'commit')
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
