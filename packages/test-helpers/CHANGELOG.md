# @repo/test-helpers

## 0.2.0

### Minor Changes

- f874a75: feat: add setupWorkerTestServer, outbound-mock, fetchWebSocket, and @msw/cloudflare
- 11c2532: feat: add @repo/test-helpers

  A source-only package of vitest helpers, wired into the example worker as a working example:

  - `/test` - msw-based HTTP mocking via `useHttpMock()`. The server starts lazily and runs with `onUnhandledRequest: 'error'`, so un-mocked outbound requests fail the test instead of hitting the network.
  - `/matchers` - `toBeUUID()`, `toBeAfterDate()`, and a `toBeGreaterThan()` that fails instead of throwing on non-numbers
  - `/serializer` - snapshot serializers scoped per test, so enabling one doesn't leak into later tests
  - `/suite` - `testSuite()`, vitest `test` pre-extended with a harness fixture
  - root - `isWorkers()` / `isNode()` runtime detection

### Patch Changes

- f829bd2: chore: update toolchain dependencies for pnpm 12, Node 24, Bun 1.5, and TypeScript 6
- a0699df: chore: bump @cloudflare/workers-types to 5.20261223.1
- 8a154c0: chore: update vite to 8.4.2 and remove unused vitest-pool-workers dependency
- b86d0e2: docs: standardize README with What, Intent, and test-server entrypoints
