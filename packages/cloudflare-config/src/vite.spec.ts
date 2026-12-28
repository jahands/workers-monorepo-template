import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { assert, beforeEach, describe, expect, it } from 'vitest'

import { dependencySourceMaps } from './vite'

const CODE = 'export function f() {\n\treturn 1\n}\n'
const SOURCE = 'export function f(): number {\n\treturn 1\n}\n'

let dir: string
let pkg: string

async function load(code: string, map?: object): Promise<unknown> {
	const file = path.join(pkg, 'dist/index.js')
	await fs.mkdir(path.dirname(file), { recursive: true })
	await fs.writeFile(file, code)
	if (map) {
		await fs.writeFile(`${file}.map`, JSON.stringify(map))
	}

	const hook = dependencySourceMaps().load
	assert(typeof hook === 'object', 'expected a load hook object')

	return hook.handler.call({} as never, file, {} as never)
}

function sourceMap(extra: object = {}) {
	return { version: 3, sources: ['../src/index.ts'], names: [], mappings: 'AAAA', ...extra }
}

describe('dependencySourceMaps load hook', () => {
	beforeEach(async () => {
		dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dependency-source-maps-'))
		pkg = path.join(dir, 'node_modules/pkg')
		return () => fs.rm(dir, { recursive: true, force: true })
	})

	it('returns a linked map with absolute sources', async () => {
		const code = `${CODE}//# sourceMappingURL=index.js.map\n`
		const result = await load(code, sourceMap({ sourcesContent: [SOURCE] }))

		expect(result).toEqual({
			code,
			map: expect.objectContaining({
				sources: [path.join(pkg, 'src/index.ts')],
				sourcesContent: [SOURCE],
				sourceRoot: undefined,
			}),
		})
	})

	it('reads an inline map', async () => {
		const inline = Buffer.from(JSON.stringify(sourceMap({ sourcesContent: [SOURCE] }))).toString(
			'base64'
		)
		const result = await load(
			`${CODE}//# sourceMappingURL=data:application/json;base64,${inline}\n`
		)

		expect(result).toMatchObject({ map: { sourcesContent: [SOURCE] } })
	})

	it('resolves sources from the directory of a linked map', async () => {
		await fs.mkdir(path.join(pkg, 'maps/v1'), { recursive: true })
		await fs.writeFile(
			path.join(pkg, 'maps/v1/index.js.map'),
			JSON.stringify(sourceMap({ sources: ['../../src/index.ts'], sourcesContent: [SOURCE] }))
		)
		const result = await load(`${CODE}//# sourceMappingURL=../maps/v1/index.js.map\n`)

		expect(result).toMatchObject({ map: { sources: [path.join(pkg, 'src/index.ts')] } })
	})

	it('fills missing sourcesContent from disk', async () => {
		await fs.mkdir(path.join(pkg, 'src'), { recursive: true })
		await fs.writeFile(path.join(pkg, 'src/index.ts'), SOURCE)
		const result = await load(`${CODE}//# sourceMappingURL=index.js.map\n`, sourceMap())

		expect(result).toMatchObject({ map: { sourcesContent: [SOURCE] } })
	})

	it('does not read a source outside the package from disk', async () => {
		await fs.writeFile(path.join(dir, '.env'), 'SECRET=1')
		const result = await load(
			`${CODE}//# sourceMappingURL=index.js.map\n`,
			sourceMap({ sources: ['../../../.env'] })
		)

		expect(result).toBeNull()
	})

	it('does not read a linked map outside the package', async () => {
		await fs.writeFile(
			path.join(dir, 'index.js.map'),
			JSON.stringify(sourceMap({ sourcesContent: [SOURCE] }))
		)

		expect(await load(`${CODE}//# sourceMappingURL=../../../index.js.map\n`)).toBeNull()
	})

	it('keeps the dist file when the map URL is malformed', async () => {
		expect(await load(`${CODE}//# sourceMappingURL=bad%ZZ.map\n`)).toBeNull()
	})

	it('keeps the dist file when a source has no content', async () => {
		expect(await load(`${CODE}//# sourceMappingURL=index.js.map\n`, sourceMap())).toBeNull()
	})

	it('keeps the dist file when the linked map is missing', async () => {
		expect(await load(`${CODE}//# sourceMappingURL=index.js.map\n`)).toBeNull()
	})

	it('keeps the dist file without a sourceMappingURL comment', async () => {
		expect(await load(CODE)).toBeNull()
	})
})
