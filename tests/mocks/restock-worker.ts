// A separate, local stand-in for the service. No access to the app database.
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

let store: DatabaseSync | undefined
function queue() {
	if (store) return store
	mkdirSync('.cache', { recursive: true })
	const path =
		process.env.NODE_ENV === 'test' ? ':memory:' : '.cache/restock.db'
	store = new DatabaseSync(path)
	store.exec(`CREATE TABLE IF NOT EXISTS runs (
		id TEXT PRIMARY KEY, key TEXT UNIQUE, stock INTEGER, output TEXT,
		createdAt TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), finishedAt TEXT
	)`)
	return store
}

export function accept(key: string, stock: number) {
	const db = queue()
	const saved = db
		.prepare(
			'INSERT INTO runs (id, key, stock) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING',
		)
		.run('run_' + randomUUID().replaceAll('-', ''), key, stock)
	const row = db.prepare('SELECT id, stock FROM runs WHERE key = ?').get(key)!
	if (row.stock !== stock) return null
	return { id: String(row.id), first: !!saved.changes }
}

export function lookup(id: string, kind: 'receipt' | 'run' = 'run') {
	const row = queue()
		.prepare('SELECT createdAt, finishedAt, output FROM runs WHERE id = ?')
		.get(id)
	if (!row) return null
	const receipt = {
		id,
		createdAt: String(row.createdAt),
		statusUrl: '/v1/runs/' + id,
		job: 'inventory',
		versionId: 'ver_' + '0'.repeat(32),
		status: row.output ? 'succeeded' : 'queued',
	}
	if (kind === 'receipt') return receipt
	return {
		...receipt,
		finishedAt: row.finishedAt ? String(row.finishedAt) : null,
		output: row.output ? JSON.parse(String(row.output)) : null,
	}
}

export function forecast({ stock }: { stock: number }) {
	if (!Number.isInteger(stock) || stock < 0 || stock > 600) {
		throw new Error('Use a whole stock count from 0 to 600.')
	}
	// Repeatable monthly demand. Run the simulation outside the web process.
	const trials = 100_000
	let state = 41
	let stockouts = 0
	let totalShortfall = 0
	for (let i = 0; i < trials; i++) {
		let demand = 0
		for (let day = 0; day < 30; day++) {
			state = (state * 48271) % 2147483647
			demand += Math.floor((state * 21) / 2147483647)
		}
		const missing = Math.max(0, demand - stock)
		if (missing) stockouts++
		totalShortfall += missing
	}
	return { trials, stockouts, totalShortfall }
}

export function workNext() {
	const db = queue()
	const row = db
		.prepare(
			'SELECT id, stock FROM runs WHERE output IS NULL ORDER BY rowid LIMIT 1',
		)
		.get()
	if (!row) return 'idle'

	const output = forecast({ stock: Number(row.stock) })
	db.prepare(
		'UPDATE runs SET output = ?, finishedAt = ? WHERE id = ? AND output IS NULL',
	).run(JSON.stringify(output), new Date().toISOString(), row.id!)
	return output
}

if (import.meta.main) console.log(workNext())
