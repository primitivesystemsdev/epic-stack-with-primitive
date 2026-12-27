// Copy beside a fresh first-job/ in a private folder. One synthetic owner,
// one approved sample. This calls the handler directly and opens no port.
// Never mount these callbacks in an app. They have no access checks.
import { existsSync, readFileSync } from 'node:fs'

const [command, ...extra] = process.argv.slice(2)
if (!['save', 'read'].includes(command) || extra.length) {
	console.error('Usage: node check-report.mjs save|read')
	process.exit(2)
}

const here = (path) => new URL(path, import.meta.url)
const save = command === 'save'
if (save && existsSync(here('first-job/requests.sqlite'))) {
	console.error('Existing queue. Use node check-report.mjs read instead.')
	process.exit(1)
}

const { createJobHandler } = await import(here('first-job/route.mjs').href)
const input = readFileSync(here('sample.json'))
const handle = createJobHandler({
	lookup: () => ({ key: 'report-1', input }),
	selectResult: (value) => value,
})
const request = new Request('https://report.invalid/', {
	method: save ? 'POST' : 'GET',
})
const response = await handle(request)
console.log(response.status, await response.text())
if (!response.ok) process.exitCode = 1
