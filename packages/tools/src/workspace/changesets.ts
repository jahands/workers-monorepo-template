import fs from 'node:fs/promises'
import nodePath from 'node:path'
import { parse as parseYaml } from 'yaml'
import { $ } from 'zx'

import { getRepoRoot } from '../path'
import { getWorkspacePackages } from './workspace'

const changesetFrontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/

export interface ChangesetValidationIssue {
	path: string
	message: string
}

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

export function validateChangeset(args: {
	readonly packageDirs: ReadonlyMap<string, string>
	readonly path: string
	readonly content: string
}): ChangesetValidationIssue | null {
	const body = args.content.replace(changesetFrontmatter, '')
	const title = body.split('\n').find((line) => line.trim().length > 0)
	if (title === undefined) {
		return { path: args.path, message: `${args.path}: missing title` }
	}

	const prefix = title.match(/^[a-z]+(?:\(([^()]+)\))?!?: \S/)
	if (!prefix) {
		return {
			path: args.path,
			message: `${args.path}: title must start with a conventional commit prefix`,
		}
	}

	let packages: string[]
	try {
		packages = parseChangesetPackages(args.content, args.path)
	} catch (err) {
		return {
			path: args.path,
			message: `${args.path}: cannot read changeset packages: ${String(err)}`,
		}
	}

	const missing = packages.filter((name) => !args.packageDirs.has(name))
	if (missing.length > 0) {
		return {
			path: args.path,
			message: `${args.path}: not in the workspace: ${missing.join(', ')}`,
		}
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
				return {
					path: args.path,
					message: `${args.path}: remove "${scope}" from the title scope; the frontmatter already lists ${pkg}`,
				}
			}
		}
	}

	const length = title.trimEnd().length
	if (length > 120) {
		return {
			path: args.path,
			message: `${args.path}: title is ${length} characters (max 120); shorten it and move details to the body below the title`,
		}
	}

	return null
}

async function listChangesetFiles(repoRoot: string, staged: boolean): Promise<string[]> {
	if (staged) {
		const out = await $({
			cwd: repoRoot,
			stdio: 'pipe',
			nothrow: true,
		})`git diff --cached --name-only --diff-filter=ACMR -- .changeset/*.md`.text()
		return out
			.split('\n')
			.map((line) => line.trim())
			.filter((file) => file.length > 0 && nodePath.basename(file).toLowerCase() !== 'readme.md')
			.sort()
	}

	const changesetDir = nodePath.join(repoRoot, '.changeset')
	let entries: string[]
	try {
		entries = await fs.readdir(changesetDir)
	} catch {
		return []
	}

	return entries
		.filter((name) => name.endsWith('.md') && name.toLowerCase() !== 'readme.md')
		.sort()
		.map((name) => nodePath.join('.changeset', name))
}

export async function checkChangesets(opts: { staged?: boolean } = {}): Promise<string[]> {
	const repoRoot = getRepoRoot()
	const files = await listChangesetFiles(repoRoot, Boolean(opts.staged))
	if (files.length === 0) {
		return []
	}

	const packages = await getWorkspacePackages()
	const packageDirs = new Map(packages.map((pkg) => [pkg.name, nodePath.basename(pkg.path)]))

	const errors: string[] = []
	for (const relPath of files) {
		const content = opts.staged
			? await $({
					cwd: repoRoot,
					stdio: 'pipe',
				})`git show :${relPath}`.text()
			: await fs.readFile(nodePath.join(repoRoot, relPath), 'utf8')

		const issue = validateChangeset({ packageDirs, path: relPath, content })
		if (issue) {
			errors.push(issue.message)
		}
	}

	return errors
}
