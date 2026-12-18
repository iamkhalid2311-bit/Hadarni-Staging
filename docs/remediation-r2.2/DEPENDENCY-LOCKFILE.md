# HADARNI — R2.2 DEPENDENCY & LOCKFILE REPORT

## 1. Exact Comparison: `package.json` vs `package-lock.json`
- **`package-lock.json` Schema:** `lockfileVersion: 3`.
- **Root `dependencies` (27 packages):** 100% matched between `package.json` and `package-lock.json` (`next: "16.2.2"`, `react: "19.2.4"`, `react-dom: "19.2.4"`, `@supabase/ssr: "^0.10.3"`, `@supabase/supabase-js: "^2.102.1"`, `otpauth: "^9.5.1"`, etc.).
- **Root `devDependencies` (11 packages in `package.json` vs 9 in `package-lock.json`):**
  - Matching (9): `@tailwindcss/postcss`, `@types/node`, `@types/react`, `@types/react-dom`, `@types/sanitize-html`, `eslint`, `eslint-config-next`, `tailwindcss`, `typescript`.
  - Exact verified diff (`package.json` vs `package-lock.json` lines 39-49):
    - `"vitest": "^3.2.4"` — Present in `package.json`, **ABSENT** from `package-lock.json`.
    - `"@vitest/coverage-v8": "^3.2.4"` — Present in `package.json`, **ABSENT** from `package-lock.json`.

## 2. Node.js Version Requirement (Evidence from Project Files)
- Inside `package-lock.json` lines 8126-8128 (`node_modules/next`): `"engines": { "node": ">=20.9.0" }`.
- `node_modules/typescript` requires `>=14.17`; `eslint@9.39.4` and `vitest@^3.2.4` support Node `>=20.9.0` cleanly without `--force` or `--legacy-peer-deps`.
- Therefore, required runtime is **Node.js `>=20.9.0`** (Node 20 LTS / 22 LTS).

## 3. Why `package-lock.json` Could Not Be Updated Here
- Local environment check confirmed: `node => False`, `npm => False`, `npx => False`.
- No npm registry network access exists in sandbox.
- Per R2.2 rule (`no fabricated lockfile hashes or versions`), `package-lock.json` was **not** hand-edited.

## 4. `npm ci` Status & Exact Recovery Commands
- **`npm ci` Result:** **NOT RUN (Blocked by missing Node/npm; expected to fail until synced).**
- **Run these exact commands on an online developer/CI machine with Node `>=20.9.0`:**
  ```bash
  npm install
  npm ci
  npm ls --depth=0
  ```
- Commit the updated `package-lock.json` cleanly before deploying to Staging.
