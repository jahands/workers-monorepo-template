import { describe, expect, it } from 'vitest'

import { validateChangeset } from './changesets'

describe('validateChangeset()', () => {
	const path = '.changeset/example.md'
	const packageDirs = new Map([
		['@repo/tools', 'tools'],
		['@repo/test-helpers', 'test-helpers'],
		['example-worker-echoback', 'example-worker-echoback'],
	])
	const frontMatter = "---\n'@repo/tools': patch\n---\n\n"

	for (const title of [
		'chore: update scripts',
		'fix(cli): update scripts',
		'feat!: remove alias',
		'refactor(cli)!: remove alias',
	]) {
		it(`accepts ${title}`, () => {
			expect(validateChangeset({ path, packageDirs, content: frontMatter + title })).toBeNull()
		})
	}

	for (const title of [
		'Update scripts without conventional prefix.',
		'chore update scripts',
		'chore:update scripts',
		'chore: ',
		'fix(): update scripts',
		'# chore: update scripts',
	]) {
		it(`rejects ${title}`, () => {
			const issue = validateChangeset({ path, packageDirs, content: frontMatter + title })
			expect(issue?.message).toBe(`${path}: title must start with a conventional commit prefix`)
		})
	}

	it('rejects missing workspace packages', () => {
		const content = "---\n'@repo/missing': patch\n---\n\nfix: update scripts"
		const issue = validateChangeset({ path, packageDirs, content })
		expect(issue?.message).toBe(`${path}: not in the workspace: @repo/missing`)
	})

	for (const scope of ['@repo/tools', 'tools']) {
		it(`rejects redundant package scope ${scope}`, () => {
			const content = `---\n'@repo/tools': patch\n---\n\nfix(${scope}): update scripts`
			const issue = validateChangeset({ path, packageDirs, content })
			expect(issue?.message).toBe(
				`${path}: remove "${scope}" from the title scope; the frontmatter already lists @repo/tools`
			)
		})
	}

	it('keeps a scope that names part of a package', () => {
		const content = "---\n'@repo/test-helpers': patch\n---\n\nfix(mock): update test helpers"
		expect(validateChangeset({ path, packageDirs, content })).toBeNull()
	})

	it('rejects a changeset with no title', () => {
		const issue = validateChangeset({ path, packageDirs, content: frontMatter })
		expect(issue?.message).toBe(`${path}: missing title`)
	})

	it('accepts a 120 character title', () => {
		const content = frontMatter + `fix: ${'a'.repeat(115)}  \n`
		expect(validateChangeset({ path, packageDirs, content })).toBeNull()
	})

	it('rejects a title longer than 120 characters', () => {
		const content = frontMatter + `fix: ${'a'.repeat(116)}\n\nDetails.`
		const issue = validateChangeset({ path, packageDirs, content })
		expect(issue?.message).toBe(
			`${path}: title is 121 characters (max 120); shorten it and move details to the body below the title`
		)
	})

	it('does not limit the length of the body', () => {
		const content = frontMatter + `fix: update scripts\n\n${'a'.repeat(500)}`
		expect(validateChangeset({ path, packageDirs, content })).toBeNull()
	})
})
