import { describe, expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'

import {
	ChangesetMissingTitleError,
	ChangesetTitlePrefixError,
	ChangesetTitleTooLongError,
	validateChangeset,
} from './changesets'

describe('validateChangeset()', () => {
	const path = '.changeset/example.md'
	const packageDirs = new Map([
		['@repo/tools', 'tools'],
		['@repo/test-helpers', 'test-helpers'],
		['@repo/hono-helpers', 'hono-helpers'],
		['example-worker-echoback', 'example-worker-echoback'],
	])
	const frontMatter = "---\n'@repo/tools': patch\n---\n\n"

	for (const title of [
		'chore: update scripts',
		'fix(cli): update scripts',
		'feat!: remove alias',
		'refactor(cli)!: remove alias',
		'custom: update scripts',
	]) {
		it.effect(`accepts ${title}`, () =>
			validateChangeset({ path, packageDirs, content: frontMatter + title })
		)
	}

	for (const title of [
		'Update scripts without a conventional prefix.',
		'chore update scripts',
		'chore:update scripts',
		'chore: ',
		'fix(): update scripts',
		'# chore: update scripts',
	]) {
		it.effect(`rejects ${title}`, () =>
			Effect.gen(function* () {
				const err = yield* Effect.flip(
					validateChangeset({ path, packageDirs, content: frontMatter + title })
				)
				expect(err).toBeInstanceOf(ChangesetTitlePrefixError)
				expect(err.path).toBe(path)
			})
		)
	}

	for (const title of ['fix: update scripts', 'fix(cli): update scripts']) {
		it.effect(`rejects missing workspace packages in ${title}`, () =>
			Effect.gen(function* () {
				const content = `---\n'@repo/tools': minor\n'@repo/missing': patch\nremoved: major\n---\n\n${title}`
				const err = yield* Effect.flip(validateChangeset({ path, packageDirs, content }))
				expect(err.message).toBe(
					'.changeset/example.md: not in the workspace: @repo/missing, removed'
				)
			})
		)
	}

	for (const scope of ['@repo/tools', 'tools']) {
		it.effect(`rejects the package scope ${scope}`, () =>
			Effect.gen(function* () {
				const content = `---\n'@repo/tools': patch\n---\n\nfix(${scope}): update scripts`
				const err = yield* Effect.flip(validateChangeset({ path, packageDirs, content }))
				expect(err.message).toBe(
					`.changeset/example.md: remove "${scope}" from the title scope; the frontmatter already lists @repo/tools`
				)
			})
		)
	}

	for (const scope of ['tools', 'cli, tools', 'example-worker-echoback,tools']) {
		it.effect(`rejects ${scope} in a multi-package changeset`, () =>
			Effect.gen(function* () {
				const content = `---\nexample-worker-echoback: major\n"@repo/tools": major\n---\n\nfeat(${scope})!: remove alias`
				const err = yield* Effect.flip(validateChangeset({ path, packageDirs, content }))
				expect(err._tag).toBe('ChangesetTitleScopeError')
			})
		)
	}

	it.effect('keeps a scope that names part of a package', () => {
		const content =
			"---\n'@repo/test-helpers': patch\n'@repo/hono-helpers': patch\n---\n\nfix(test,hono): update helpers"
		return validateChangeset({ path, packageDirs, content })
	})

	it.effect('rejects a changeset with no title', () =>
		Effect.gen(function* () {
			const err = yield* Effect.flip(validateChangeset({ path, packageDirs, content: frontMatter }))
			expect(err).toBeInstanceOf(ChangesetMissingTitleError)
			expect(err.path).toBe(path)
		})
	)

	it.effect('accepts a 120 character title', () => {
		const content = frontMatter + `fix: ${'a'.repeat(115)}  \n`
		return validateChangeset({ path, packageDirs, content })
	})

	it.effect('rejects a title longer than 120 characters', () =>
		Effect.gen(function* () {
			const content = frontMatter + `fix: ${'a'.repeat(116)}\n\nDetails.`
			const err = yield* Effect.flip(validateChangeset({ path, packageDirs, content }))
			expect(err).toBeInstanceOf(ChangesetTitleTooLongError)
			expect(err.message).toBe(
				'.changeset/example.md: title is 121 characters (max 120); shorten it and move details to the body below the title'
			)
		})
	)

	it.effect('does not limit the length of the body', () => {
		const content = frontMatter + `fix: update scripts\n\n${'a'.repeat(500)}`
		return validateChangeset({ path, packageDirs, content })
	})
})
