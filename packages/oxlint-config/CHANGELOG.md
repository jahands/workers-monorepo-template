# @repo/oxlint-config

## 0.2.0

### Minor Changes

- d827eb0: feat: add custom workspace rules, go-internal plugin, and Vite ESM config checks
- 435deb3: feat: add TanStack React oxlint preset exported at @repo/oxlint-config/tanstack

### Patch Changes

- d4dc855: chore: update deps
- 11c2532: fix: remove leftover dagger-specific lint override

  Nothing in the repo uses dagger, so the `no-unused-vars` override for `**/dagger/**` was dead config.

- f829bd2: chore: update toolchain dependencies for pnpm 12, Node 24, Bun 1.5, and TypeScript 6
- a0699df: chore: decode package.json using Effect Schema from @repo/tools/package/schema
- f874a75: chore: switch test script to runx test
- b86d0e2: docs: standardize README with What, Intent, and TanStack preset usage
- 11c2532: chore: update toolchain and migrate to pnpm 11

  Updates pnpm 11.2.2, bun 1.3.12, turbo 2.10.1, wrangler 4.111.0, vitest 4.1.5, vitest-pool-workers 0.16.18, workers-types v5, oxlint 1.60.0, syncpack 15.1.2, and prettier 3.8.3. Worker template pins were refreshed to match (hono 4.12.9, workers-tagged-logger 1.0.0), and vitest configs set `remoteBindings: false`.

  For pnpm 11, `.npmrc` was removed and its settings moved into `pnpm-workspace.yaml`, `onlyBuiltDependencies` became the new `allowBuilds` map, and `verifyDepsBeforeRun: error` stops Turbo from racing concurrent implicit installs.

- 0e1b031: chore: migrate from eslint to oxlint
- Updated dependencies [8940e93]
- Updated dependencies [ed5cb4c]
- Updated dependencies [3174e54]
- Updated dependencies [a73c2f9]
- Updated dependencies [09a661d]
- Updated dependencies [c2e4c63]
- Updated dependencies [ce16c92]
- Updated dependencies [ce16c92]
- Updated dependencies [4bc436c]
- Updated dependencies [ee24328]
- Updated dependencies [546688f]
- Updated dependencies [58147c3]
- Updated dependencies [abf40ba]
- Updated dependencies [4174900]
- Updated dependencies [2452bc6]
- Updated dependencies [7c5e37c]
- Updated dependencies [d4dc855]
- Updated dependencies [c68dea1]
- Updated dependencies [79d4e30]
- Updated dependencies [e3c8f04]
- Updated dependencies [f829bd2]
- Updated dependencies [d827eb0]
- Updated dependencies [a0699df]
- Updated dependencies [8a154c0]
- Updated dependencies [f874a75]
- Updated dependencies [b86d0e2]
- Updated dependencies [54d11ee]
- Updated dependencies [11c2532]
- Updated dependencies [11c2532]
- Updated dependencies [11c2532]
- Updated dependencies [11c2532]
- Updated dependencies [4957efe]
- Updated dependencies [99c1934]
- Updated dependencies [7cec4eb]
- Updated dependencies [d0bf900]
- Updated dependencies [a946b57]
- Updated dependencies [471b744]
- Updated dependencies [ec6ff13]
- Updated dependencies [11c2532]
- Updated dependencies [f6665a2]
- Updated dependencies [1bdf764]
- Updated dependencies [c35dd7d]
- Updated dependencies [0e1b031]
- Updated dependencies [bf2f746]
  - @repo/tools@0.4.0
