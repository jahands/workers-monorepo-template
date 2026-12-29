import * as fsp from 'node:fs/promises'
import nodePath from 'node:path'
import * as CliError from 'effect/cli/CliError'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Schema from 'effect/Schema'

import type { Dirent } from 'node:fs'

export class FsJsonError extends Schema.TaggedError<FsJsonError>('@repo/tools/core/FsJsonError')(
	'FsJsonError',
	{
		path: Schema.String,
		message: Schema.String,
		cause: Schema.optional(Schema.Defect()),
	}
) {
	override get [CliError.userMessage]() {
		return this.message
	}
}

export class GlobError extends Schema.TaggedError<GlobError>('@repo/tools/core/GlobError')(
	'GlobError',
	{
		message: Schema.String,
		cause: Schema.optional(Schema.Defect()),
	}
) {
	override get [CliError.userMessage]() {
		return this.message
	}
}

const decodeUnknownJson = Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown))
const encodePrettyJson2 = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown, { space: 2 }))

export const pathExists = Effect.fnUntraced(function* (
	targetPath: string
): Effect.fn.Return<boolean, never, FileSystem.FileSystem> {
	const fs = yield* FileSystem.FileSystem
	return yield* fs.exists(targetPath).pipe(Effect.orElseSucceed(() => false))
})

export const dirExists = Effect.fnUntraced(function* (
	targetPath: string
): Effect.fn.Return<boolean, never, FileSystem.FileSystem> {
	const fs = yield* FileSystem.FileSystem
	return yield* fs.stat(targetPath).pipe(
		Effect.map((info) => info.type === 'Directory'),
		Effect.orElseSucceed(() => false)
	)
})

export const readJsonUnknown = Effect.fnUntraced(function* (
	filePath: string
): Effect.fn.Return<unknown, FsJsonError, FileSystem.FileSystem> {
	const fs = yield* FileSystem.FileSystem
	const raw = yield* fs
		.readFileString(filePath)
		.pipe(
			Effect.mapError(
				(cause) => new FsJsonError({ path: filePath, message: `Failed to read ${filePath}`, cause })
			)
		)
	return yield* decodeUnknownJson(raw).pipe(
		Effect.mapError(
			(cause) =>
				new FsJsonError({ path: filePath, message: `Failed to parse JSON in ${filePath}`, cause })
		)
	)
})

export const writeJson = Effect.fnUntraced(function* (
	filePath: string,
	data: unknown,
	spaces: number | string = 2
): Effect.fn.Return<void, FsJsonError, FileSystem.FileSystem> {
	const fs = yield* FileSystem.FileSystem
	const encode =
		spaces === 2
			? encodePrettyJson2
			: Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown, { space: spaces }))
	const formatted = yield* encode(data).pipe(
		Effect.mapError(
			(cause) =>
				new FsJsonError({
					path: filePath,
					message: `Failed to serialize JSON for ${filePath}`,
					cause,
				})
		)
	)
	yield* fs
		.writeFileString(filePath, `${formatted}\n`)
		.pipe(
			Effect.mapError(
				(cause) =>
					new FsJsonError({ path: filePath, message: `Failed to write ${filePath}`, cause })
			)
		)
})

export interface GlobOptions {
	readonly cwd?: string | undefined
	readonly dot?: boolean | undefined
	readonly ignore?: readonly string[] | undefined
	readonly onlyFiles?: boolean | undefined
	readonly onlyDirectories?: boolean | undefined
	readonly absolute?: boolean | undefined
	readonly followSymbolicLinks?: boolean | undefined
}

const GLOB_MAGIC = /[*?[\]{}()!]/

function normalizePosix(p: string): string {
	return p.replaceAll('\\', '/').replace(/^(?:\.\/|\/)+/, '')
}

function hasGlobMagic(segment: string): boolean {
	return GLOB_MAGIC.test(segment)
}

function isMissingFsError(err: unknown): boolean {
	if (typeof err !== 'object' || err === null || !('code' in err)) {
		return false
	}
	const code = (err as { readonly code?: unknown }).code
	return code === 'ENOENT' || code === 'ENOTDIR' || code === 'ELOOP'
}

function staticPrefix(normalizedPattern: string): string {
	const parts = normalizedPattern.split('/')
	const prefix: string[] = []
	for (let i = 0; i < parts.length - 1; i++) {
		const part = parts[i]
		if (!part || hasGlobMagic(part)) {
			break
		}
		prefix.push(part)
	}
	return prefix.join('/')
}

interface CompiledIgnores {
	readonly ignoredDirNames: ReadonlySet<string>
	readonly patterns: readonly string[]
	readonly dirPatterns: readonly string[]
}

