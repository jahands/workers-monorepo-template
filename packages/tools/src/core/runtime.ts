import * as BunChildProcessSpawner from '@effect/platform-bun/BunChildProcessSpawner'
import * as BunFileSystem from '@effect/platform-bun/BunFileSystem'
import * as BunPath from '@effect/platform-bun/BunPath'
import * as BunRuntime from '@effect/platform-bun/BunRuntime'
import * as BunStdio from '@effect/platform-bun/BunStdio'
import * as BunTerminal from '@effect/platform-bun/BunTerminal'
import * as CliConfig from 'effect/cli/CliConfig'
import * as GlobalFlag from 'effect/cli/GlobalFlag'
import * as FetchHttpClient from 'effect/http/FetchHttpClient'
import * as Layer from 'effect/Layer'
import * as Runtime from 'effect/Runtime'

import { ProcessEnv } from './process-env'

import type * as Effect from 'effect/Effect'

const isBun = 'Bun' in globalThis

function flushStream(stream: NodeJS.WriteStream): Promise<void> {
	return new Promise((resolve) => {
		if (stream.writableFinished || stream.destroyed) {
			resolve()
			return
		}
		const done = () => resolve()
		stream.once('finish', done)
		stream.once('close', done)
		stream.once('error', done)
		if (stream.writableEnded) {
			return
		}
		if (isBun) {
			stream.end()
		} else {
			stream.write('', done)
		}
	})
}

// Flush stdout/stderr after finalizers finish so lingering keep-alive sockets do not stall exit.
export const exitingTeardown: Runtime.Teardown = (exit, onExit) => {
	Runtime.defaultTeardown(exit, (code) => {
		const finalCode = code !== 0 ? code : Number(process.exitCode ?? 0) || 0
		void Promise.all([flushStream(process.stdout), flushStream(process.stderr)]).then(() => {
			onExit(finalCode)
			process.exit(finalCode)
		})
	})
}

export const MinimalPlatformLayer = Layer.mergeAll(
	BunFileSystem.layer,
	BunPath.layer,
	BunChildProcessSpawner.layer.pipe(
		Layer.provide(BunFileSystem.layer),
		Layer.provide(BunPath.layer)
	),
	FetchHttpClient.layer
)

export const RunxPlatformLayer = Layer.mergeAll(
	MinimalPlatformLayer,
	ProcessEnv.layer,
	BunStdio.layer,
	BunTerminal.layer,
	CliConfig.layer({ builtIns: [GlobalFlag.Help] })
)

export function runCliMain<A, E>(
	effect: Effect.Effect<A, E>,
	options?: { readonly disableErrorReporting?: boolean | undefined }
): void {
	BunRuntime.runMain(effect, {
		disableErrorReporting: options?.disableErrorReporting,
		teardown: exitingTeardown,
	})
}
