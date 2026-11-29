import { readFileSync } from 'node:fs'
import { Kysely, MssqlDialect, sql } from 'kysely'
import * as Tarn from 'tarn'
import * as Tedious from 'tedious'

export { sql }

const port = Number(process.env.MSSQL_PORT ?? 21433)
const password = 'Repro_Passw0rd' // local-only, the same as in docker-compose.yml

export function make({ tedious = {}, pool = {}, database = 'repro', onConnection, ...dialect } = {}) {
  return new Kysely({
    dialect: new MssqlDialect({
      ...dialect,
      tarn: { ...Tarn, options: { min: 0, max: 1, ...pool } },
      tedious: {
        ...Tedious,
        connectionFactory: () => {
          const connection = new Tedious.Connection({
            server: '127.0.0.1',
            authentication: { type: 'default', options: { userName: 'sa', password } },
            options: { port, database, trustServerCertificate: true, ...tedious },
          })
          onConnection?.(connection)
          return connection
        },
      },
    }),
  })
}

export const spid = async (executor) => (await sql`select @@spid as spid`.execute(executor)).rows[0].spid

// wait until `session` is blocked by `by` (sys.dm_exec_requests), not for a fixed time
export async function blocked(admin, session, by) {
  for (let i = 0; i < 400; i++) {
    const { rows } = await sql`select 1 as x from sys.dm_exec_requests where session_id = ${session} and blocking_session_id = ${by}`.execute(admin)
    if (rows.length) return
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error(`session ${session} was never blocked by ${by}`)
}

export function describe(error) {
  if (Array.isArray(error)) return `array [${error.map(describe).join(', ')}]`
  if (error instanceof AggregateError) return `AggregateError [${error.errors.map(describe).join(', ')}]`
  if (error?.number) return `error ${error.number}`
  return `${error?.name}: ${error?.message}`
}

let failed = 0
export function check(what, expected, got) {
  const ok = expected === got
  if (!ok) failed++
  console.log(`${ok ? 'as expected    ' : 'NOT AS EXPECTED'}  ${what}: expected ${expected}, got ${got}`)
}

const version = (name) => JSON.parse(readFileSync(new URL(`node_modules/${name}/package.json`, import.meta.url))).version

export async function run(main) {
  const admin = make({ database: 'master' })
  try {
    const { rows } = await sql`select cast(serverproperty('ProductVersion') as varchar(20)) as v`.execute(admin)
    if (parseInt(rows[0].v) < 15) throw new Error(`SQL Server ${rows[0].v} is older than 2019`)
    await sql`if db_id('repro') is null create database repro`.execute(admin)
    await sql`alter database repro set allow_snapshot_isolation on`.execute(admin)
    console.log(`SQL Server ${rows[0].v}, kysely ${version('kysely')}, tedious ${version('tedious')}`)
  } catch (error) {
    console.log(`setup failed, nothing was tested: ${describe(error)} (is the server up? see README)`)
    process.exit(2)
  }
  try {
    await main(make({ database: 'repro' }))
  } catch (error) {
    console.log(`could not finish, nothing decided: ${describe(error)}`)
    process.exit(2)
  }
  console.log(failed ? 'REPRODUCED' : 'not reproduced')
  process.exit(failed ? 1 : 0)
}
