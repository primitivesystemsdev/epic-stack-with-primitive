import { createHash } from 'node:crypto'
import { prisma } from './db.server.ts'
import {
	canRetry,
	inventoryTarget,
	readInventory,
	RunConflict,
	submit,
} from './inventory.server.ts'

async function current(ownerId: string) {
	const target = inventoryTarget(ownerId)
	const { demo, workspace, project, version } = target
	const binding = [workspace, project, version, 'inventory-41-100000'].join('/')
	const report = await prisma.restockReport.findUnique({
		where: { ownerId_demo: { ownerId, demo } },
	})
	if (report && report.target !== binding) {
		throw new Response('Restore the original forecast settings.', {
			status: 409,
		})
	}
	// Reject an old demo form after enabling paid runs or switching accounts.
	const revision = createHash('sha256')
		.update(JSON.stringify([ownerId, binding, report?.id]))
		.digest('hex')
	return { target, binding, report, revision }
}

export async function restockView(ownerId: string) {
	const { target, report, revision } = await current(ownerId)
	// Only these fields can reach the browser. Loading this page never sends work.
	return {
		demo: target.demo,
		// Only a pending mock run gets a copyable command. Keep hosted IDs private.
		workerCommand:
			target.demo &&
			!report?.terminal &&
			report?.runId &&
			/^run_[0-9a-f]{32}$/.test(report.runId)
				? `node tests/mocks/restock-worker.ts --run ${report.runId}`
				: null,
		revision,
		stock: report?.stock,
		stockouts: report?.stockouts,
		state: !report
			? 'ready'
			: (report.terminal ?? (report.runId ? 'pending' : 'unconfirmed')),
		canRetry:
			!!report &&
			!report.terminal &&
			!report.runId &&
			canRetry(report.createdAt),
	}
}

function stale(): never {
	throw new Response('Reopen the report to check its current state.', {
		status: 409,
	})
}

export async function updateRestock(ownerId: string, form: FormData) {
	const { target, binding, report, revision } = await current(ownerId)
	if (form.get('revision') !== revision) stale()
	const intent = form.get('intent')
	if (intent === 'check') {
		if (!report?.runId || report.terminal) stale()
		const result = await readInventory(target, report.runId, report.stock)
		if (result) {
			await prisma.restockReport.updateMany({
				where: { id: report.id, ownerId, runId: report.runId, terminal: null },
				data: result,
			})
		}
		return
	}

	if (intent === 'recover') {
		if (
			!target.demo ||
			!report ||
			report.runId ||
			(report.terminal !== null && report.terminal !== 'conflict') ||
			form.has('stock')
		) {
			stale()
		}
		// Only the local demo can inspect its own queue after a lost reply.
		const { findAccepted } = await import('#tests/mocks/restock-worker.ts')
		const runId = findAccepted('stock/' + report.id, report.stock)
		if (!runId) throw new Error('Could not confirm a local receipt')
		const update = await prisma.restockReport.updateMany({
			where: {
				id: report.id,
				ownerId,
				stock: report.stock,
				runId: null,
				terminal: report.terminal,
			},
			data: { runId, terminal: null },
		})
		if (!update.count) stale()
		return
	}

	let saved = report
	if (intent === 'start' && !report) {
		const stock = form.get('stock')
		// Accept 0354 and 354.00 without rounding a fractional count.
		if (
			typeof stock !== 'string' ||
			!/^\d+(?:\.0+)?$/.test(stock) ||
			Number(stock) > 600
		) {
			throw new Response('Enter a whole number from 0 to 600.', { status: 400 })
		}
		const local = target.demo
			? await import('#tests/mocks/restock-worker.ts')
			: null
		// The unique owner + mode constraint lets only one first click reach submit.
		saved = await prisma.restockReport.create({
			data: {
				...(local ? { id: local.newLocalRequestId() } : {}),
				ownerId,
				demo: target.demo,
				target: binding,
				stock: Number(stock),
			},
		})
	} else if (intent !== 'retry' || form.has('stock')) stale()
	if (!saved || saved.runId || saved.terminal || !canRetry(saved.createdAt)) {
		stale()
	}

	// A missing reply leaves the original row and request key available for recovery.
	let accepted: string | null = null
	if (target.demo && intent === 'retry') {
		const { findAccepted } = await import('#tests/mocks/restock-worker.ts')
		accepted = findAccepted('stock/' + saved.id, saved.stock, 'retry')
	}
	let receipt: Awaited<ReturnType<typeof submit>>
	try {
		receipt = accepted
			? { runId: accepted, terminal: null }
			: await submit(target, saved)
	} catch (error) {
		if (error instanceof RunConflict) {
			// A concurrent tab may already have saved a matching receipt.
			await prisma.restockReport.updateMany({
				where: { id: saved.id, ownerId, runId: null, terminal: null },
				data: { terminal: 'conflict' },
			})
		}
		throw error
	}
	const update = await prisma.restockReport.updateMany({
		where: { id: saved.id, ownerId, runId: null },
		data: receipt,
	})
	if (!update.count) stale()
}
