// Replays the mock worker across separate processes. Synthetic data only.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const worker = new URL('./restock-worker.ts', import.meta.url).href
const key = 'synthetic-restart-check'
const output = { trials: 100_000, stockouts: 49_415, totalShortfall: 1_319_085 }
const scratch = mkdtempSync(join(tmpdir(), 'restock-check-'))

// Only the test can see the lost reply. It opens this file after retrying.
const child = `
	import { writeFileSync } from 'node:fs'
	const [url, name, args, lose] = process.argv.slice(2)
	const worker = await import(url)
	const reply = JSON.stringify(worker[name](...JSON.parse(args)))
	if (lose) writeFileSync('lost.json', reply)
	else process.stdout.write(reply)
`

function run(name, args = [], lose = false) {
	const result = spawnSync(
		process.execPath,
		[
			'--experimental-strip-types',
			'--input-type=module',
			'-',
			worker,
			name,
			JSON.stringify(args),
			lose ? 'lose' : '',
		],
		{
			cwd: scratch,
			// The test environment would put each process in its own in-memory database.
			env: { NODE_ENV: 'development', NODE_NO_WARNINGS: '1' },
			encoding: 'utf8',
			input: child,
			timeout: 30_000,
		},
	)
	assert.ifError(result.error)
	assert.equal(result.status, 0, result.stderr || `${name} did not exit cleanly`)
	assert.equal(result.stderr, '')
	const reply = result.stdout ? JSON.parse(result.stdout) : undefined
	return { reply, log: (text) => console.log(`[pid ${result.pid}] ${text}`) }
}

function cli(...args) {
	const result = spawnSync(
		process.execPath,
		['--experimental-strip-types', fileURLToPath(worker), ...args],
		{
			cwd: scratch,
			env: { NODE_ENV: 'development', NODE_NO_WARNINGS: '1' },
			encoding: 'utf8',
			timeout: 30_000,
		},
	)
	assert.ifError(result.error)
	return result
}

try {
	// A different checkout or missing disk must not look like an idle worker.
	const missing = cli()
	assert.equal(missing.status, 1)
	assert.match(missing.stderr, /Missing \.cache\/restock\.db/)
	const id = 'run_' + '0'.repeat(32)
	assert.equal(cli('--run', id).status, 1)
	assert.equal(run('lookup', [id]).reply, null)
	const file = join(scratch, '.cache', 'restock.db')
	assert.equal(existsSync(file), false)

	// A first request can create a queue only in a clean directory.
	mkdirSync(join(scratch, '.cache'), { recursive: true })
	for (const suffix of ['-journal', '-wal', '-shm']) {
		writeFileSync(file + suffix, 'keep')
		assert.throws(() => run('accept', [key, 300]), /Missing \.cache\/restock\.db/)
		assert.equal(existsSync(file), false)
		assert.equal(readFileSync(file + suffix, 'utf8'), 'keep')
		rmSync(file + suffix)
	}

	const first = run('accept', [key, 300], true)
	assert.equal(first.reply, undefined)
	first.log('accepted 300 units and exited before returning a receipt')

	const work = run('workNext')
	assert.deepEqual(work.reply, output)
	work.log('found a shortfall in 49,415 of 100,000 simulated months')

	const replay = run('accept', [key, 300])
	const lost = JSON.parse(readFileSync(join(scratch, 'lost.json'), 'utf8'))
	assert.equal(lost.first, true)
	assert.match(lost.id, /^run_[0-9a-f]{32}$/)
	assert.deepEqual(replay.reply, { id: lost.id, first: false })
	replay.log(`retried the same key and recovered ${lost.id}`)

	const saved = run('lookup', [lost.id])
	assert.equal(saved.reply?.id, lost.id)
	assert.equal(saved.reply.status, 'succeeded')
	assert.ok(saved.reply.finishedAt)
	assert.deepEqual(saved.reply.output, output)
	saved.log('read the saved result')

	const changed = run('accept', [key, 301])
	assert.equal(changed.reply, null)
	changed.log('refused 301 units under the same key')

	const after = run('lookup', [lost.id])
	assert.deepEqual(after.reply, saved.reply)
	after.log('verified the original result was unchanged')

	// The second shop can finish its own forecast without taking the first one.
	const older = run('accept', ['older-shop', 0]).reply
	const mine = run('accept', ['second-shop', 600]).reply
	assert.equal(cli('--run', mine.id).status, 0)
	assert.equal(run('lookup', [mine.id]).reply.output.stockouts, 0)
	assert.equal(cli('--run', mine.id).stdout.trim(), 'already finished')
	assert.equal(cli('--run').status, 1)
	assert.equal(cli('--run', 'run_' + '0'.repeat(32)).status, 1)
	assert.equal(run('lookup', [older.id]).reply.status, 'queued')
	assert.equal(cli().status, 0)
	assert.equal(run('lookup', [older.id]).reply.output.stockouts, 100_000)

	const rest = run('workNext')
	assert.equal(rest.reply, 'idle')
	rest.log('found no work left in the queue')
} finally {
	rmSync(scratch, { recursive: true, force: true })
}
console.log('Restart check passed. Temporary files removed.')
