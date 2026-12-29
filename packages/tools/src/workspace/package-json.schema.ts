// Node's ESM resolver loads this file directly and rejects extensionless relative imports.
import * as Schema from 'effect/Schema'

const StringRecord = Schema.Record(Schema.String, Schema.String)

export type PackageJson = typeof PackageJson.Type
export const PackageJson = Schema.StructWithRest(
	Schema.Struct({
		name: Schema.Trim.pipe(Schema.check(Schema.isMinLength(1))),
		version: Schema.optional(Schema.String),
		main: Schema.optional(Schema.String),
		private: Schema.optional(Schema.Boolean),
		sideEffects: Schema.optional(Schema.Boolean),
		type: Schema.optional(Schema.Literals(['module', 'commonjs'])),
		scripts: Schema.optional(StringRecord),
		dependencies: Schema.optional(StringRecord),
		devDependencies: Schema.optional(StringRecord),
		packageManager: Schema.optional(Schema.String),
		publishConfig: Schema.optional(Schema.Struct({ registry: Schema.optional(Schema.String) })),
	}),
	[Schema.Record(Schema.String, Schema.Unknown)]
)

export const decodePackageJson = Schema.decodeUnknownEffect(PackageJson, { errors: 'all' })
