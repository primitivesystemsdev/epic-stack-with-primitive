// All credentials, targets and provider responses stay in the server process.
const demo = {
	demo: true,
	workspace: 'demo',
	project: 'demo',
	version: 'ver_' + '0'.repeat(32),
	key: '',
}

export function inventoryTarget(ownerId: string) {
	const env = process.env
	if (
		env.NODE_ENV === 'test' ||
		(env.NODE_ENV === 'development' && env.MOCKS === 'true')
	)
		return demo

	const {
		PRIMITIVE_WORKSPACE_ID: workspace,
		PRIMITIVE_PROJECT_ID: project,
		PRIMITIVE_INVENTORY_VERSION: version,
		PRIMITIVE_API_KEY: key,
	} = env
	if (
		env.NODE_ENV !== 'development' ||
		env.MOCKS !== 'false' ||
		!ownerId ||
		env.PRIMITIVE_RESTOCK !== 'allow-spend' ||
		env.PRIMITIVE_RESTOCK_USER_ID !== ownerId ||
		!workspace ||
		!/^ws_[a-f0-9]{32}$/.test(workspace) ||
		!project ||
		!/^prj_[a-f0-9]{32}$/.test(project) ||
		!version ||
		!/^ver_[a-f0-9]{32}$/.test(version) ||
		!key ||
		!/^[a-zA-Z0-9_.-]{16,256}$/.test(key)
	)
		throw new Response('Report unavailable', { status: 404 })
	return { demo: false, workspace, project, version, key }
}

type Target = ReturnType<typeof inventoryTarget>
const runId = /^run_[a-f0-9]{32}$/
function check(condition: unknown): asserts condition {
	if (!condition) throw new Error('Cannot confirm inventory report')
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function findRecord(items: unknown, field: 'id' | 'name', expected: string) {
	check(Array.isArray(items))
	const match = items.find(
		(item): item is Record<string, unknown> =>
			isRecord(item) && item[field] === expected,
	)
	check(match)
	return match
}

// Only a conflict on the keyed run POST should block a future submission.
export class RunConflict extends Response {
	constructor() {
		super('Conflict. Reopen the report and check with the operator.', {
			status: 409,
		})
	}
}

async function api(target: Target, path: string, body?: object, key?: string) {
	const base = target.demo
		? 'https://inventory.invalid'
		: 'https://primitivesystems.dev'
	const headers = new Headers({ Accept: 'application/json' })
	if (!target.demo) headers.set('Authorization', 'Bearer ' + target.key)
	if (key) headers.set('Idempotency-Key', key)
	if (body) headers.set('Content-Type', 'application/json')
	const response = await fetch(base + '/v1' + path, {
		method: body ? 'POST' : 'GET',
		headers,
		body: JSON.stringify(body),
		redirect: 'error',
		signal: AbortSignal.timeout(5000),
	})
	if (response.status === 409) {
		if (key) throw new RunConflict()
		throw new Response(
			'Conflict. Ask the operator to check the original request before retrying.',
			{ status: 409 },
		)
	}
	if (response.status === 429 || response.status === 503) {
		const wait = response.headers.get('Retry-After')
		const delay =
			wait && /^\d+$/.test(wait) ? ` Wait at least ${wait} seconds.` : ''
		throw new Response(
			'Check service availability and limits before retrying.' + delay,
			{ status: response.status },
		)
	}
	check(response.status === (key ? 202 : 200))
	check(
		response.headers.get('content-type')?.split(';')[0] === 'application/json',
	)
	const json: unknown = await response.json()
	check(isRecord(json))
	return json
}

async function identify(target: Target) {
	if (target.demo) return
	const me = await api(target, '/me')
	check(
		me.workspaceId === target.workspace &&
			me.projectId === target.project &&
			me.environment === 'development' &&
			(me.expiresAt === null ||
				(typeof me.expiresAt === 'string' &&
					Date.parse(me.expiresAt) > Date.now())) &&
			Array.isArray(me.scopes) &&
			me.scopes.length === 2 &&
			me.scopes.includes('read') &&
			me.scopes.includes('run'),
	)
}

export function canRetry(createdAt: Date) {
	const elapsed = Date.now() - createdAt.getTime()
	return elapsed >= 0 && elapsed < 60 * 60 * 1000
}

export async function submit(
	target: Target,
	report: { id: string; stock: number; createdAt: Date },
) {
	await identify(target)
	if (!target.demo) {
		const { items } = await api(target, '/jobs')
		const job = findRecord(items, 'name', 'inventory')
		check(job.activeVersionId === target.version)
		const version = findRecord(job.versions, 'id', target.version)
		check(
			version.name === 'inventory' &&
				version.active === true &&
				version.timeoutSeconds === 120 &&
				version.maxAttempts === 2,
		)
		const quote = await api(target, '/estimates', {
			timeoutSeconds: 120,
			maxAttempts: 2,
		})
		const rate = quote.microUsdPerSecond
		check(
			quote.reservedSeconds === 360 &&
				(rate === 0 || rate === 100) &&
				quote.maxCreditMicroUsd === 360 * rate,
		)
	}

	// Check the original timestamp immediately before every attempt, including retries.
	check(canRetry(report.createdAt))
	const input = { stock: report.stock, seed: 41, trials: 100_000 }
	const receipt = await api(
		target,
		'/jobs/inventory/runs',
		{ input },
		'stock/' + report.id,
	)
	check(typeof receipt.id === 'string' && runId.test(receipt.id))
	// Activation can race the version check. Keep the receipt and stop on a mismatch.
	const matches =
		receipt.job === 'inventory' &&
		receipt.versionId === target.version &&
		receipt.statusUrl === '/v1/runs/' + receipt.id
	return { runId: receipt.id, terminal: matches ? null : 'review' }
}

export async function readInventory(target: Target, id: string, stock: number) {
	check(runId.test(id))
	await identify(target)
	const run = await api(target, '/runs/' + id)
	check(
		run.id === id &&
			run.job === 'inventory' &&
			run.versionId === target.version,
	)
	check(typeof run.status === 'string')
	if (
		[
			'queued',
			'starting',
			'running',
			'retry_wait',
			'cancel_requested',
		].includes(run.status)
	)
		return null
	if (run.finishedAt === null) return null
	check(
		typeof run.finishedAt === 'string' &&
			Number.isFinite(Date.parse(run.finishedAt)),
	)
	if (['failed', 'cancelled', 'timed_out'].includes(run.status))
		return { terminal: run.status, stockouts: null }
	check(run.status === 'succeeded')
	if (run.output === null) return { terminal: 'unavailable', stockouts: null }
	check(isRecord(run.output))
	const { trials, stockouts, totalShortfall } = run.output
	check(
		trials === 100_000 &&
			typeof stockouts === 'number' &&
			Number.isInteger(stockouts),
	)
	check(stockouts >= 0 && stockouts <= trials)
	check(typeof totalShortfall === 'number' && Number.isInteger(totalShortfall))
	check(
		totalShortfall >= stockouts && totalShortfall <= stockouts * (600 - stock),
	)
	return { terminal: run.status, stockouts }
}
