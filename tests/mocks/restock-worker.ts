// A separate, local stand-in for the service. No access to the app database.
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { forecast } from '../../jobs/inventory.ts'

export { forecast }

const queueFile = '.cache/restock.db'
let store: DatabaseSync | undefined
let opened: { dev: bigint; ino: bigint } | undefined
let detached = false

// A renamed database can still serve reads through its old SQLite handle.
// Stop using this process if another file takes its place, even temporarily.
function originalFilePresent() {
	if (!detached) {
		const file = statSync(queueFile, { bigint: true, throwIfNoEntry: false })
		if (!file) return false
		if (!opened || (opened.dev === file.dev && opened.ino === file.ino)) {
			return true
		}
		detached = true
	}
	throw new Error(
		'Local queue changed. Restore the original file. Restart the app and worker.',
	)
}

// Only a submission can create the queue. Check the file even with an open handle.
function queue({ create = false } = {}) {
	const inMemory = process.env.NODE_ENV === 'test'
	if (!inMemory && !originalFilePresent()) {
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
	if (!inMemory) opened = statSync(queueFile, { bigint: true })
	store = db
	return db
}

function missingQueue() {
	return new Error(
		`Missing ${queueFile}. Check the original app directory and disk.`,
	)
}

// Bind new local requests to the queue before the app saves them. Another
// shop can initialize a different database at the same path after a restore.
export function newLocalRequestId() {
	const db = queue({ create: true })
	if (!db) throw missingQueue()
	db.exec(`CREATE TABLE IF NOT EXISTS queue_identity (
		slot INTEGER PRIMARY KEY CHECK (slot = 1), id TEXT NOT NULL
	);
	INSERT OR IGNORE INTO queue_identity VALUES (1, lower(hex(randomblob(16))))`)
	return queuePrefix(db) + randomUUID()
}

function queuePrefix(db: DatabaseSync) {
	const id = db.prepare('SELECT id FROM queue_identity WHERE slot = 1').get()?.id
	if (typeof id !== 'string' || !/^[0-9a-f]{32}$/.test(id)) throw missingQueue()
	return 'local_' + id + '_'
}

export function accept(key: string, stock: number) {
	const bound = key.startsWith('stock/local_')
	const db = queue({ create: !bound })
	if (!db) throw missingQueue()
	if (bound && !key.startsWith('stock/' + queuePrefix(db))) return null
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
export function findAccepted(
	key: string,
	stock: number,
	mode: 'recover' | 'retry' = 'recover',
) {
	const inMemory = process.env.NODE_ENV === 'test'
	if (!inMemory && !originalFilePresent()) throw missingQueue()
	const db = inMemory ? store : new DatabaseSync(queueFile, { readOnly: true })
	if (!db) {
		if (mode === 'retry') throw missingQueue()
		return null
	}
	try {
		const bound = key.startsWith('stock/local_')
		if (bound && !key.startsWith('stock/' + queuePrefix(db))) {
			throw missingQueue()
		}
		const row = db.prepare('SELECT id, stock FROM runs WHERE key = ?').get(key)
		if (
			row?.stock === stock &&
			typeof row.id === 'string' &&
			/^run_[0-9a-f]{32}$/.test(row.id)
		) {
			return row.id
		}
		// Only a proven original queue can take a previously undelivered
		// request. Older requests can still recover a matching run above.
		if (mode === 'retry' && (row || !bound)) throw missingQueue()
		return null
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

// A copied worker command can lose its reply while the app is stopped.
function checkForecast(id: string, stock: number) {
	if (process.env.NODE_ENV === 'test' || !originalFilePresent()) {
		throw missingQueue()
	}
	const db = new DatabaseSync(queueFile, { readOnly: true })
	try {
		const row = db
			.prepare('SELECT output FROM runs WHERE id = ? AND stock = ?')
			.get(id, stock)
		if (!row) {
			throw new Error('Check the original app directory, run ID and stock.')
		}
		return row.output ? 'succeeded' : 'queued'
	} finally {
		db.close()
	}
}

if (import.meta.main) {
	const [flag, id, ...extra] = process.argv.slice(2)
	const validId = id && /^run_[0-9a-f]{32}$/.test(id)
	if (flag === undefined) {
		console.log(workNext())
	} else if (flag === '--run' && validId && extra.length === 0) {
		console.log(workNext(id))
	} else if (
		flag === '--check' &&
		validId &&
		extra.length === 1 &&
		/^\d+(?:\.0+)?$/.test(extra[0] ?? '') &&
		Number(extra[0]) <= 600
	) {
		console.log(checkForecast(id, Number(extra[0])))
	} else {
		throw new Error(
			'Usage: node tests/mocks/restock-worker.ts [--run ID | --check ID STOCK]',
		)
	}
}