function compileIgnores(ignore: readonly string[] | undefined): CompiledIgnores {
	const ignoredDirNames = new Set<string>()
	const patterns: string[] = []
	const dirPatterns: string[] = []

	for (const raw of ignore ?? []) {
		const pat = normalizePosix(raw)
		if (!pat) continue
		patterns.push(pat)

		const simpleDirMatch = /^\*\*\/([^/*?[\]{}()!]+)(?:\/\*\*)?$/.exec(pat)
		if (simpleDirMatch?.[1]) {
			ignoredDirNames.add(simpleDirMatch[1])
			continue
		}

		if (pat.endsWith('/**')) {
			dirPatterns.push(pat.slice(0, -3))
		}
	}

	return { ignoredDirNames, patterns, dirPatterns }
}

function isDirIgnored(relDir: string, name: string, compiled: CompiledIgnores): boolean {
	if (compiled.ignoredDirNames.has(name)) {
		return true
	}
	for (const pat of compiled.dirPatterns) {
		if (nodePath.matchesGlob(relDir, pat)) {
			return true
		}
	}
	for (const pat of compiled.patterns) {
		if (nodePath.matchesGlob(relDir, pat)) {
			return true
		}
	}
	return false
}

function isPathIgnored(relPath: string, compiled: CompiledIgnores): boolean {
	for (const pat of compiled.patterns) {
		if (nodePath.matchesGlob(relPath, pat)) {
			return true
		}
	}
	return false
}

function expandSegmentBraces(segment: string): string[] {
	const match = /^([^{}]*)\{([^{}]+)\}([^{}]*)$/.exec(segment)
	if (!match) {
		return [segment]
	}
	const [, prefix = '', body = '', suffix = ''] = match
	return body.split(',').map((alt) => `${prefix}${alt}${suffix}`)
}

function segmentExplicitlyMatchesDot(segment: string, name: string): boolean {
	for (const alt of expandSegmentBraces(segment)) {
		if (alt.startsWith('.') && nodePath.matchesGlob(name, alt)) {
			return true
		}
	}
	return false
}

// Bun's path.matchesGlob matches leading dots with `*`, so enforce dot: false explicitly.
function allowsDotEntry(
	relPath: string,
	name: string,
	dot: boolean,
	patterns: readonly string[]
): boolean {
	if (dot || !name.startsWith('.')) {
		return true
	}
	const depth = relPath.split('/').length - 1
	for (const pat of patterns) {
		const patParts = pat.split('/')
		const hasGlobstar = patParts.includes('**')
		if (hasGlobstar) {
			if (patParts.some((seg) => segmentExplicitlyMatchesDot(seg, name))) {
				return true
			}
		} else {
			const seg = patParts[depth]
			if (seg !== undefined && segmentExplicitlyMatchesDot(seg, name)) {
				return true
			}
		}
	}
	return false
}

type AncestorNode = {
	readonly real: string
	readonly parent: AncestorNode | null
}

function hasAncestor(node: AncestorNode | null, real: string): boolean {
	for (let cur = node; cur !== null; cur = cur.parent) {
		if (cur.real === real) {
			return true
		}
	}
	return false
}

const DOT_PLACEHOLDER = '\uE000'

function matchesGlobPattern(rel: string, pat: string, dot: boolean): boolean {
	if (nodePath.matchesGlob(rel, pat)) {
		return true
	}
	if (!dot) {
		return false
	}
	const normRel = rel.replace(/(^|\/)\./g, `$1${DOT_PLACEHOLDER}`)
	const normPat = pat.replace(/(^|\/|\{|,)\./g, `$1${DOT_PLACEHOLDER}`)
	return nodePath.matchesGlob(normRel, normPat)
}

function isPrefixIgnored(rel: string, compiled: CompiledIgnores): boolean {
	const parts = rel.split('/')
	let current = ''
	for (const part of parts) {
		current = current ? `${current}/${part}` : part
		if (isDirIgnored(current, part, compiled)) {
			return true
		}
	}
	return false
}

async function scanSubtree(
	root: string,
	startRel: string,
	compiled: CompiledIgnores,
	patterns: readonly string[],
	options: {
		readonly dot: boolean
		readonly followSymbolicLinks: boolean
		readonly onlyFiles: boolean
		readonly onlyDirectories: boolean
		readonly absolute: boolean
	},
	seen: Set<string>,
	results: string[]
): Promise<void> {
	if (startRel && isPrefixIgnored(startRel, compiled)) {
		return
	}
	const startAbs = startRel ? nodePath.join(root, startRel) : root
	let startReal: string
	try {
		startReal = await fsp.realpath(startAbs)
	} catch (err) {
		if (isMissingFsError(err)) {
			return
		}
		throw err
	}

	const hasGlobstar = patterns.some((pat) => pat.includes('**'))
	const maxDepth = hasGlobstar
		? Number.POSITIVE_INFINITY
		: Math.max(...patterns.map((pat) => pat.split('/').length - 1))
	const startDepth = startRel ? startRel.split('/').length : 0

	const walkDir = async (
		absDir: string,
		relDir: string,
		depth: number,
		ancestors: AncestorNode
	): Promise<void> => {
		let dirents: Dirent[]
		try {
			dirents = await fsp.readdir(absDir, { withFileTypes: true })
		} catch (err) {
			if (isMissingFsError(err)) {
				return
			}
			throw err
		}

		const subdirs: Array<{ abs: string; rel: string; ancestors: AncestorNode }> = []

		for (const entry of dirents) {
			const rel = relDir ? `${relDir}/${entry.name}` : entry.name
			const abs = nodePath.join(absDir, entry.name)

			if (!allowsDotEntry(rel, entry.name, options.dot, patterns)) {
				continue
			}

			let isDirectory = entry.isDirectory()
			let isFile = entry.isFile()

			if (entry.isSymbolicLink()) {
				if (!options.followSymbolicLinks) {
					continue
				}
				try {
					const st = await fsp.stat(abs)
					isDirectory = st.isDirectory()
					isFile = st.isFile()
				} catch (err) {
					if (isMissingFsError(err)) {
						continue
					}
					throw err
				}
			}

			if (isDirectory) {
				if (isDirIgnored(rel, entry.name, compiled)) {
					continue
				}

				if (
					!options.onlyFiles &&
					patterns.some((pat) => matchesGlobPattern(rel, pat, options.dot))
				) {
					const val = options.absolute ? abs : rel
					if (!seen.has(val)) {
						seen.add(val)
						results.push(val)
					}
				}

				if (depth >= maxDepth) {
					continue
				}

				let childReal: string
				if (entry.isSymbolicLink()) {
					try {
						childReal = await fsp.realpath(abs)
					} catch (err) {
						if (isMissingFsError(err)) {
							continue
						}
						throw err
					}
					if (hasAncestor(ancestors, childReal)) {
						continue
					}
				} else {
					childReal = nodePath.join(ancestors.real, entry.name)
				}

				subdirs.push({ abs, rel, ancestors: { real: childReal, parent: ancestors } })
				continue
			}

			if (isFile && !options.onlyDirectories) {
				if (isPathIgnored(rel, compiled)) {
					continue
				}
				if (patterns.some((pat) => matchesGlobPattern(rel, pat, options.dot))) {
					const val = options.absolute ? abs : rel
					if (!seen.has(val)) {
						seen.add(val)
						results.push(val)
					}
				}
			}
		}

		if (subdirs.length > 0) {
			await Promise.all(subdirs.map((d) => walkDir(d.abs, d.rel, depth + 1, d.ancestors)))
		}
	}

	await walkDir(startAbs, startRel, startDepth, { real: startReal, parent: null })
}

async function runGlob(
	patternInput: string | readonly string[],
	options?: GlobOptions
): Promise<string[]> {
	const cwd = nodePath.resolve(options?.cwd ?? process.cwd())
	const rawPatterns = Array.isArray(patternInput) ? patternInput : [patternInput]
	const normalizedPatterns = rawPatterns.map(normalizePosix).filter(Boolean)
	if (normalizedPatterns.length === 0) {
		return []
	}

	const onlyDirectories = options?.onlyDirectories ?? false
	const onlyFiles = options?.onlyFiles ?? !onlyDirectories
	const followSymbolicLinks = options?.followSymbolicLinks ?? true
	const dot = options?.dot ?? false
	const absolute = options?.absolute ?? false
	const compiled = compileIgnores(options?.ignore)

	const seen = new Set<string>()
	const results: string[] = []
	const globPatterns: string[] = []

	for (const pat of normalizedPatterns) {
		if (!hasGlobMagic(pat)) {
			if (isPathIgnored(pat, compiled)) {
				continue
			}
			const abs = nodePath.join(cwd, pat)
			try {
				const st = followSymbolicLinks ? await fsp.stat(abs) : await fsp.lstat(abs)
				if (
					(onlyFiles && st.isFile()) ||
					(onlyDirectories && st.isDirectory()) ||
					(!onlyFiles && !onlyDirectories)
				) {
					const val = absolute ? abs : pat
					if (!seen.has(val)) {
						seen.add(val)
						results.push(val)
					}
				}
			} catch (err) {
				if (!isMissingFsError(err)) {
					throw err
				}
			}
		} else {
			globPatterns.push(pat)
		}
	}

	if (globPatterns.length === 0) {
		return results
	}

	const byPrefix = new Map<string, string[]>()
	for (const pat of globPatterns) {
		const prefix = staticPrefix(pat)
		const list = byPrefix.get(prefix)
		if (list) {
			list.push(pat)
		} else {
			byPrefix.set(prefix, [pat])
		}
	}

	if (byPrefix.has('')) {
		await scanSubtree(
			cwd,
			'',
			compiled,
			globPatterns,
			{ dot, followSymbolicLinks, onlyFiles, onlyDirectories, absolute },
			seen,
			results
		)
	} else {
		await Promise.all(
			[...byPrefix].map(([prefix, pats]) =>
				scanSubtree(
					cwd,
					prefix,
					compiled,
					pats,
					{ dot, followSymbolicLinks, onlyFiles, onlyDirectories, absolute },
					seen,
					results
				)
			)
		)
	}

	return results
}

export const globFiles = Effect.fnUntraced(function* (
	patterns: string | readonly string[],
	options?: GlobOptions
): Effect.fn.Return<string[], GlobError> {
	return yield* Effect.tryPromise({
		try: () => runGlob(patterns, options),
		catch: (cause) =>
			new GlobError({
				message: cause instanceof Error ? cause.message : String(cause),
				cause,
			}),
	})
})
