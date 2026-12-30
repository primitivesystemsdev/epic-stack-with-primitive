import { http, HttpResponse } from 'msw'
import { type AppLoadContext } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'
import { action, loader } from '#app/routes/restock.tsx'
import { createUser } from '#tests/db-utils.ts'
import { server } from '#tests/mocks/index.ts'
import { accept, lookup, workNext } from '#tests/mocks/restock-worker.ts'
import { BASE_URL, getSessionCookieHeader } from '#tests/utils.ts'
import { getSessionExpirationDate } from './auth.server.ts'
import { prisma } from './db.server.ts'

const args = {
	params: {},
	context: {} as AppLoadContext,
	url: new URL('/restock', BASE_URL),
	pattern: '/restock',
} as const

async function signIn() {
	const session = await prisma.session.create({
		data: {
			expirationDate: getSessionExpirationDate(),
			user: { create: createUser() },
		},
	})
	return getSessionCookieHeader(session)
}

async function view(cookie: string) {
	const request = new Request(args.url, { headers: { cookie } })
	return (await loader({ ...args, request })).data
}

function send(
	cookie: string,
	revision: string,
	intent: string,
	stock?: string,
) {
	const body = new URLSearchParams({ revision, intent })
	if (stock !== undefined) body.set('stock', stock)
	const request = new Request(args.url, {
		method: 'POST',
		headers: { cookie, Origin: args.url.origin },
		body,
	})
	return action({ ...args, request })
}

afterEach(() => {
	vi.unstubAllEnvs()
})

test('a lost reply can be recovered after the worker finishes', async () => {
	vi.stubEnv('RESTOCK_LOSE_REPLY', 'true')
	const owner = await signIn()
	const other = await signIn()
	const start = await view(owner)
	expect(start).toMatchObject({ state: 'ready', demo: true })
	expect(await send(owner, start.revision, 'start', '300')).toHaveRedirect(
		'/restock?unavailable',
	)
	const lost = await view(owner)
	expect(lost).toMatchObject({
		state: 'unconfirmed',
		workerCommand: null,
		stock: 300,
		canRetry: true,
	})
	expect((await view(other)).state).toBe('ready')
	await expect(send(other, lost.revision, 'retry')).rejects.toMatchObject({
		status: 409,
	})
	await expect(
		send(owner, lost.revision, 'retry', '301'),
	).rejects.toMatchObject({ status: 409 })

	expect(workNext()).toEqual({
		trials: 100000,
		stockouts: 49415,
		totalShortfall: 1319085,
	})
	const post = vi.fn(() => HttpResponse.error())
	server.use(
		http.post('https://inventory.invalid/v1/jobs/inventory/runs', post),
	)
	expect(await send(owner, lost.revision, 'retry')).toHaveRedirect('/restock')
	expect(post).not.toHaveBeenCalled()
	const saved = await view(owner)
	expect(saved.state).toBe('pending')
	expect(await send(owner, saved.revision, 'check')).toHaveRedirect('/restock')
	expect(await view(owner)).toMatchObject({
		state: 'succeeded',
		workerCommand: null,
		stockouts: 49415,
	})
	expect(await prisma.restockReport.count()).toBe(1)
	expect(workNext()).toBe('idle')
})

test('a whole stock count from a spreadsheet survives a reload', async () => {
	const owner = await signIn()
	const { revision } = await view(owner)
	await expect(
		send(owner, revision, 'start', '354.00000000000001'),
	).rejects.toMatchObject({ status: 400 })
	expect(await prisma.restockReport.count()).toBe(0)
	await send(owner, revision, 'start', '0354.00')
	const saved = await view(owner)
	expect(saved).toMatchObject({ state: 'pending', stock: 354 })
	const { runId } = await prisma.restockReport.findFirstOrThrow()
	if (!runId) throw new Error('Missing forecast receipt')
	workNext(runId)
	await send(owner, saved.revision, 'check')
	expect(await view(owner)).toMatchObject({
		state: 'succeeded',
		stock: 354,
		stockouts: 4965,
	})
})

