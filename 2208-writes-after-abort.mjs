// kysely#2208: the callback catches the statement error and goes on writing on trx.
// The server has already rolled back, so the later statements commit on their own.
import { make, sql, describe, check, run } from './db.mjs'

await run(async (admin) => {
  await sql`drop table if exists after_abort; create table after_abort (id int primary key, k int)`.execute(admin)
  await sql`create unique index ux_k on after_abort (k); insert into after_abort values (1, 1)`.execute(admin)
  const db = make({ tedious: { abortTransactionOnError: true } })
  const rows = async () => (await sql`select id from after_abort where id > 1 order by id`.execute(admin)).rows.map((r) => r.id).join(', ') || 'none'
  const later = (trx) => sql`select @@trancount as n`.execute(trx).then((r) => `ran with @@trancount = ${r.rows[0].n}`, () => 'rejected')

  let afterError
  const result = await db
    .transaction()
    .execute(async (trx) => {
      await sql`insert into after_abort values (2, 2)`.execute(trx)
      await sql`insert into after_abort values (3, 1)`.execute(trx).catch(() => {})
      afterError = await later(trx)
      await sql`insert into after_abort values (4, 4)`.execute(trx)
    })
    .then(() => 'resolved', describe)
  check('callback: a statement on trx after the caught 2601', 'rejected', afterError)
  console.log(`  execute() answered: ${result}`)
  check('callback: rows 2 and 4 of the failed transaction in the table', 'none', await rows())

  await sql`delete from after_abort where id > 1`.execute(admin)
  const trx = await db.startTransaction().execute()
  await sql`insert into after_abort values (2, 2)`.execute(trx)
  await sql`insert into after_abort values (3, 1)`.execute(trx).catch(() => {})
  check('controlled: trx.isRolledBack after the caught 2601', 'true', String(trx.isRolledBack))
  check('controlled: a statement on trx after it', 'rejected', await later(trx))
  await sql`insert into after_abort values (4, 4)`.execute(trx).catch(() => {})
  console.log(`  commit() answered: ${await trx.commit().execute().then(() => 'resolved', describe)}`)
  if (!trx.isCommitted && !trx.isRolledBack) await trx.rollback().execute().catch(() => {})
  check('controlled: rows 2 and 4 of the failed transaction in the table', 'none', await rows())
})
