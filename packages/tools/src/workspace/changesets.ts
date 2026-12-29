import nodePath from 'node:path'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import * as Schema from 'effect/Schema'
import { parse as parseYaml } from 'yaml'

import { resolveRepoRoot } from '../core/repo-paths'

import type * as PlatformError from 'effect/PlatformError'

const changesetFrontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/

export class ChangesetFrontmatterError extends Schema.TaggedError<ChangesetFrontmatterError>(
	'@repo/tools/workspace/ChangesetFrontmatterError'
)('ChangesetFrontmatterError', {
	path: Schema.String,
	message: Schema.String,
}) {}

export class ChangesetMissingTitleError extends Schema.TaggedError<ChangesetMissingTitleError>(
	'@repo/tools/workspace/ChangesetMissingTitleError'
)('ChangesetMissingTitleError', {
	path: Schema.String,
}) {
	override get message() {
		return `${this.path}: missing title`
	}
}

export class ChangesetTitlePrefixError extends Schema.TaggedError<ChangesetTitlePrefixError>(
	'@repo/tools/workspace/ChangesetTitlePrefixError'
)('ChangesetTitlePrefixError', {
	path: Schema.String,
}) {
	override get message() {
		return `${this.path}: title must start with a conventional commit prefix`
	}
}

export class ChangesetTitleScopeError extends Schema.TaggedError<ChangesetTitleScopeError>(
	'@repo/tools/workspace/ChangesetTitleScopeError'
)('ChangesetTitleScopeError', {
	path: Schema.String,
	message: Schema.String,
}) {}

export class ChangesetTitleTooLongError extends Schema.TaggedError<ChangesetTitleTooLongError>(
	'@repo/tools/workspace/ChangesetTitleTooLongError'
)('ChangesetTitleTooLongError', {
	path: Schema.String,
	length: Schema.Int,
}) {
	override get message() {
		return `${this.path}: title is ${this.length} characters (max 120); shorten it and move details to the body below the title`
	}
}

export type ChangesetValidationError =
	| ChangesetFrontmatterError
	| ChangesetMissingTitleError
	| ChangesetTitlePrefixError
	| ChangesetTitleScopeError
	| ChangesetTitleTooLongError

function parseChangesetPackages(content: string, filePath: string): string[] {
	const frontmatterMatch = content.match(changesetFrontmatter)
	if (!frontmatterMatch) {
		throw new Error(`changeset is missing frontmatter: ${filePath}`)
	}

	const parsed: unknown = parseYaml(frontmatterMatch[1] ?? '')
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
		throw new Error(`changeset frontmatter must be a mapping: ${filePath}`)
	}

	return Object.keys(parsed)
}

export const parseChangeset = Effect.fnUntraced(function* (
	filePath: string,
	stripPackages = false
): Effect.fn.Return<string, PlatformError.PlatformError, FileSystem.FileSystem | Path.Path> {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const resolved = path.isAbsolute(filePath)
		? filePath
		: path.resolve(yield* resolveRepoRoot, filePath)

	let changeset = yield* fs.readFileString(resolved)

	if (stripPackages) {
		const lines = changeset.split('\n')
		let start = 0
		let delimiterCount = 0

		for (let i = 0; i < lines.length; i++) {
			const line = lines[i] ?? ''
			if (delimiterCount === 2) {
				start = i + 1
				break
			} else if (line.startsWith('---')) {
				delimiterCount++
			}
		}

		changeset = lines.slice(start).join('\n').trim()
	}

	return changeset
})

export const validateChangeset = Effect.fnUntraced(function* (args: {
	readonly packageDirs: ReadonlyMap<string, string>
	readonly path: string
	readonly content: string
}): Effect.fn.Return<void, ChangesetValidationError> {
	const body = args.content.replace(changesetFrontmatter, '')
	const title = body.split('\n').find((line) => line.trim().length > 0)
	if (title === undefined) {
		return yield* new ChangesetMissingTitleError({ path: args.path })
	}
	const prefix = title.match(/^[a-z]+(?:\(([^()]+)\))?!?: \S/)
	if (!prefix) {
		return yield* new ChangesetTitlePrefixError({ path: args.path })
	}

	const packages = yield* Effect.try({
		try: () => parseChangesetPackages(args.content, args.path),
		catch: (err) =>
			new ChangesetFrontmatterError({
				path: args.path,
				message: `${args.path}: cannot read changeset packages: ${String(err)}`,
			}),
	})

	const missing = packages.filter((name) => !args.packageDirs.has(name))
	if (missing.length > 0) {
		return yield* new ChangesetFrontmatterError({
			path: args.path,
			message: `${args.path}: not in the workspace: ${missing.join(', ')}`,
		})
	}

	if (prefix[1]) {
		for (const part of prefix[1].split(',')) {
			const scope = part.trim().toLowerCase()
			const pkg = packages.find(
				(name) =>
					name === scope ||
					nodePath.basename(name) === scope ||
					args.packageDirs.get(name) === scope
			)
			if (pkg) {
				return yield* new ChangesetTitleScopeError({
					path: args.path,
					message: `${args.path}: remove "${scope}" from the title scope; the frontmatter already lists ${pkg}`,
				})
			}
		}
	}

	const length = title.trimEnd().length
	if (length > 120) {
		return yield* new ChangesetTitleTooLongError({ path: args.path, length })
	}
})
