# @repo/test-helpers

## What

Shared testing utilities for Cloudflare Workers and Node Vitest suites:

| Entrypoint                         | Contents                                                                                               |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `@repo/test-helpers`               | Runtime detection helpers (`isWorkers()`, `isNode()`)                                                  |
| `@repo/test-helpers/test-server`   | `setupWorkerTestServer()` (`@cloudflare/test-server` + `@msw/cloudflare` outbound mock + `VITEST` env) |
| `@repo/test-helpers/outbound-mock` | Standalone outbound HTTP mock (`setupOutboundMock`, `http`, `HttpResponse`, `passthrough`)             |
| `@repo/test-helpers/websocket`     | `fetchWebSocket()` helper for WebSocket upgrade tests                                                  |
| `@repo/test-helpers/test`          | In-isolate HTTP mocking (`useHttpMock()`, `resetHttpMocks()`, `http`, `HttpResponse`)                  |
| `@repo/test-helpers/matchers`      | Custom matchers (`toBeUUID()`, `toBeAfterDate()`, `toBeGreaterThan()`)                                 |
| `@repo/test-helpers/serializer`    | Opt-in snapshot serializers                                                                            |
| `@repo/test-helpers/suite`         | `testSuite()` with a test harness fixture                                                              |

## Intent

Provide reusable runtime-accurate test harnesses and assertions across Worker and package suites so every test isolates outbound network calls and tears down cleanly.
