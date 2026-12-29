import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import {
	cleanRuntimeCaches,
	cloneNodeModulesFromSeed,
	collectNodeModulesRelDirs,
	extractInstalledLockfile,
	findMatchingSeed,
	isGitVersionAtLeast,
	parseGitVersion,
	rewriteWorkspaceState,
} from './setup-worktree.ts'

const tempDirs: string[] = []

function makeTempDir(): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'setup-worktree-test-'))
	tempDirs.push(dir)
	return dir
}

function writeFile(filePath: string, content: string): void {
	fs.mkdirSync(path.dirname(filePath), { recursive: true })
	fs.writeFileSync(filePath, content)
}

function createFakeWorktree(
	dir: string,
	opts: {
		lockfile?: string
		workspaceYaml?: string
		installedLockfile?: string
		withModulesYaml?: boolean
		state?: Record<string, unknown> | string | null
		packages?: string[]
	}
): void {
	fs.mkdirSync(dir, { recursive: true })
	if (opts.lockfile !== undefined) {
		writeFile(path.join(dir, 'pnpm-lock.yaml'), opts.lockfile)
	}
	if (opts.workspaceYaml !== undefined) {
		writeFile(path.join(dir, 'pnpm-workspace.yaml'), opts.workspaceYaml)
	}
	for (const pkg of opts.packages ?? []) {
		fs.mkdirSync(path.join(dir, pkg), { recursive: true })
	}
	if (opts.installedLockfile !== undefined) {
		writeFile(path.join(dir, 'node_modules', '.pnpm', 'lock.yaml'), opts.installedLockfile)
	}
	if (opts.withModulesYaml) {
		writeFile(path.join(dir, 'node_modules', '.modules.yaml'), 'hoistPattern: ["*"]\n')
	}
	if (opts.state !== undefined && opts.state !== null) {
		const raw = typeof opts.state === 'string' ? opts.state : JSON.stringify(opts.state)
		writeFile(path.join(dir, 'node_modules', '.pnpm-workspace-state-v1.json'), raw)
	}
}

afterEach(() => {
	for (const dir of tempDirs.splice(0)) {
		fs.rmSync(dir, { recursive: true, force: true })
	}
})

describe('extractInstalledLockfile', () => {
	it('returns the second YAML document for multi-doc pnpm v12 lockfiles', () => {
		const doc1 = "---\nlockfileVersion: '9.0'\nimporters:\n  .:\n    configDependencies: {}\n"
		const doc2 = "lockfileVersion: '9.0'\nsettings:\n  autoInstallPeers: true\n"
		const full = Buffer.from(`${doc1}\n---\n${doc2}`)

		expect(extractInstalledLockfile(full).toString()).toBe(doc2)
	})

	it('returns single-document lockfiles unchanged', () => {
		const single = Buffer.from("lockfileVersion: '9.0'\n")
		expect(extractInstalledLockfile(single).toString()).toBe("lockfileVersion: '9.0'\n")
	})
})

describe('parseGitVersion & isGitVersionAtLeast', () => {
	it('parses standard and platform-suffixed git version strings', () => {
		expect(parseGitVersion('git version 2.56.1\n')).toEqual([2, 56])
		expect(parseGitVersion('git version 2.49.0 (Apple Git-154)\n')).toEqual([2, 49])
		expect(parseGitVersion('unexpected')).toBeNull()
	})

	it('compares major and minor versions accurately', () => {
		expect(isGitVersionAtLeast([2, 54], 2, 54)).toBe(true)
		expect(isGitVersionAtLeast([2, 56], 2, 54)).toBe(true)
		expect(isGitVersionAtLeast([3, 0], 2, 54)).toBe(true)
		expect(isGitVersionAtLeast([2, 53], 2, 54)).toBe(false)
		expect(isGitVersionAtLeast(null, 2, 54)).toBe(false)
	})
})

describe('findMatchingSeed', () => {
	const doc2 = "lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies: {}\n"
	const fullLock = `---\nlockfileVersion: '9.0'\n\n---\n${doc2}`
	const wsYaml = 'packages:\n  - packages/*\n'

	it('picks a same-parent sibling whose installed lockfile and workspace yaml match', () => {
		const parent = makeTempDir()
		const target = path.join(parent, 'wt-target')
		const stale = path.join(parent, 'wt-stale')
		const inProgress = path.join(parent, 'wt-in-progress')
		const match = path.join(parent, 'wt-match')

		createFakeWorktree(target, { lockfile: fullLock, workspaceYaml: wsYaml })
		createFakeWorktree(stale, {
			lockfile: fullLock,
			workspaceYaml: wsYaml,
			installedLockfile: "lockfileVersion: '9.0'\n# old\n",
			withModulesYaml: true,
			state: { projects: { [stale]: { name: 'root' } } },
		})
		createFakeWorktree(inProgress, {
			lockfile: fullLock,
			workspaceYaml: wsYaml,
			installedLockfile: doc2,
			withModulesYaml: true,
			state: '{invalid json',
		})
		createFakeWorktree(match, {
			lockfile: fullLock,
			workspaceYaml: wsYaml,
			installedLockfile: doc2,
			withModulesYaml: true,
			state: { projects: { [match]: { name: 'root' } } },
		})

		expect(findMatchingSeed(target)).toBe(match)
	})

	it('returns null when workspace yaml differs', () => {
		const parent = makeTempDir()
		const target = path.join(parent, 'wt-target')
		const sibling = path.join(parent, 'wt-sibling')

		createFakeWorktree(target, { lockfile: fullLock, workspaceYaml: wsYaml })
		createFakeWorktree(sibling, {
			lockfile: fullLock,
			workspaceYaml: 'packages:\n  - apps/*\n',
			installedLockfile: doc2,
			withModulesYaml: true,
			state: { projects: { [sibling]: { name: 'root' } } },
		})

		expect(findMatchingSeed(target)).toBeNull()
	})
})

