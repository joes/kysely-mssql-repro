import { spawnSync } from 'node:child_process'

const scripts = ['2208-rollback-hides-error.mjs', '2208-writes-after-abort.mjs', 'isolation-level-stays.mjs', 'failed-reset-loses-slot.mjs']
const outcome = { 0: 'not reproduced', 1: 'REPRODUCED', 2: 'setup failed' }
const results = scripts.map((script) => {
  console.log(`\n$ node ${script}`)
  const { status } = spawnSync(process.execPath, [script], { stdio: 'inherit' })
  return `${outcome[status] ?? `exit ${status}`}: ${script}`
})
console.log(`\n${results.join('\n')}`)
