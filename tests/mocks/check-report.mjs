// Copy beside a fresh first-job/ in a private folder. One synthetic owner,
// one approved sample. This calls the handler directly and opens no port.
// Never mount these callbacks in an app. They have no access checks.
import {
	closeSync,
	constants,
	existsSync,
	fstatSync,
	linkSync,
	mkdtempSync,
	openSync,
	readSync,
	rmSync,
	writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

const [command, ...extra] = process.argv.slice(2)
if (!['save', 'read', 'export'].includes(command) || extra.length) {
	console.error('Usage: node check-report.mjs save|read|export')
	process.exit(2)
}

const here = (path) => new URL(path, import.meta.url)
function publish(result) {
	// Stage beside the destination so the hard link stays on one filesystem.
	const scratch = mkdtempSync(here('.report-1-'))
	try {
		const staged = join(scratch, 'report-1.json')
		writeFileSync(staged, JSON.stringify(result), {
			flag: 'wx',
			mode: 0o600,
			flush: true,
		})
		// Only a complete file becomes visible. Never replace an existing name.
		linkSync(staged, here('report-1.json'))
	} finally {
		rmSync(scratch, { recursive: true, force: true })
	}
}

const save = command === 'save'
if (save && existsSync(here('first-job/requests.sqlite'))) {
	console.error('Existing queue. Use node check-report.mjs read instead.')
	process.exit(1)
}

// The worker refuses linked --input-file paths. Keep GET available for
// requests saved with older copies of this script.
function readSample() {
	const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = constants
	const flags = O_RDONLY | O_NONBLOCK | (save ? O_NOFOLLOW : 0)
	const fd = openSync(here('sample.json'), flags)
	try {
		if (!fstatSync(fd).isFile()) throw new Error('Expected a regular file')
		const bytes = Buffer.alloc(256 * 1024 + 1)
		let size = 0
		while (size < bytes.length) {
			const count = readSync(fd, bytes, size, bytes.length - size, null)
			if (!count) break
			size += count
		}
		return bytes.subarray(0, size)
	} finally {
		closeSync(fd)
	}
}

function stop(message) {
	console.error(message)
	console.error(
		save
			? 'Stopped before POST. Saved earlier? Run node check-report.mjs read.'
			: 'Restore the original sample.json bytes before reading.',
	)
	process.exit(1)
}

let input
try {
	input = readSample()
} catch {
	stop('Use a readable, regular sample.json file without symbolic links.')
}

const { checkJobInput } = await import('./first-job/check-job-input.mjs')
const checked = checkJobInput(input)
if (!checked.ok) stop(checked.error.message)

const { createJobHandler } = await import(here('first-job/route.mjs').href)
const handle = createJobHandler({
	lookup: () => ({ key: 'report-1', input }),
	selectResult: (value) => value,
})
const request = new Request('https://report.invalid/', {
	method: save ? 'POST' : 'GET',
})
const response = await handle(request)
if (command === 'export') {
	// A pending GET is also response.ok. Only publish a confirmed answer.
	const body = await response.json()
	if (
		response.status !== 200 ||
		body.status !== 'succeeded' ||
		!Object.hasOwn(body, 'result')
	) {
		console.error(
			`No confirmed result (HTTP ${response.status}). Run node check-report.mjs read.`,
		)
		process.exit(1)
	}
	try {
		publish(body.result)
	} catch (error) {
		if (error.code !== 'EEXIST') throw error
		console.error('report-1.json already exists. Nothing was replaced.')
		process.exit(1)
	}
	console.log('Saved report-1.json')
} else {
	console.log(response.status, await response.text())
	if (!response.ok) process.exitCode = 1
}
