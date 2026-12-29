import { defineWorkerConfig } from '@repo/cloudflare-config/cf'

import * as entrypoint from './src/example-worker-echoback.app.ts' with { type: 'cf-worker' }

export default defineWorkerConfig(() => ({
	name: 'example-worker-echoback',
	entrypoint,
}))
