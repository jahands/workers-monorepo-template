import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

const WORKSPACE_STATE_REL = path.join('node_modules', '.pnpm-workspace-state-v1.json')
const INSTALLED_LOCKFILE_REL = path.join('node_modules', '.pnpm', 'lock.yaml')
const MODULES_YAML_REL = path.join('node_modules', '.modules.yaml')
const RUNTIME_CACHE_DIRS = ['.mf', '.vite', '.vite-temp', '.cache', '.tmp'] as const
const DOC_SEPARATOR = Buffer.from('\n---\n')

export interface WorkspaceState {
	projects?: Record<string, unknown>
}

export interface CloneResult {
	cloned: boolean
	seed?: string
	dirCount?: number
	reason?: string
}

// pnpm v12 prefixes pnpm-lock.yaml with a config-dependencies YAML document before the installed lockfile.
export function extractInstalledLockfile(lockfile: Buffer): Buffer {
	if (!lockfile.subarray(0, 4).equals(Buffer.from('---\n'))) {
		return lockfile
	}
	const sep = lockfile.indexOf(DOC_SEPARATOR)
	if (sep === -1) {
		return lockfile
	}
	return lockfile.subarray(sep + DOC_SEPARATOR.length)
}

export function parseGitVersion(versionOutput: string): [number, number] | null {
	const match = /git version (\d+)\.(\d+)/.exec(versionOutput)
	if (!match) {
		return null
	}
	return [Number(match[1]), Number(match[2])]
}

export function isGitVersionAtLeast(
	version: [number, number] | null,
	minMajor: number,
	minMinor: number
): boolean {
	if (!version) {
		return false
	}
	const [major, minor] = version
	return major > minMajor || (major === minMajor && minor >= minMinor)
}

// Same parent directory is required because pnpm's GVS uses depth-dependent relative symlinks.
export function findMatchingSeed(targetRoot: string): string | null {
	const resolvedTarget = path.resolve(targetRoot)
	const lockfilePath = path.join(resolvedTarget, 'pnpm-lock.yaml')
	const workspaceYamlPath = path.join(resolvedTarget, 'pnpm-workspace.yaml')
	if (!fs.existsSync(lockfilePath) || !fs.existsSync(workspaceYamlPath)) {
		return null
	}

	const expectedLockfile = extractInstalledLockfile(fs.readFileSync(lockfilePath))
	const expectedWorkspace = fs.readFileSync(workspaceYamlPath)
	const parentDir = path.dirname(resolvedTarget)

	let entries: fs.Dirent[]
	try {
		entries = fs.readdirSync(parentDir, { withFileTypes: true })
	} catch {
		return null
	}

	for (const entry of entries) {
		if (!entry.isDirectory()) {
			continue
		}
		const candidate = path.join(parentDir, entry.name)
		if (candidate === resolvedTarget) {
			continue
		}

		const candidateWorkspace = path.join(candidate, 'pnpm-workspace.yaml')
		const candidateLockfile = path.join(candidate, INSTALLED_LOCKFILE_REL)
		const candidateModulesYaml = path.join(candidate, MODULES_YAML_REL)
		const candidateState = path.join(candidate, WORKSPACE_STATE_REL)

		if (
			!fs.existsSync(candidateWorkspace) ||
			!fs.existsSync(candidateLockfile) ||
			!fs.existsSync(candidateModulesYaml) ||
			!fs.existsSync(candidateState)
		) {
			continue
		}

		try {
			const wsBuf = fs.readFileSync(candidateWorkspace)
			if (!wsBuf.equals(expectedWorkspace)) {
				continue
			}
			const lockBuf = fs.readFileSync(candidateLockfile)
			if (!lockBuf.equals(expectedLockfile)) {
				continue
			}
			// pnpm writes .pnpm-workspace-state-v1.json last, so valid JSON means install finished.
			const parsed = JSON.parse(fs.readFileSync(candidateState, 'utf8')) as WorkspaceState
			if (!parsed.projects || Object.keys(parsed.projects).length === 0) {
				continue
			}
			return candidate
		} catch {
			continue
		}
	}

	return null
}

