import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readInventory, submit } from '../../app/utils/inventory.server.ts'
import job, { forecast } from '../../jobs/inventory.ts'
import metadata from '../../jobs/inventory.json' with { type: 'json' }

const input = { stock: 300, seed: 41, trials: 100_000 }
const sample = { trials: 100_000, stockouts: 49_415, totalShortfall: 1_319_085 }

function start(signal, request = input) {
	const calls = []
	const progress = async (...args) => {
		calls.push(args)
	}
	const result = job.run(job.input.parse(request), { signal, progress })
	return { calls, result }
}

test('forecast matches the sample at 300', () => {
	assert.deepEqual(forecast({ stock: 300 }), sample)
})

test('both entry points match the 320-unit example', async () => {
	const expected = { trials: 100_000, stockouts: 26_785, totalShortfall: 553_509 }
	assert.deepEqual(forecast({ stock: 320 }), expected)
	const changed = { ...input, stock: 320 }
	const { result } = start(new AbortController().signal, changed)
	assert.deepEqual(await result, expected)
})

test('600 units cover the highest possible demand', () => {
	const expected = { trials: 100_000, stockouts: 0, totalShortfall: 0 }
	assert.deepEqual(forecast({ stock: 600 }), expected)
})

test('0 units fall short every month by the full demand', () => {
	const { trials, stockouts, totalShortfall } = forecast({ stock: 0 })
	assert.equal(trials, 100_000)
	assert.equal(stockouts, trials)
	assert.equal(totalShortfall, 29_997_163)
})

test('run returns the sample and reports completion once', async () => {
	const { calls, result } = start(new AbortController().signal)
	assert.deepEqual(await result, sample)
	assert.deepEqual(calls.map(([percent]) => percent), [100])
	assert.equal(typeof calls[0][1], 'string')
})

test('the app can submit to this job and read its answer', async (t) => {
	// Only the HTTP transport is fake. Check what the app actually sends.
	const id = 'run_' + '1'.repeat(32)
	const version = 'ver_' + '2'.repeat(32)
	const target = { demo: true, version }
	const receipt = {
		id,
		job: job.name,
		versionId: version,
		statusUrl: '/v1/runs/' + id,
	}
	let saved
	let output
	t.mock.method(globalThis, 'fetch', async (url, options) => {
		assert.equal(options.headers.has('Authorization'), false)
		if (options.method === 'POST') {
			assert.equal(url, 'https://inventory.invalid/v1/jobs/inventory/runs')
			assert.equal(options.headers.get('Idempotency-Key'), 'stock/monday')
			assert.equal(saved, undefined)
			saved = job.input.parse(JSON.parse(options.body).input)
			return Response.json(receipt, { status: 202 })
		}
		assert.equal(options.method, 'GET')
		assert.equal(url, 'https://inventory.invalid' + receipt.statusUrl)
		return Response.json({
			...receipt,
			status: output ? 'succeeded' : 'queued',
			finishedAt: output ? '2026-12-01T12:00:00Z' : null,
			output,
		})
	})

	const report = { id: 'monday', stock: 300, createdAt: new Date() }
	const { runId, terminal } = await submit(target, report)
	assert.equal(runId, id)
	assert.equal(terminal, null)
	assert.deepEqual(saved, input)
	const read = () => readInventory(target, runId, report.stock)
	assert.equal(await read(), null)
	output = await job.run(saved, {
		signal: new AbortController().signal,
		progress: async (percent) => assert.equal(percent, 100),
	})
	assert.deepEqual(await read(), { terminal: 'succeeded', stockouts: 49_415 })
})

test('a pre-aborted run rejects without progress', async () => {
	const { calls, result } = start(AbortSignal.abort())
	await assert.rejects(result)
	assert.equal(calls.length, 0)
})

test('the worker can cancel a calculation in progress', async () => {
	const controller = new AbortController()
	const { calls, result } = start(controller.signal)
	controller.abort()
	await assert.rejects(result, { name: 'AbortError' })
	assert.equal(calls.length, 0)
})

test('input accepts stock at both limits', () => {
	for (const stock of [0, 300, 600]) {
		assert.deepEqual(job.input.parse({ ...input, stock }), { ...input, stock })
	}
})

const invalid = {
	stock: [-1, 601, 1.5, NaN, '300', null],
	seed: [40, 42, '41'],
	trials: [99_999, 100_001, '100000'],
}
for (const [field, values] of Object.entries(invalid)) {
	test(`input rejects missing or incorrect ${field}`, () => {
		const missing = { ...input }
		delete missing[field]
		assert.throws(() => job.input.parse(missing))
		for (const value of values) {
			assert.throws(() => job.input.parse({ ...input, [field]: value }))
		}
	})
}

test('input rejects extra fields and other types', () => {
	for (const value of [{ ...input, extra: 1 }, undefined, null, [], '300', 300]) {
		assert.throws(() => job.input.parse(value))
	}
})

test('metadata agrees with the job', () => {
	const expected = { name: 'inventory', timeoutSeconds: 120, maxAttempts: 2 }
	const limits = { stock: [0, 600], seed: [41, 41], trials: [100_000, 100_000] }
	const { type, properties, required, additionalProperties } = metadata.inputSchema
	for (const [key, value] of Object.entries(expected)) {
		assert.equal(job[key], value)
		assert.equal(metadata[key], value)
	}
	assert.deepEqual([type, additionalProperties], ['object', false])
	assert.deepEqual(new Set(required), new Set(Object.keys(limits)))
	assert.deepEqual(new Set(Object.keys(properties)), new Set(Object.keys(limits)))
	for (const [key, [minimum, maximum]] of Object.entries(limits)) {
		const { type, minimum: min, maximum: max } = properties[key]
		assert.deepEqual([type, min, max], ['integer', minimum, maximum])
	}
})
