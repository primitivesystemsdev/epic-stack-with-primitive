import { http, HttpResponse } from 'msw'
import { z } from 'zod'
import { accept, lookup } from './restock-worker.ts'

const base = 'https://inventory.invalid/v1'
const submission = z
	.object({
		input: z
			.object({
				stock: z.number().int().min(0).max(600),
				seed: z.literal(41),
				trials: z.literal(100_000),
			})
			.strict(),
	})
	.strict()

export const handlers = [
	http.post(base + '/jobs/inventory/runs', async ({ request }) => {
		const key = request.headers.get('Idempotency-Key')
		const body = submission.safeParse(await request.json())
		if (!key || !body.success || request.headers.has('Authorization')) {
			return new HttpResponse(null, { status: 400 })
		}
		const receipt = accept(key, body.data.input.stock)
		if (!receipt) return new HttpResponse(null, { status: 409 })
		if (receipt.first && process.env.RESTOCK_LOSE_REPLY === 'true') {
			return HttpResponse.error()
		}
		return HttpResponse.json(lookup(receipt.id, 'receipt'), { status: 202 })
	}),
	http.get(base + '/runs/:id', ({ params }) => {
		const run = lookup(String(params.id))
		return run
			? HttpResponse.json(run)
			: new HttpResponse(null, { status: 404 })
	}),
]
