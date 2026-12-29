import fs from 'node:fs/promises'
import path from 'node:path'
import * as z from 'zod'

import type { Plugin } from 'vite'

const SourceMap = z.object({
	version: z.literal(3),
	sources: z.array(z.string()),
	sourcesContent: z.array(z.string().nullable()).optional(),
	sourceRoot: z.string().optional(),
	names: z.array(z.string()).default([]),
	mappings: z.string(),
})

const SOURCE_MAPPING_URL = /\/\/[#@] sourceMappingURL=(\S+)\s*$/

export function dependencySourceMaps(): Plugin {
	return {
		name: 'repo:dependency-source-maps',
		apply: 'build',
		applyToEnvironment: (environment) => environment.name !== 'client',
		load: {
			filter: { id: { include: /\.[cm]?js$/, exclude: /^\0/ } },
			async handler(id) {
				const code = await fs.readFile(id, 'utf8').catch(() => undefined)
				const [, url] = code?.match(SOURCE_MAPPING_URL) ?? []
				if (code === undefined || url === undefined) {
					return null
				}

				// Linked maps and sources without content are read from disk only inside the dependency's own package.
				const [packageDir] = id.match(/^.*\/node_modules\/(?:@[^/]+\/)?[^/]+\//) ?? []
				const inPackage = (file: string) => packageDir !== undefined && file.startsWith(packageDir)

				const inline = url.startsWith('data:')
				let mapPath: string
				try {
					mapPath = inline ? id : path.resolve(path.dirname(id), decodeURI(url))
				} catch {
					return null
				}

				if (!inline && !inPackage(mapPath)) {
					return null
				}

				const json = inline
					? Buffer.from(url.slice(url.indexOf(',') + 1), 'base64').toString('utf8')
					: await fs.readFile(mapPath, 'utf8').catch(() => undefined)

				let raw: unknown
				try {
					raw = JSON.parse(json ?? '')
				} catch {
					return null
				}

				const parsed = SourceMap.safeParse(raw)
				if (!parsed.success) {
					return null
				}

				const map = parsed.data
				const sources = map.sources.map((source) =>
					path.resolve(path.dirname(mapPath), map.sourceRoot ?? '', source)
				)

				const sourcesContent = await Promise.all(
					sources.map(async (source, i) => {
						const content = map.sourcesContent?.[i]
						if (content != null) {
							return content
						}

						if (!inPackage(source)) {
							return null
						}

						return fs.readFile(source, 'utf8').catch(() => null)
					})
				)

				// A frame that maps into a source without content cannot be read, so the dist file stays.
				if (sourcesContent.includes(null)) {
					return null
				}

				return { code, map: { ...map, sourceRoot: undefined, sources, sourcesContent } }
			},
		},
	}
}
