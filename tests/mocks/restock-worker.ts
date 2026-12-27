// A separate, local stand-in for the service. No access to the app database.
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { forecast } from '../../jobs/inventory.ts'

export { forecast }

const queueFile = '.cache/restock.db'
let store: DatabaseSync | undefined

// Only a submission can create the queue. Check the file even with an open handle.
function queue({ create = false } = {}) {
	const inMemory = process.env.NODE_ENV === 'test'
	if (!inMemory && !existsSync(queueFile)) {
		if (!create || store) return null
		// Opening a new database here can discard a journal from a partial restore.
		for (const suffix of ['-journal', '-wal', '-shm']) {
			if (existsSync(queueFile + suffix)) throw missingQueue()
		}
		mkdirSync('.cache', { recursive: true })
	}
	if (store) return store
	const db = new DatabaseSync(inMemory ? ':memory:' : queueFile)
	if (create || inMemory) {
		db.exec(`CREATE TABLE IF NOT EXISTS runs (
			id TEXT PRIMARY KEY, key TEXT UNIQUE, stock INTEGER, output TEXT,
			createdAt TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), finishedAt TEXT
		)`)
	}
	store = db
	return db
}

function missingQueue() {
	return new Error(
		`Missing ${queueFile}. Check the original app directory and disk.`,
	)
}

export function accept(key: string, stock: number) {
	const db = queue({ create: true })
	if (!db) throw missingQueue()
	const saved = db
		.prepare(
			'INSERT INTO runs (id, key, stock) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING',
		)
		.run('run_' + randomUUID().replaceAll('-', ''), key, stock)
	const row = db.prepare('SELECT id, stock FROM runs WHERE key = ?').get(key)!
	if (row.stock !== stock) return null
	return { id: String(row.id), first: !!saved.changes }
}

// A lost reply can leave a local run without a receipt in the app. Never
// create a queue here, or let a test consult the development database.
export function findAccepted(key: string, stock: number) {
	const db =
		process.env.NODE_ENV === 'test'
			? store
			: new DatabaseSync(queueFile, { readOnly: true })
	if (!db) return null
	try {
		const id = db
			.prepare('SELECT id FROM runs WHERE key = ? AND stock = ?')
			.get(key, stock)?.id
		return typeof id === 'string' && /^run_[0-9a-f]{32}$/.test(id) ? id : null
	} finally {
		if (db !== store) db.close()
	}
}

export function lookup(id: string, kind: 'receipt' | 'run' = 'run') {
	const row = queue()
		?.prepare('SELECT createdAt, finishedAt, output FROM runs WHERE id = ?')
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

export function workNext(id?: string) {
	const db = queue()
	if (!db) throw missingQueue()
	const row =
		id === undefined
			? db
					.prepare(
						'SELECT id, stock FROM runs WHERE output IS NULL ORDER BY rowid LIMIT 1',
					)
					.get()
			: db.prepare('SELECT id, stock, output FROM runs WHERE id = ?').get(id)
	if (!row) {
		if (id === undefined) return 'idle'
		throw new Error('Forecast not found. Check the original app directory.')
	}
	if (row.output) return 'already finished'

	const output = forecast({ stock: Number(row.stock) })
	db.prepare(
		'UPDATE runs SET output = ?, finishedAt = ? WHERE id = ? AND output IS NULL',
	).run(JSON.stringify(output), new Date().toISOString(), row.id!)
	return output
}

if (import.meta.main) {
	const [flag, id, ...extra] = process.argv.slice(2)
	if (flag === undefined) {
		console.log(workNext())
	} else if (
		flag === '--run' &&
		id &&
		/^run_[0-9a-f]{32}$/.test(id) &&
		extra.length === 0
	) {
		console.log(workNext(id))
	} else {
		throw new Error('Usage: node tests/mocks/restock-worker.ts [--run ID]')
	}
}
