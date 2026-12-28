import * as CliError from 'effect/cli/CliError'
import * as Runtime from 'effect/Runtime'
import * as Schema from 'effect/Schema'

export class CliUserError extends Schema.TaggedError<CliUserError>('@repo/tools/core/CliUserError')(
	'CliUserError',
	{
		message: Schema.String,
		exitCode: Schema.optional(Schema.Int),
	}
) {
	override get [CliError.userMessage]() {
		return this.message
	}

	override get [Runtime.errorExitCode]() {
		return this.exitCode ?? 1
	}
}

export class ProcessExitError extends Schema.TaggedError<ProcessExitError>(
	'@repo/tools/core/ProcessExitError'
)('ProcessExitError', {
	exitCode: Schema.Int,
}) {
	override get [Runtime.errorExitCode]() {
		return this.exitCode
	}

	override [Runtime.errorReported] = false
}

export class CommandFailedError extends Schema.TaggedError<CommandFailedError>(
	'@repo/tools/core/CommandFailedError'
)('CommandFailedError', {
	command: Schema.String,
	exitCode: Schema.Int,
	signal: Schema.optional(Schema.String),
	stdout: Schema.optional(Schema.String),
	stderr: Schema.optional(Schema.String),
	timedOut: Schema.optional(Schema.Boolean),
	inherited: Schema.optional(Schema.Boolean),
	cause: Schema.optional(Schema.Defect()),
}) {
	override [Runtime.errorReported]: boolean = !this.inherited

	override get [Runtime.errorExitCode]() {
		return this.exitCode
	}

	override get [CliError.userMessage]() {
		if (this.inherited) {
			return undefined
		}
		return this.message
	}

	override get message() {
		if (this.timedOut) {
			return `Command timed out: ${this.command}`
		}
		if (this.signal) {
			return `Command terminated by ${this.signal}: ${this.command}`
		}
		const detail = this.stderr?.trim() || this.stdout?.trim()
		if (detail) {
			return `Command failed (exit ${this.exitCode}): ${this.command}\n${detail}`
		}
		if (this.cause instanceof Error && this.cause.message) {
			return `Command failed (exit ${this.exitCode}): ${this.command}\n${this.cause.message}`
		}
		return `Command failed (exit ${this.exitCode}): ${this.command}`
	}
}
