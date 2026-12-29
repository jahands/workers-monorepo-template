---
name: get-workspace-workers
description: List Cloudflare Workers in the pnpm workspace using wrangler.jsonc or cloudflare.config.ts
---

## Get Workspace Workers

Use `getWorkersProjects()` from `packages/tools/src/workspace/workspace.ts` to identify Worker projects in the pnpm workspace.

```bash
bun run - < <(cat <<'EOF'
import { execSync } from 'node:child_process'
import path from 'node:path'

const repoRoot = execSync('git rev-parse --show-toplevel', { encoding: 'utf8' }).trim()
const { getWorkersProjects } = await import(
	path.join(repoRoot, 'packages/tools/src/workspace/workspace.ts')
)

const projects = await getWorkersProjects(repoRoot)

for (const project of projects) {
	console.log(`${project.packageName}\t${project.cli}\t${project.path}`)
}
EOF
)
```

### Notes

- `getWorkersProjects()` reads `pnpm-workspace.yaml` patterns so results stay aligned with the workspace definition.
- Each entry includes `packageName`, `path`, `fullPath`, `cli` (`'cf'` or `'wrangler'`), `configPath`, `pkgJsonPath`, and `deployable`.
