import { AEMetric } from './metrics.pkg'

import type { AEDataPoint } from './metrics.pkg'

export type ErrorMetricType = 'error' | 'timeout' | 'fetch_error'

export class ErrorMetric extends AEMetric {
	index = 'error' as const

	constructor(
		private readonly opts: {
			source: string
			error_type: ErrorMetricType
			error_name: string
			error_message: string
		}
	) {
		super()
	}

	toMetric(): AEDataPoint {
		return {
			index: this.index,
			blobs: {
				blob1: this.opts.source,
				blob2: this.opts.error_type,
				blob3: this.opts.error_name,
				blob4: this.opts.error_message,
			},
			doubles: {},
		}
	}
}

export class RequestMetric extends AEMetric {
	index = 'http_request' as const

	constructor(
		private readonly opts: {
			route: string
			path: string
			method: string
			status: number
			durationMs: number
		}
	) {
		super()
	}

	toMetric(): AEDataPoint {
		return {
			index: this.index,
			blobs: {
				blob1: this.opts.route,
				blob2: this.opts.path,
				blob3: this.opts.method,
			},
			doubles: {
				double1: this.opts.status,
				double2: this.opts.durationMs,
			},
		}
	}
}
