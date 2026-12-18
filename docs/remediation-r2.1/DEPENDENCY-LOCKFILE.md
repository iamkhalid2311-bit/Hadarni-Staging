# HADARNI — R2.1 DEPENDENCY & LOCKFILE REPORT

## 1. Current State Inspection
- **`package.json`:**
  - Runtime: `next` (`16.2.2`), `react` (`19.2.4`), `react-dom` (`19.2.4`), `@supabase/ssr` (`^0.10.3`), `@supabase/supabase-js` (`^2.102.1`), `otpauth` (`^9.5.1`).
  - Dev/Test: `typescript` (`^5`), `eslint` (`^9`), `eslint-config-next` (`16.2.2`), `vitest` (`^3.2.4`), `@vitest/coverage-v8` (`^3.2.4`).
- **`package-lock.json`:**
  - Uses `lockfileVersion: 3`.
  - Contains `next@16.2.2` (`engines.node: ">=20.9.0"`), `react@19.2.4`, `typescript@5.9.3`, `eslint@9.39.4`.
  - **Out-of-Sync Gap Confirmed:** Neither `packages[""].devDependencies` nor `packages["node_modules/*"]` in `package-lock.json` contains `vitest` (`^3.2.4`), `@vitest/coverage-v8` (`^3.2.4`), or their transitive graph (`vite`, `tinypool`, `@vitest/runner`, etc.).

## 2. Node & Compatibility Analysis
- `next@16.2.2` requires **Node.js `>=20.9.0`** (Node 20 LTS or Node 22 LTS recommended).
- `vitest@^3.2.4` and `@vitest/coverage-v8@^3.2.4` are compatible with Node `>=20.9.0`, `typescript@5.9.3`, `vitest.config.ts` (`environment: "node"`), and Next.js 16 / React 19 with zero React peer conflicts and without `--force` or `--legacy-peer-deps`.

## 3. Why `package-lock.json` Was NOT Hand-Edited
- Per R2.1 rules (`no fabricated versions or integrity hashes`), `package-lock.json` cannot be validly authored without `npm` resolving real tarball URLs, exact transitive dependency graphs, and SHA-512 `integrity` digests from the npm registry.
- In this sandbox, `node`, `npm`, and network access are unavailable.

## 4. Operational Status & Required Action Before CI / Staging
- **Status:** `NOT VERIFIED` (`npm ci` is **expected to fail** on the current uncommitted lockfile until synced).
- **Required Command on Developer/CI Machine (Node `>=20.9.0`):**
  ```bash
  npm install
  npm ci
  npm ls vitest @vitest/coverage-v8
  npm run test:run
  ```
- Commit the regenerated `package-lock.json` cleanly after running `npm install`.