test('a pending request stays pending until the worker runs', async () => {
	const owner = await signIn()
	const { revision } = await view(owner)
	await expect(send(owner, revision, 'start', '601')).rejects.toMatchObject({
		status: 400,
	})
	expect(await prisma.restockReport.count()).toBe(0)
	await send(owner, revision, 'start', '600')
	const saved = await view(owner)
	const { runId } = await prisma.restockReport.findFirstOrThrow()
	expect(saved.workerCommand).toBe(
		`node tests/mocks/restock-worker.ts --run ${runId}`,
	)
	const other = await signIn()
	expect((await view(other)).workerCommand).toBeNull()
	await send(owner, saved.revision, 'check')
	expect((await view(owner)).state).toBe('pending')
	await expect(send(owner, revision, 'start', '300')).rejects.toMatchObject({
		status: 409,
	})
	workNext()
	await send(owner, saved.revision, 'check')
	expect((await view(owner)).stockouts).toBe(0)
})

test('check waits for completion and never resubmits an expired result', async () => {
	const owner = await signIn()
	await send(owner, (await view(owner)).revision, 'start', '300')
	const saved = await view(owner)
	workNext()
	let finished = false
	server.use(
		http.get('https://inventory.invalid/v1/runs/:id', ({ params }) => {
			const run = lookup(String(params.id))
			return HttpResponse.json(
				finished ? { ...run, output: null } : { ...run, finishedAt: null },
			)
		}),
	)
	await send(owner, saved.revision, 'check')
	expect((await view(owner)).state).toBe('pending')
	finished = true
	await send(owner, saved.revision, 'check')
	expect((await view(owner)).state).toBe('unavailable')
	await expect(send(owner, saved.revision, 'retry')).rejects.toMatchObject({
		status: 409,
	})
})

test('a second tab cannot start another report after the retry window', async () => {
	const owner = await signIn()
	const first = await view(owner)
	vi.stubEnv('RESTOCK_LOSE_REPLY', 'true')
	await send(owner, first.revision, 'start', '100')
	expect(workNext()).not.toBe('idle')
	const expired = new Date(Date.now() - 60 * 60 * 1000)
	await prisma.restockReport.updateMany({ data: { createdAt: expired } })
	const saved = await view(owner)
	expect(saved).toMatchObject({ state: 'unconfirmed', canRetry: false })
	await expect(send(owner, saved.revision, 'retry')).rejects.toMatchObject({
		status: 409,
	})
	await expect(
		send(owner, first.revision, 'start', '200'),
	).rejects.toMatchObject({ status: 409 })
	expect(await prisma.restockReport.count()).toBe(1)
	expect(workNext()).toBe('idle')

	// Reading the accepted mock request is still safe after retries expire.
	const other = await signIn()
	for (const attempt of [
		() => send(other, saved.revision, 'recover'),
		() => send(owner, saved.revision, 'recover', '101'),
	]) {
		await expect(attempt()).rejects.toMatchObject({ status: 409 })
	}
	const post = vi.fn(() => HttpResponse.error())
	server.use(
		http.post('https://inventory.invalid/v1/jobs/inventory/runs', post),
	)
	expect(await send(owner, saved.revision, 'recover')).toHaveRedirect(
		'/restock',
	)
	const restored = await view(owner)
	expect(restored.state).toBe('pending')
	await send(owner, restored.revision, 'check')
	expect((await view(owner)).state).toBe('succeeded')
	expect((await view(other)).state).toBe('ready')
	expect(post).not.toHaveBeenCalled()
	expect(workNext()).toBe('idle')
})