describe('collectNodeModulesRelDirs, rewriteWorkspaceState & cleanRuntimeCaches', () => {
	it('collects only existing seed node_modules whose package exists in target', () => {
		const parent = makeTempDir()
		const seed = path.join(parent, 'seed')
		const target = path.join(parent, 'target')

		writeFile(path.join(seed, 'node_modules', '.modules.yaml'), '')
		writeFile(path.join(seed, 'packages', 'a', 'node_modules', 'dep'), '')
		writeFile(path.join(seed, 'packages', 'only-in-seed', 'node_modules', 'dep'), '')
		fs.mkdirSync(path.join(target, 'packages', 'a'), { recursive: true })

		const dirs = collectNodeModulesRelDirs(seed, target, {
			projects: {
				[seed]: { name: 'root' },
				[path.join(seed, 'packages', 'a')]: { name: 'a' },
				[path.join(seed, 'packages', 'only-in-seed')]: { name: 'only-in-seed' },
				[path.join(seed, 'packages', 'no-nm')]: { name: 'no-nm' },
			},
		})

		expect(dirs).toEqual(['node_modules', path.join('packages', 'a', 'node_modules')])
	})

	it('rewrites seed root paths to target root paths and validates JSON', () => {
		const raw = JSON.stringify({
			projects: {
				'/worktrees/seed': { name: 'root' },
				'/worktrees/seed/packages/a': { name: 'a' },
			},
			pnpmfiles: ['/worktrees/seed/node_modules/.pnpm-config/x/pnpmfile.cjs'],
		})
		const out = JSON.parse(rewriteWorkspaceState(raw, '/worktrees/seed', '/worktrees/target')) as {
			projects: Record<string, unknown>
			pnpmfiles: string[]
		}

		expect(Object.keys(out.projects)).toEqual(['/worktrees/target', '/worktrees/target/packages/a'])
		expect(out.pnpmfiles).toEqual(['/worktrees/target/node_modules/.pnpm-config/x/pnpmfile.cjs'])
	})

	it('removes runtime caches while preserving pnpm metadata and .bin', () => {
		const target = makeTempDir()
		writeFile(path.join(target, 'node_modules', '.bin', 'tool'), '#!/bin/sh\n')
		writeFile(path.join(target, 'node_modules', '.pnpm', 'lock.yaml'), 'lock')
		writeFile(path.join(target, 'node_modules', '.vite', 'cache'), 'x')
		writeFile(path.join(target, 'packages', 'a', 'node_modules', '.mf', 'state'), 'x')
		writeFile(path.join(target, 'packages', 'a', 'node_modules', '.vite-temp', 'tmp'), 'x')

		cleanRuntimeCaches(target, ['node_modules', path.join('packages', 'a', 'node_modules')])

		expect(fs.existsSync(path.join(target, 'node_modules', '.bin', 'tool'))).toBe(true)
		expect(fs.existsSync(path.join(target, 'node_modules', '.pnpm', 'lock.yaml'))).toBe(true)
		expect(fs.existsSync(path.join(target, 'node_modules', '.vite'))).toBe(false)
		expect(fs.existsSync(path.join(target, 'packages', 'a', 'node_modules', '.mf'))).toBe(false)
		expect(fs.existsSync(path.join(target, 'packages', 'a', 'node_modules', '.vite-temp'))).toBe(
			false
		)
	})

	it('cleans up partial target node_modules if reflink fails on unsupported platform', async () => {
		const parent = makeTempDir()
		const seed = path.join(parent, 'seed')
		const target = path.join(parent, 'target')
		createFakeWorktree(seed, {
			installedLockfile: 'lock',
			withModulesYaml: true,
			state: { projects: { [seed]: { name: 'root' } } },
		})
		fs.mkdirSync(target, { recursive: true })

		const res = await cloneNodeModulesFromSeed(seed, target, 'win32')
		expect(res.cloned).toBe(false)
		expect(fs.existsSync(path.join(target, 'node_modules'))).toBe(false)
	})
})
