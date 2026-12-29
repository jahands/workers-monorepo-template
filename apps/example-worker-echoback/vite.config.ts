import { cloudflare } from '@cloudflare/vite-plugin'
import { defineConfig } from 'vite'

import { dependencySourceMaps } from '@repo/cloudflare-config/vite'

export default defineConfig({
	plugins: [cloudflare(), dependencySourceMaps()],
	build: {
		minify: true,
		sourcemap: true,
	},
})
