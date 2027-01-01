// Replays the mock worker across separate processes. Synthetic data only.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const worker = new URL('./restock-worker.ts', import.meta.url).href
const key = 'synthetic-restart-check'
const output = { trials: 100_000, stockouts: 49_415, totalShortfall: 1_319_085 }
const [flag, units, ...extra] = process.argv.slice(2)
if (
	flag !== undefined &&
	(flag !== '--stock' ||
		!/^\d+(?:\.0+)?$/.test(units ?? '') ||
		Number(units) > 600 ||
		extra.length)
) {
	console.error('Usage: check-restart.mjs [--stock 0..600]')
	process.exit(1)
}
const scratch = mkdtempSync(join(tmpdir(), 'restock-check-'))

// Only the test can see the lost reply. It opens this file after recovery.
const child = `
	import { writeFileSync } from 'node:fs'
	const [url, name, args, lose] = process.argv.slice(2)
	const worker = await import(url)
	const reply = JSON.stringify(worker[name](...JSON.parse(args)))
	if (lose) writeFileSync('lost.json', reply)
	else process.stdout.write(reply)
`

function run(name, args = [], lose = false) {
	return runChild(child, name, JSON.stringify(args), lose ? 'lose' : '')
}

function runChild(input, ...args) {
	const result = spawnSync(
		process.execPath,
		['--experimental-strip-types', '--input-type=module', '-', worker, ...args],
		{
			cwd: scratch,
			// The test environment would put each process in its own in-memory database.
			env: { NODE_ENV: 'development', NODE_NO_WARNINGS: '1' },
			encoding: 'utf8',
			input,
			timeout: 30_000,
		},
	)
	assert.ifError(result.error)
	assert.equal(result.status, 0, result.stderr || 'Child did not exit cleanly')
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

// Follow the app's Check local receipt path without retrying the submission.
function checkStock(stock) {
	const first = run('accept', [key, stock], true)
	assert.equal(first.reply, undefined)
	first.log(`accepted ${stock} units and exited before returning a receipt`)

	const other = stock === 600 ? 599 : stock + 1
	assert.equal(run('findAccepted', [key, other]).reply, null)
	const receipt = run('findAccepted', [key, stock])
	const id = receipt.reply
	assert.match(id, /^run_[0-9a-f]{32}$/)
	assert.equal(run('lookup', [id]).reply.status, 'queued')
	receipt.log(`recovered ${id} without submitting again`)

	const work = run('workNext', [id])
	assert.equal(work.reply.trials, output.trials)
	work.log('finished the recovered forecast')
	const saved = run('lookup', [id])
	assert.equal(saved.reply.id, id)
	assert.equal(saved.reply.status, 'succeeded')
	assert.deepEqual(saved.reply.output, work.reply)

	// Compare the queued result with the job's own entry point. A worker
	// stuck at the default stock could otherwise save and reread the same
	// wrong answer. Run with the same isolated environment as the worker.
	const expected = runChild(
		`
		const [url, units] = process.argv.slice(2)
		const source = new URL('../../jobs/inventory.ts', url)
		const { default: job } = await import(source)
		const input = job.input.parse({
			stock: Number(units), seed: 41, trials: 100_000,
		})
		const result = await job.run(input, {
			signal: new AbortController().signal,
			progress: async () => {},
		})
		process.stdout.write(JSON.stringify(result))
	`,
		String(stock),
	)
	assert.deepEqual(
		saved.reply.output,
		expected.reply,
		`Saved forecast differs from the inventory job at ${stock} units.`,
	)
	const lost = JSON.parse(readFileSync(join(scratch, 'lost.json'), 'utf8'))
	assert.deepEqual(lost, { id, first: true })
	assert.equal(run('findAccepted', [key, stock]).reply, id)
	saved.log('read the saved forecast')
	console.log(JSON.stringify({ stock, ...saved.reply.output }))
}

function checkRestart() {
	// A different checkout or missing disk must not look like an idle worker.
	const missing = cli()
	assert.equal(missing.status, 1)
	assert.match(missing.stderr, /Missing \.cache\/restock\.db/)
	const id = 'run_' + '0'.repeat(32)
	assert.equal(cli('--run', id).status, 1)
	assert.equal(cli('--check', id, '300').status, 1)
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

	// The app saves this ID before the first POST. A retry may deliver it
	// only to the original queue, even if another shop has since started.
	const local = 'stock/' + run('newLocalRequestId').reply
	assert.equal(run('findAccepted', [local, 300, 'retry']).reply, null)
	const accepted = run('accept', [local, 300]).reply
	renameSync(file, file + '.original')
	assert.throws(() => run('findAccepted', [local, 300, 'retry']))
	assert.throws(() => run('accept', [local, 300]), /Missing \.cache/)
	assert.equal(existsSync(file), false)
	run('newLocalRequestId')
	assert.throws(() => run('findAccepted', [local, 300, 'retry']), /Missing/)
	assert.equal(run('accept', [local, 300]).reply, null)
	assert.equal(run('workNext').reply, 'idle')
	renameSync(file, file + '.other')
	renameSync(file + '.original', file)

	// Keep the original handle open during a replacement and restore.
	runChild(
		`
		import assert from 'node:assert/strict'
		import { renameSync } from 'node:fs'
		const [url, file, id, key] = process.argv.slice(2)
		const db = await import(url)
		assert.equal(db.lookup(id).status, 'queued')
		renameSync(file, file + '.original')
		renameSync(file + '.other', file)
		assert.throws(() => db.lookup(id), /Restart/)
		assert.throws(() => db.findAccepted(key, 300), /Restart/)
		assert.throws(() => db.workNext(id), /Restart/)
		assert.throws(() => db.accept(key, 300), /Restart/)
		renameSync(file, file + '.other')
		renameSync(file + '.original', file)
		assert.throws(() => db.lookup(id), /Restart/)
	`,
		file,
		accepted.id,
		local,
	)
	assert.equal(run('findAccepted', [local, 300, 'retry']).reply, accepted.id)
	assert.throws(() => run('findAccepted', [local, 301, 'retry']), /Missing/)
	run('workNext', [accepted.id])

	const first = run('accept', [key, 300], true)
	assert.equal(first.reply, undefined)
	first.log('accepted 300 units and exited before returning a receipt')

	const work = run('workNext')
	assert.deepEqual(work.reply, output)
	work.log('found a shortfall in 49,415 of 100,000 simulated months')

	// Older app keys are safe to recover, but not to submit to a new queue.
	assert.throws(() => run('findAccepted', ['stock/absent', 300, 'retry']))
	const replay = run('accept', [key, 300])
	assert.equal(run('findAccepted', [key, 300, 'retry']).reply, replay.reply.id)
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
	const before = readFileSync(file)
	assert.equal(cli('--check', mine.id, '600').stdout.trim(), 'queued')
	assert.equal(cli('--check', mine.id, '599').status, 1)
	assert.equal(cli('--check', mine.id).status, 1)
	assert.equal(cli('--check', id, '600').status, 1)
	assert.deepEqual(readFileSync(file), before)
	assert.equal(cli('--run', mine.id).status, 0)
	assert.equal(run('lookup', [mine.id]).reply.output.stockouts, 0)
	const finished = readFileSync(file)
	assert.equal(cli('--check', mine.id, '600').stdout.trim(), 'succeeded')
	assert.equal(cli('--check', mine.id, '599').status, 1)
	assert.deepEqual(readFileSync(file), finished)
	assert.equal(cli('--run', mine.id).stdout.trim(), 'already finished')
	assert.equal(cli('--run').status, 1)
	assert.equal(cli('--run', 'run_' + '0'.repeat(32)).status, 1)
	assert.equal(run('lookup', [older.id]).reply.status, 'queued')
	assert.equal(cli().status, 0)
	assert.equal(run('lookup', [older.id]).reply.output.stockouts, 100_000)

	const rest = run('workNext')
	assert.equal(rest.reply, 'idle')
	rest.log('found no work left in the queue')
}

try {
	if (units === undefined) checkRestart()
	else checkStock(Number(units))
} finally {
	rmSync(scratch, { recursive: true, force: true })
}
console.log('Restart check passed. Temporary files removed.')
