import { Schedule } from 'effect'

export const transientRetry = Schedule.exponential('100 millis').pipe(
	Schedule.jittered,
	Schedule.setInputType<{ readonly isRetryable: boolean }>(),
	Schedule.while(({ input, attempt }) => input.isRetryable && attempt <= 3)
)
