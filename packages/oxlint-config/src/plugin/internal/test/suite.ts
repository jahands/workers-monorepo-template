import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import pMap from 'p-map'
import { test } from 'vitest'
import * as z from 'zod/v4'
import { $ } from 'zx'

export interface FixtureFile {
	filePath: string
	content: string
}

export interface RunOxlintOptions {
	configFile?: string
}

export function dedent(input: string): string {
	const lines = input
		.replace(/^\r?\n/, '')
		.replace(/\r?\n\s*$/, '')
		.split('\n')
	const indents = lines
		.filter((line) => line.trim().length > 0)
		.map((line) => line.match(/^[ \t]*/)?.[0].length ?? 0)
	const minIndent = indents.length > 0 ? Math.min(...indents) : 0
	return lines.map((line) => line.slice(minIndent)).join('\n')
}

type OxlintOutput = z.infer<typeof OxlintOutput>
const OxlintOutput = z.object({
	diagnostics: z.array(
		z.object({
			code: z.string(),
			message: z.string(),
			filename: z.string(),
		})
	),
})

const testRoot = path.dirname(fileURLToPath(import.meta.url))
const packageRoot = path.resolve(testRoot, '../../../..')
const fixturesDir = path.join(testRoot, 'fixtures')
const oxlintBinPath = path.join(packageRoot, 'node_modules/.bin/oxlint')

interface OxlintResult {
	diagnostics: Array<{ code: string; message: string }>
}

interface Batch {
	readonly files: string[]
	readonly stdout: Promise<string>
}

const batches = new Map<string, Batch>()

// Share one oxlint process across concurrent tests using the same config args.
function oxlint(args: readonly string[], files: readonly string[]): Promise<string> {
	const key = args.join(' ')
	let batch = batches.get(key)
	if (batch === undefined) {
		const batchFiles: string[] = []
		const stdout = setTimeout(20).then(() => {
			batches.delete(key)
			return $({
				cwd: packageRoot,
				nothrow: true,
			})`${oxlintBinPath} ${args} ${batchFiles}`.text()
		})
		batch = { files: batchFiles, stdout }
		batches.set(key, batch)
	}
	batch.files.push(...files)
	return batch.stdout
}

export function testSuite(): TestSuite {
	return new TestSuite()
}

class TestSuite {
	get test() {
		return test.extend<{ h: TestHarness }>({
			h: async ({ task: _task }, use) => {
				const testDir = await fs.mkdtemp(
					path.join(await fs.realpath(os.tmpdir()), 'repo-oxlint-rules-')
				)
				const harness = new TestHarness(this, testDir)

				try {
					await use(harness)
				} finally {
					await harness.dispose()
				}
			},
		})
	}

	get it() {
		return this.test
	}
}

class TestHarness {
	constructor(
		readonly suite: TestSuite,
		private readonly testDir: string
	) {}

	async runOxlint(files: FixtureFile[], opts: RunOxlintOptions = {}): Promise<OxlintResult> {
		if (files.length === 0) {
			throw new Error('runOxlint requires at least one fixture file.')
		}

		const fixturePaths = await this.writeFixtures(files)
		const oxlintConfigPath = path.join(fixturesDir, opts.configFile ?? 'oxlint.config.ts')

		const res = await oxlint(['--config', oxlintConfigPath, '--format', 'json'], fixturePaths)

		if (res.length === 0) {
			throw new Error('oxlint did not write JSON output to stdout.')
		}

		const { diagnostics } = OxlintOutput.parse(JSON.parse(res))
		return {
			diagnostics: diagnostics
				.filter(
					({ code, filename }) => fixturePaths.includes(filename) && code.startsWith('@repo(')
				)
				.map(({ code, message }) => ({ code, message })),
		}
	}

	private async writeFixtures(files: FixtureFile[]): Promise<string[]> {
		const testDirPath = path.resolve(this.testDir)

		return pMap(
			files,
			async ({ filePath, content }) => {
				const fixturePath = path.resolve(testDirPath, filePath)
				const relativePath = path.relative(testDirPath, fixturePath)
				if (relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
					throw new Error(`Fixture path must stay within the test directory: ${filePath}`)
				}

				await fs.mkdir(path.dirname(fixturePath), { recursive: true })
				await fs.writeFile(fixturePath, content)
				return fixturePath
			},
			{ concurrency: 100 }
		)
	}

	async dispose(): Promise<void> {
		await fs.rm(this.testDir, { recursive: true, force: true })
	}
}
