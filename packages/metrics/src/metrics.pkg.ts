import { WorkersLogger } from 'workers-tagged-logger'

// Register every metric index ID here to avoid collisions across Workers.
export type IndexId = 'error' | 'http_request'

export abstract class AEMetric {
	abstract index: IndexId
	abstract toMetric(): AEDataPoint
}

export type AEDataPoint = {
	index: IndexId
	blobs: Partial<Record<AEBlob, string | ArrayBuffer | null>>
	doubles: Partial<Record<AEDouble, number>>
}

const logger = new WorkersLogger()

type AEEnv = {
	WORKERS_METRICS?: AnalyticsEngineDataset
}

export function hasWorkersMetrics(env: unknown): env is Required<AEEnv> {
	return typeof env === 'object' && env !== null && 'WORKERS_METRICS' in env
}

export class AEWriter {
	constructor(private readonly env: AEEnv) {}

	writeMetric(metric: AEMetric): void {
		if (!this.env.WORKERS_METRICS) {
			logger
				.withFields({
					msc: { metric: JSON.stringify(metric) },
				})
				.warn('WORKERS_METRICS is not set, skipping metric')
			return
		}

		const m = metric.toMetric()

		this.env.WORKERS_METRICS.writeDataPoint({
			indexes: [m.index],
			blobs: Object.values(m.blobs),
			doubles: Object.values(m.doubles),
		})
	}
}

type AEBlob =
	| 'blob1'
	| 'blob2'
	| 'blob3'
	| 'blob4'
	| 'blob5'
	| 'blob6'
	| 'blob7'
	| 'blob8'
	| 'blob9'
	| 'blob10'
	| 'blob11'
	| 'blob12'
	| 'blob13'
	| 'blob14'
	| 'blob15'
	| 'blob16'
	| 'blob17'
	| 'blob18'
	| 'blob19'
	| 'blob20'

type AEDouble =
	| 'double1'
	| 'double2'
	| 'double3'
	| 'double4'
	| 'double5'
	| 'double6'
	| 'double7'
	| 'double8'
	| 'double9'
	| 'double10'
	| 'double11'
	| 'double12'
	| 'double13'
	| 'double14'
	| 'double15'
	| 'double16'
	| 'double17'
	| 'double18'
	| 'double19'
	| 'double20'