test('a submission conflict survives reload but a local receipt can still be read', async () => {
	const owner = await signIn()
	const post = vi.fn(() => new HttpResponse(null, { status: 409 }))
	server.use(
		http.post('https://inventory.invalid/v1/jobs/inventory/runs', post),
	)
	const { revision } = await view(owner)
	await expect(send(owner, revision, 'start', '320')).rejects.toMatchObject({
		status: 409,
	})
	const saved = await view(owner)
	expect(saved).toMatchObject({
		state: 'conflict',
		stock: 320,
		canRetry: false,
		workerCommand: null,
	})
	await expect(send(owner, saved.revision, 'retry')).rejects.toMatchObject({
		status: 409,
	})
	expect(await send(owner, saved.revision, 'recover')).toHaveRedirect(
		'/restock?unavailable',
	)
	expect((await view(owner)).state).toBe('conflict')

	// Simulate restoring the original queue with its accepted request.
	const { id } = await prisma.restockReport.findFirstOrThrow()
	const original = accept('stock/' + id, 320)
	if (!original) throw new Error('Missing test receipt')
	const other = await signIn()
	await expect(send(other, saved.revision, 'recover')).rejects.toMatchObject({
		status: 409,
	})
	await send(owner, saved.revision, 'recover')
	expect((await view(owner)).state).toBe('pending')
	workNext(original.id)
	await send(owner, saved.revision, 'check')
	expect(await view(owner)).toMatchObject({
		state: 'succeeded',
		stockouts: 26_785,
	})
	expect(post).toHaveBeenCalledTimes(1)
})

test('an unexpected version keeps the receipt for review without fetching its output', async () => {
	const owner = await signIn()
	const id = 'run_' + 'a'.repeat(32)
	server.use(
		http.post('https://inventory.invalid/v1/jobs/inventory/runs', () =>
			HttpResponse.json(
				{
					id,
					job: 'inventory',
					versionId: 'ver_' + '1'.repeat(32),
					createdAt: new Date().toISOString(),
					statusUrl: '/v1/runs/' + id,
					status: 'queued',
				},
				{ status: 202 },
			),
		),
	)
	await send(owner, (await view(owner)).revision, 'start', '300')
	const saved = await view(owner)
	expect(saved).toMatchObject({ state: 'review', canRetry: false })
	expect(saved).not.toHaveProperty('runId')
	expect(saved.workerCommand).toBeNull()
	expect((await prisma.restockReport.findFirstOrThrow()).runId).toBe(id)
	for (const intent of ['check', 'retry']) {
		await expect(send(owner, saved.revision, intent)).rejects.toMatchObject({
			status: 409,
		})
	}
})

test('a late conflict cannot replace a receipt recovered in a second tab', async () => {
	const owner = await signIn()
	const post = vi.fn(async () => {
		const { id } = await prisma.restockReport.findFirstOrThrow()
		const receipt = accept('stock/' + id, 320)
		if (!receipt) throw new Error('Missing local receipt')
		const second = await view(owner)
		await send(owner, second.revision, 'recover')
		return new HttpResponse(null, { status: 409 })
	})
	server.use(
		http.post('https://inventory.invalid/v1/jobs/inventory/runs', post),
	)
	const { revision } = await view(owner)
	await expect(send(owner, revision, 'start', '320')).rejects.toMatchObject({
		status: 409,
	})
	const saved = await view(owner)
	expect(saved).toMatchObject({ state: 'pending', canRetry: false })
	const request = await prisma.restockReport.findFirstOrThrow()
	if (!request.runId) throw new Error('Missing recovered run')
	expect(request.terminal).toBeNull()
	workNext(request.runId)
	await send(owner, saved.revision, 'check')
	expect((await view(owner)).state).toBe('succeeded')
	expect(post).toHaveBeenCalledTimes(1)
})

test('a temporary service failure leaves the original request unconfirmed', async () => {
	const owner = await signIn()
	const post = vi.fn(() => new HttpResponse(null, { status: 503 }))
	server.use(
		http.post('https://inventory.invalid/v1/jobs/inventory/runs', post),
	)
	const { revision } = await view(owner)
	await expect(send(owner, revision, 'start', '320')).rejects.toMatchObject({
		status: 503,
	})
	expect(await view(owner)).toMatchObject({
		state: 'unconfirmed',
		canRetry: true,
		stock: 320,
	})
	expect(post).toHaveBeenCalledTimes(1)
})
