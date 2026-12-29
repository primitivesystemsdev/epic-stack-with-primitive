// Copy beside a fresh first-job/ in a private folder. One synthetic owner,
// one approved sample. This calls the handler directly and opens no port.
// Never mount these callbacks in an app. They have no access checks.
import {
	closeSync,
	constants,
	existsSync,
	fstatSync,
	linkSync,
	lstatSync,
	mkdtempSync,
	openSync,
	readSync,
	rmSync,
	writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

const [command, ...args] = process.argv.slice(2)
const compare = args[0] === '--expect'
const extra = compare ? args.slice(2) : args
if (
	(compare && (!['export', 'verify'].includes(command) || !args[1])) ||
	!['save', 'read', 'export', 'verify'].includes(command) ||
	extra.length > (command === 'verify' ? 1 : 0)
) {
	console.error(
		'Usage: node check-report.mjs save | read | export [--expect ANSWER] | verify [--expect ANSWER] [FILE]',
	)
	process.exit(2)
}
if (
	command === 'verify' &&
	!extra.length &&
	process.cwd() !== import.meta.dirname
) {
	console.error('From another folder, pass the file to check after verify.')
	process.exit(2)
}

const here = (path) => new URL(path, import.meta.url)
function publish(bytes) {
	// Stage beside the destination so the hard link stays on one filesystem.
	const scratch = mkdtempSync(here('.report-1-'))
	try {
		const staged = join(scratch, 'report-1.json')
		writeFileSync(staged, bytes, {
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

if (save && lstatSync(here('report-1.json'), { throwIfNoEntry: false })) {
	console.error(
		'Found report-1.json without its queue. Restore the original folder before reading.',
	)
	process.exit(1)
}

// The worker refuses linked --input-file paths. Keep GET available for
// requests saved with older copies of this script.
function readRegular(path, noFollow) {
	const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = constants
	const flags = O_RDONLY | O_NONBLOCK | (noFollow ? O_NOFOLLOW : 0)
	const fd = openSync(path, flags)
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

function verify(expected, file) {
	const label = file === undefined ? 'report-1.json' : 'The selected file'
	let bytes
	try {
		bytes = readRegular(file ?? here('report-1.json'), true)
	} catch {
		console.error('Use a readable, regular file. Symlinks are unsupported.')
		process.exit(1)
	}
	if (!bytes.equals(expected)) {
		console.error(`${label} differs from the saved result.`)
		process.exit(1)
	}
	console.log(`${label} matches the saved result.`)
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
	input = readRegular(here('sample.json'), save)
} catch {
	stop('Use a readable, regular sample.json file without symbolic links.')
}

const { checkJobInput, parseJobInput } = await import(
	'./first-job/check-job-input.mjs'
)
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
if (command === 'export' || command === 'verify') {
	// A pending GET is also response.ok. Require a confirmed answer.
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
	if (compare) {
		let answer
		try {
			answer = parseJobInput(readRegular(args[1], true))
		} catch {
			console.error('Use a regular file with one valid JSON answer up to 256 KiB.')
			process.exit(1)
		}
		if (!isDeepStrictEqual(body.result, answer)) {
			console.error('The saved result differs from the expected answer.')
			process.exit(1)
		}
	}
	const expected = Buffer.from(JSON.stringify(body.result))
	if (command === 'verify') {
		verify(expected, extra[0])
	} else {
		try {
			publish(expected)
		} catch (error) {
			if (error.code !== 'EEXIST') throw error
			console.error(
				'report-1.json already exists. Nothing was replaced. Run node check-report.mjs verify' +
					(compare ? ' with the same --expect file.' : '.'),
			)
			process.exit(1)
		}
		console.log('Saved report-1.json')
	}
	if (compare) console.log('The saved result matches the expected answer.')
} else {
	console.log(response.status, await response.text())
	if (!response.ok) process.exitCode = 1
}
