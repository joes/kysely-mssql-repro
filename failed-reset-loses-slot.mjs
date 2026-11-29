// With resetConnectionsOnRelease: true, releaseConnection() awaits the reset and only then gives the
// connection back to the pool. When the server has ended the connection the reset fails, and the pool place is gone.
import { once } from 'node:events'
import { make, sql, describe, check, run, spid } from './db.mjs'

await run(async (admin) => {
  console.error = (error) => console.log(`  kysely logged: ${error.message}`) // instead of a full stack trace

  for (const resetConnectionsOnRelease of [false, true]) {
    const connections = []
    const db = make({
      resetConnectionsOnRelease,
      pool: { max: 2, acquireTimeoutMillis: 3000 },
      onConnection: (connection) => connections.push(connection),
    })
    for (let i = 0; i < 2; i++) {
      const released = await db
        .connection()
        .execute(async (conn) => {
          const ended = once(connections.at(-1), 'end')
          await sql.raw(`kill ${await spid(conn)}`).execute(admin)
          await ended
        })
        .then(() => 'resolved', describe)
      console.log(`  connection ${i + 1} ended by the server, release answered: ${released}`)
    }
    const answer = await sql`select 1 as x`.execute(db).then(() => 'answers', describe)
    check(`resetConnectionsOnRelease: ${resetConnectionsOnRelease}, a query on the pool (max 2) after that`, 'answers', answer)
  }
})