export function collectNodeModulesRelDirs(
	seedRoot: string,
	targetRoot: string,
	state: WorkspaceState
): string[] {
	const resolvedSeed = path.resolve(seedRoot)
	const resolvedTarget = path.resolve(targetRoot)
	const prefix = `${resolvedSeed}${path.sep}`
	const dirs = new Set<string>()

	for (const projectPath of Object.keys(state.projects ?? {})) {
		let rel = ''
		if (projectPath === resolvedSeed) {
			rel = ''
		} else if (projectPath.startsWith(prefix)) {
			rel = projectPath.slice(prefix.length)
		} else {
			continue
		}

		const relNodeModules = rel === '' ? 'node_modules' : path.join(rel, 'node_modules')
		const seedDir = path.join(resolvedSeed, relNodeModules)
		const targetParent = rel === '' ? resolvedTarget : path.join(resolvedTarget, rel)
		if (fs.existsSync(seedDir) && fs.existsSync(targetParent)) {
			dirs.add(relNodeModules)
		}
	}

	return [...dirs].sort()
}

export function rewriteWorkspaceState(
	rawState: string,
	seedRoot: string,
	targetRoot: string
): string {
	const resolvedSeed = path.resolve(seedRoot)
	const resolvedTarget = path.resolve(targetRoot)
	const rewritten = rawState.replaceAll(resolvedSeed, resolvedTarget)
	JSON.parse(rewritten)
	return rewritten
}

function chunkItems<T>(items: T[], count: number): T[][] {
	const chunks: T[][] = Array.from({ length: Math.min(count, items.length) }, () => [])
	for (let i = 0; i < items.length; i++) {
		chunks[i % chunks.length]!.push(items[i]!)
	}
	return chunks
}

async function copyChunkLinux(
	seedRoot: string,
	targetRoot: string,
	relDirs: string[]
): Promise<void> {
	await execFileAsync('cp', ['-a', '--reflink=always', '--parents', ...relDirs, targetRoot], {
		cwd: seedRoot,
	})
}

async function cloneDarwin(seedRoot: string, targetRoot: string, relDirs: string[]): Promise<void> {
	// APFS clonefile(2) clones each node_modules tree in kernel space.
	const { dlopen, FFIType } = await import('bun:ffi')
	const lib = dlopen('/usr/lib/libSystem.B.dylib', {
		clonefile: {
			args: [FFIType.cstring, FFIType.cstring, FFIType.u32],
			returns: FFIType.i32,
		},
	})
	try {
		for (const relDir of relDirs) {
			const src = Buffer.from(`${path.join(seedRoot, relDir)}\0`)
			const dst = Buffer.from(`${path.join(targetRoot, relDir)}\0`)
			const rc = lib.symbols.clonefile(src, dst, 0)
			if (rc !== 0) {
				throw new Error(`clonefile failed for ${relDir} (rc=${rc})`)
			}
		}
	} finally {
		lib.close()
	}
}

export function cleanRuntimeCaches(targetRoot: string, relNodeModulesDirs: string[]): void {
	for (const relDir of relNodeModulesDirs) {
		const nmDir = path.join(targetRoot, relDir)
		for (const cacheName of RUNTIME_CACHE_DIRS) {
			const cachePath = path.join(nmDir, cacheName)
			if (fs.existsSync(cachePath)) {
				fs.rmSync(cachePath, { recursive: true, force: true })
			}
		}
	}
}

