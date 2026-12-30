import { data, Form, redirect, useNavigation } from 'react-router'
import { Button } from '#app/components/ui/button.tsx'
import { Input } from '#app/components/ui/input.tsx'
import { Label } from '#app/components/ui/label.tsx'
import { requireUserId } from '#app/utils/auth.server.ts'
import { restockView, updateRestock } from '#app/utils/restock.server.ts'
import { type Route } from './+types/restock.ts'

export async function loader({ request }: Route.LoaderArgs) {
	const owner = await requireUserId(request)
	const warning = new URL(request.url).searchParams.has('unavailable')
	return data(
		{ ...(await restockView(owner)), warning },
		{
			headers: { 'Cache-Control': 'private, no-store' },
		},
	)
}

export async function action({ request }: Route.ActionArgs) {
	const owner = await requireUserId(request)
	if (
		request.method !== 'POST' ||
		request.headers.get('Origin') !== new URL(request.url).origin
	) {
		throw new Response('Use the report form.', { status: 403 })
	}
	try {
		await updateRestock(owner, await request.formData())
	} catch (error) {
		if (error instanceof Response) throw error
		// Reload local state. Never guess that a missing receipt means nothing ran.
		return redirect('/restock?unavailable', 303)
	}
	return redirect('/restock', 303)
}

export const meta: Route.MetaFunction = () => [
	{ title: '30-day restock forecast' },
]

export default function Restock({ loaderData }: Route.ComponentProps) {
	const { demo, revision, stock, stockouts, state, canRetry, warning } =
		loaderData
	const navigation = useNavigation()
	const busy = navigation.state !== 'idle'
	const intent = navigation.formData?.get('intent')
	return (
		<main className="container mx-auto max-w-xl space-y-6 px-5 py-12">
			<div className="text-muted-foreground flex flex-wrap items-baseline justify-between gap-2 border-b pb-3 text-sm">
				<span className="text-foreground font-semibold">Restock forecast</span>
				<span>{demo ? 'Local simulation' : 'Primitive · Development'}</span>
			</div>
			<h1 className="text-h3 sm:text-h2 tracking-tight text-balance">
				Will{' '}
				{stock === undefined
					? 'your stock'
					: stock === 1
						? '1 unit'
						: stock + ' units'}{' '}
				last 30 days?
			</h1>
			<p className="text-muted-foreground">
				Each day, customers buy between 0 and 20 units. We simulate 100,000
				months with no deliveries to see how often demand exceeds supply.
			</p>
			{warning ? (
				<p role="alert">
					We couldn’t confirm the last request. Here’s what the app saved.
				</p>
			) : null}
			<Form method="post" aria-busy={busy} className="space-y-4 border-t pt-6">
				<input type="hidden" name="revision" value={revision} />
				{state === 'ready' || (state === 'unconfirmed' && canRetry) ? (
					<p className="text-sm">
						{demo
							? 'This runs locally. It needs no provider account and costs nothing.'
							: 'Starting or retrying can spend credit on the active version. The estimated hold for the reviewed settings is 360 seconds.'}
					</p>
				) : null}
				{state === 'ready' ? (
					<>
						<Label htmlFor="stock">Units on hand</Label>
						<div className="mt-2 flex flex-wrap gap-3">
							<Input
								id="stock"
								className="min-w-28 flex-1 tabular-nums"
								type="number"
								name="stock"
								defaultValue={300}
								min={0}
								max={600}
								required
								aria-describedby="stock-hint"
							/>
							<Button type="submit" disabled={busy} name="intent" value="start">
								{busy ? 'Saving…' : 'Start forecast'}
							</Button>
						</div>
						<p className="text-muted-foreground text-sm" id="stock-hint">
							Try a sample quantity from 0 to 600. You get one forecast per
							account in this mode.
						</p>
					</>
				) : null}
				{state === 'conflict' ? (
					<p role="alert">
						The service reported a conflict. Ask the operator to check the
						original request before doing more work.
					</p>
				) : null}
				{(state === 'unconfirmed' || state === 'conflict') && demo ? (
					<>
						<p>
							Check whether the local queue already accepted this request. This
							can restore a receipt without starting a forecast.
							{warning
								? ' If the queue changed, stop the app and worker, restore the original .cache/restock.db and restart the app.'
								: null}
						</p>
						<Button type="submit" disabled={busy} name="intent" value="recover">
							{intent === 'recover' ? 'Checking…' : 'Check local receipt'}
						</Button>
					</>
				) : null}
				{state === 'unconfirmed' && (canRetry || !demo) ? (
					canRetry ? (
						<>
							<p>
								The request may have arrived. Retrying will start the forecast
								if the first request never got there.
							</p>
							<Button type="submit" disabled={busy} name="intent" value="retry">
								{intent === 'retry' ? 'Retrying…' : 'Retry the same request'}
							</Button>
						</>
					) : (
						<p>
							The retry window has closed. Ask the operator to check the
							original run.
						</p>
					)
				) : null}
				{state === 'pending' ? (
					<>
						<p role="status">
							<strong>Request saved.</strong> You can close this page and return
							to <code>/restock</code> with the same account.
						</p>
						{demo && loaderData.workerCommand ? (
							<div className="space-y-2">
								<p>
									Run this command in the app directory to finish just this
									forecast. The app can be stopped while it runs.
								</p>
								<code className="bg-muted block rounded-md p-3 text-sm break-all">
									{loaderData.workerCommand}
								</code>
							</div>
						) : null}
						<Button type="submit" disabled={busy} name="intent" value="check">
							{busy ? 'Checking…' : 'Check result'}
						</Button>
					</>
				) : null}
				{state === 'succeeded' && stockouts != null ? (
					<section role="status" className="space-y-3">
						<h2 className="text-xl font-semibold tabular-nums">
							Demand exceeded stock in{' '}
							{(stockouts / 100000).toLocaleString('en-US', {
								style: 'percent',
								maximumFractionDigits: 3,
							})}{' '}
							of months
						</h2>
						<svg
							className="bg-muted h-3 w-full rounded-sm"
							aria-hidden="true"
							viewBox="0 0 100000 10"
							preserveAspectRatio="none"
						>
							<rect
								width={stockouts}
								height="10"
								className="fill-amber-700 dark:fill-amber-400"
							/>
						</svg>
						<p className="tabular-nums">
							You ran short in {stockouts.toLocaleString('en-US')} of 100,000
							simulated months. You had enough stock in{' '}
							{(100000 - stockouts).toLocaleString('en-US')}.
						</p>
						<p className="text-muted-foreground text-sm">
							Forecast saved. Sign in again to see the same result.
						</p>
					</section>
				) : null}
				{state === 'review' ? (
					<p>
						The receipt didn’t match the expected job. Ask the operator to check
						the saved run.
					</p>
				) : null}
				{state === 'unavailable' ? (
					<p>The run finished without a stored result. It may have expired.</p>
				) : null}
				{state === 'failed' ? <p>The forecast failed.</p> : null}
				{state === 'cancelled' ? <p>The forecast was cancelled.</p> : null}
				{state === 'timed_out' ? <p>The forecast timed out.</p> : null}
			</Form>
		</main>
	)
}
