// Keep the calculation and one result from the temporary restart check.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const [units, destination, ...extra] = process.argv.slice(2)
const here = (path) => new URL(path, import.meta.url)
const validStock = (text) => /^\d+(?:\.0+)?$/.test(text ?? '') && Number(text) <= 600
if (units === '--read') {
	if (
		destination !== undefined &&
		(destination !== '--stock' || extra.length !== 1 || !validStock(extra[0]))
	) {
		console.error('Usage: keep-forecast.mjs --read [--stock 0..600]')
		process.exit(1)
	}
	try {
		await readForecast(extra[0])
	} catch {
		console.error('Cannot confirm monday. Check the original folder and saved files.')
		process.exitCode = 1
	}
} else {
	keepForecast()
}

// In the saved folder, read the same job as an app would. Never start work.
async function readForecast(expected) {
	const stockFile = here('./stock.json')
	const input = readFileSync(stockFile)
	if (
		expected !== undefined &&
		!input.equals(Buffer.from(JSON.stringify({ stock: Number(expected) })))
	) {
		console.error('Different stock. Check the original forecast folder and stock.json.')
		process.exitCode = 1
		return
	}
	const { createJobHandler } = await import('./first-job/route.mjs')
	const handle = createJobHandler({
		lookup: (_, action) =>
			action === 'read' && input.equals(readFileSync(stockFile))
				? { key: 'monday', input }
				: null,
		selectResult: (value) => value,
	})
	const reply = await handle(new Request('https://forecast.invalid/'))
	const body = await reply.json()
	if (reply.status === 202 && body.status === 'pending') {
		console.log('202 pending')
		return
	}
	if (reply.status !== 200 || body.status !== 'succeeded') {
		console.error(reply.status, body.status, 'Check the original queue and stock.json.')
		process.exitCode = 1
		return
	}
	const trial = readFileSync(here('./trial.json'))
	const saved = Buffer.from(JSON.stringify(body.result) + '\n')
	if (!trial.equals(saved)) {
		console.error('The saved forecast differs from trial.json. Check the original files.')
		process.exitCode = 1
		return
	}
	console.log(200, JSON.stringify(body))
}

function keepForecast() {
	if (!destination || extra.length || !validStock(units)) {
		console.error('Usage: keep-forecast.mjs STOCK_0_TO_600 NEW_DIRECTORY')
		process.exit(1)
	}
	const folder = resolve(destination)
	if (existsSync(folder)) {
		console.error('Directory already exists. Check the original forecast first.')
		process.exit(1)
	}

	const check = fileURLToPath(here('./check-restart.mjs'))
	const log = execFileSync(
		process.execPath,
		['--experimental-strip-types', check, '--stock', units],
		{ encoding: 'utf8' },
	)
	// Older downloads ignored --stock. Only save a single matching receipt.
	const results = log.split('\n').filter((line) => line.startsWith('{'))
	const { stock, ...answer } = JSON.parse(results[0] ?? '{}')
	if (
		results.length !== 1 ||
		stock !== Number(units) ||
		answer.trials !== 100_000 ||
		!Number.isSafeInteger(answer.stockouts) ||
		!Number.isSafeInteger(answer.totalShortfall)
	) {
		throw new Error('Use restock-worker-v2 or a checkout with --stock support.')
	}

	const source = readFileSync(here('../../jobs/inventory.ts'))
	mkdirSync(folder, { mode: 0o700 })
	const create = { flag: 'wx', mode: 0o600 }
	writeFileSync(join(folder, 'inventory.mts'), source, create)
	writeFileSync(join(folder, 'keep-forecast.mjs'), readFileSync(here('./keep-forecast.mjs')), create)
	writeFileSync(join(folder, 'stock.json'), JSON.stringify({ stock }), create)
	writeFileSync(join(folder, 'trial.json'), JSON.stringify(answer) + '\n', create)
	process.stdout.write(log)
	console.log('Saved the calculation, stock.json and trial.json in', folder)
	console.log(`After requesting monday, run node keep-forecast.mjs --read --stock ${stock} there.`)
}