export async function cloneNodeModulesFromSeed(
	seedRoot: string,
	targetRoot: string,
	platform: NodeJS.Platform = process.platform
): Promise<CloneResult> {
	if (platform !== 'linux' && platform !== 'darwin') {
		return { cloned: false, reason: `unsupported platform: ${platform}` }
	}

	const resolvedSeed = path.resolve(seedRoot)
	const resolvedTarget = path.resolve(targetRoot)
	const rawState = fs.readFileSync(path.join(resolvedSeed, WORKSPACE_STATE_REL), 'utf8')
	const state = JSON.parse(rawState) as WorkspaceState
	const relDirs = collectNodeModulesRelDirs(resolvedSeed, resolvedTarget, state)
	if (!relDirs.includes('node_modules')) {
		return { cloned: false, reason: 'seed missing root node_modules' }
	}

	try {
		if (platform === 'linux') {
			const nestedDirs = relDirs.filter((d) => d !== 'node_modules')
			const workers = Math.min(8, Math.max(1, os.availableParallelism()))
			const chunks = [['node_modules'], ...chunkItems(nestedDirs, workers)]
			await Promise.all(chunks.map((chunk) => copyChunkLinux(resolvedSeed, resolvedTarget, chunk)))
		} else {
			await cloneDarwin(resolvedSeed, resolvedTarget, relDirs)
		}
		cleanRuntimeCaches(resolvedTarget, relDirs)

		const rewritten = rewriteWorkspaceState(rawState, resolvedSeed, resolvedTarget)
		const statePath = path.join(resolvedTarget, WORKSPACE_STATE_REL)
		const tmpPath = `${statePath}.tmp.${process.pid}`
		fs.writeFileSync(tmpPath, rewritten)
		fs.renameSync(tmpPath, statePath)

		return { cloned: true, seed: resolvedSeed, dirCount: relDirs.length }
	} catch (error) {
		for (const relDir of relDirs) {
			fs.rmSync(path.join(resolvedTarget, relDir), { recursive: true, force: true })
		}
		return {
			cloned: false,
			reason: error instanceof Error ? error.message : String(error),
		}
	}
}

function runInherit(cmd: string, args: string[], env: NodeJS.ProcessEnv): Promise<number> {
	return new Promise((resolve, reject) => {
		const child = spawn(cmd, args, { stdio: 'inherit', env })
		child.on('error', reject)
		child.on('close', (code) => resolve(code ?? 1))
	})
}

export async function hasGlobalHkHooks(): Promise<boolean> {
	try {
		const [{ stdout: versionOut }, { stdout: hookOut }] = await Promise.all([
			execFileAsync('git', ['--version']),
			execFileAsync('git', ['config', '--global', '--get-regexp', '^hook\\.hk-']),
		])
		// hk 2.12 only uses global hook.* config on Git >= 2.54; older Git needs local hooks.
		return isGitVersionAtLeast(parseGitVersion(versionOut), 2, 54) && hookOut.trim().length > 0
	} catch {
		return false
	}
}

async function ensureHkHooks(env: NodeJS.ProcessEnv): Promise<void> {
	if (await hasGlobalHkHooks()) {
		return
	}
	const code = await runInherit('mise', ['x', '--', 'hk', 'install', '--mise'], env)
	if (code !== 0) {
		throw new Error(`hk install exited with code ${code}`)
	}
}

async function installDeps(targetRoot: string, env: NodeJS.ProcessEnv): Promise<void> {
	const rootNodeModules = path.join(targetRoot, 'node_modules')
	const isFreshWorktree = !fs.existsSync(rootNodeModules)

	if (isFreshWorktree) {
		const seed = findMatchingSeed(targetRoot)
		if (seed) {
			const res = await cloneNodeModulesFromSeed(seed, targetRoot)
			if (res.cloned) {
				console.log(`Cloned ${res.dirCount} node_modules directories from ${path.basename(seed)}`)
				return
			}
		}

		const offlineCode = await runInherit(
			'pnpm',
			['install', '--offline', '--frozen-lockfile', '--trust-lockfile'],
			env
		)
		if (offlineCode === 0) {
			return
		}
	}

	const fallbackCode = await runInherit('pnpm', ['install', '--prefer-offline'], env)
	if (fallbackCode !== 0) {
		throw new Error(`pnpm install exited with code ${fallbackCode}`)
	}
}

export async function runSetupWorktree(targetRoot: string = process.cwd()): Promise<void> {
	const env: NodeJS.ProcessEnv = {
		...process.env,
		MISE_SELF_UPDATE_AUTO: '0',
		SKIP_TURBO_CONFIG: '1',
	}
	await Promise.all([installDeps(targetRoot, env), ensureHkHooks(env)])
}

if (import.meta.main) {
	await runSetupWorktree()
}
