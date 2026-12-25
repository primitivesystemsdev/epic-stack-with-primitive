// Keep this job independent of the app database and mock queue.
function hasExactly(
	value: unknown,
	keys: string[],
): value is Record<string, unknown> {
	if (value === null || typeof value !== 'object') return false
	if (Object.getPrototypeOf(value) !== Object.prototype) return false
	if (Reflect.ownKeys(value).length !== keys.length) return false
	return keys.every((key) => {
		const property = Object.getOwnPropertyDescriptor(value, key)
		return property?.enumerable === true && 'value' in property
	})
}

function isStock(value: unknown): value is number {
	return (
		typeof value === 'number' &&
		Number.isInteger(value) &&
		value >= 0 &&
		value <= 600
	)
}

function parse(value: unknown) {
	if (
		!hasExactly(value, ['stock', 'seed', 'trials']) ||
		!isStock(value.stock) ||
		value.seed !== 41 ||
		value.trials !== 100_000
	) {
		throw new Error('Use a whole stock count from 0 to 600, seed 41 and 100000 trials.')
	}
	return { stock: value.stock, seed: value.seed, trials: value.trials }
}

// Repeatable monthly demand. Pauses let the job check for cancellation.
function* simulate(stock: number) {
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
		if ((i + 1) % 10_000 === 0) yield
	}
	return { trials, stockouts, totalShortfall }
}

export function forecast(input: { stock: number }) {
	if (!hasExactly(input, ['stock']) || !isStock(input.stock)) {
		throw new Error('Use a whole stock count from 0 to 600.')
	}
	const simulation = simulate(input.stock)
	let step = simulation.next()
	while (!step.done) step = simulation.next()
	return step.value
}

export default {
	name: 'inventory',
	timeoutSeconds: 120,
	maxAttempts: 2,
	input: { parse },
	async run(
		input: ReturnType<typeof parse>,
		ctx: {
			signal: AbortSignal
			progress: (percent: number, message: string) => Promise<void>
		},
	) {
		const { stock } = parse(input)
		ctx.signal.throwIfAborted()
		const simulation = simulate(stock)
		let step = simulation.next()
		while (!step.done) {
			// Yield to the event loop so a pending abort can arrive.
			await new Promise<void>((resolve) => setImmediate(resolve))
			ctx.signal.throwIfAborted()
			step = simulation.next()
		}
		await ctx.progress(100, 'Simulation complete')
		return step.value
	},
}
