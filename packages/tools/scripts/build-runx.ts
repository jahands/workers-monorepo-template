import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

// Heavy/native dependencies loaded from node_modules at runtime instead of AOT-compiled into runx.
export const RUNX_EXTERNAL_DEPS = ['typescript', 'esbuild'] as const

function parseOutfile(argv: readonly string[]): string {
	const toolsDir = path.resolve(import.meta.dirname, '..')
	let outfile = path.join(toolsDir, '.cache', 'runx')

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i]
		if (arg === '--outfile' && argv[i + 1]) {
			outfile = path.resolve(argv[++i] as string)
		} else if (arg?.startsWith('--outfile=')) {
			outfile = path.resolve(arg.slice('--outfile='.length))
		} else if (arg === '-h' || arg === '--help') {
			console.log(
				'Usage: build-runx.ts [--outfile <path>]\n\nCompiles runx to a Bun AOT program file (--no-compile-runtime --compile-in-place).'
			)
			process.exit(0)
		} else {
			throw new Error(`Unknown argument: ${arg}`)
		}
	}

	return outfile
}

function buildRunxAot(outfile: string): void {
	const startedAt = new Date()
	const toolsDir = path.resolve(import.meta.dirname, '..')
	const repoRoot = path.resolve(toolsDir, '../..')
	const entry = path.join(toolsDir, 'src/bin/runx.cmd.ts')

	fs.mkdirSync(path.dirname(outfile), { recursive: true })
	const tmpOut = `${outfile}.tmp.${process.pid}`

	try {
		const res = spawnSync(
			process.execPath,
			[
				'compile',
				'--no-compile-runtime',
				'--compile-in-place',
				'--aot-allow-code-from-disk',
				'--compile-autoload-package-json',
				'--no-compile-function-source',
				...RUNX_EXTERNAL_DEPS.flatMap((dep) => ['--external', dep]),
				'--outfile',
				tmpOut,
				entry,
			],
			{ cwd: repoRoot, stdio: ['ignore', 'pipe', 'pipe'] }
		)
		if (res.status !== 0) {
			const stderr = res.stderr.toString().trim()
			const stdout = res.stdout.toString().trim()
			throw new Error(`bun compile failed (${res.status ?? 'signal'}): ${stderr || stdout}`)
		}

		// Stamp mtime to build start so edits made during compilation still trigger a rebuild.
		fs.utimesSync(tmpOut, startedAt, startedAt)
		fs.renameSync(tmpOut, outfile)
	} finally {
		fs.rmSync(tmpOut, { force: true })
	}
}

if (import.meta.main) {
	const t0 = performance.now()
	const outfile = parseOutfile(process.argv.slice(2))
	buildRunxAot(outfile)
	const elapsedMs = Math.round(performance.now() - t0)
	const sizeMb = (fs.statSync(outfile).size / (1024 * 1024)).toFixed(1)
	console.log(`Built ${outfile} (${sizeMb} MB, aot) in ${elapsedMs}ms`)
}
