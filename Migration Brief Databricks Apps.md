# Migration Brief: Databricks Apps Compatibility Fix

## Project Overview
- **App Name**: Aumovio Effort Tracker
- **Stack**: TypeScript, Express.js backend, React + Vite frontend, SQLite (better-sqlite3), Playwright for PDF export
- **Origin Platform**: Google AI Studio (Firebase/Cloud Run)
- **Target Platform**: Databricks Apps (managed serverless Node.js environment)
- **Root Path**: `/Users/uidr1823@automotive-wan.com/Code/Workload-App`

## Target Platform Constraints (Databricks Apps)
1. Runtime is a **managed container** — no Dockerfile is executed; Databricks runs `npm install` then `npm run build` then `npm run start` automatically.
2. The listening port is injected via the **`PORT`** environment variable (set by `DATABRICKS_APP_PORT`). Apps MUST bind to `0.0.0.0` on this port.
3. **No system-level package installation** — you cannot `apt-get install` anything. Native Node modules that rely on prebuilt binaries (like `better-sqlite3`) DO compile via `npm install`, but browser binaries (Chromium) are NOT available.
4. **Filesystem is ephemeral** — any file written at runtime (e.g., SQLite `.db` files) is lost on redeployment or pod restart. Persistent data must use Unity Catalog tables, external databases, or Databricks Volumes (`/Volumes/...`).
5. Configuration is done via **`app.yaml`** (not Dockerfile, not metadata.json).
6. Secrets are injected via `app.yaml` `env` section using `valueFrom` references.
7. `tsx` is available as a devDependency and works in production if listed in `dependencies`.

---

## GAP 1: Port Binding (Critical — app won't start without this)
**File**: `server.ts`  
**Current code**:
```ts
const PORT = 3000;
```
**Required change**: Read from environment variable with fallback:
```ts
const PORT = parseInt(process.env.PORT || '3000', 10);
```
The rest of the code already binds to `'0.0.0.0'` which is correct.

---

## GAP 2: Start Script Cannot Execute TypeScript (Critical — app won't start)
**File**: `package.json`  
**Current code**:
```json
"start": "node server.ts"
```
**Problem**: Node.js cannot run `.ts` files directly. The `tsx` package is currently a devDependency.  
**Required changes**:
1. Move `tsx` from `devDependencies` to `dependencies` (so it's available in production):
```json
"dependencies": {
  "tsx": "^4.21.0",
  ...
}
```
2. Update the start script:
```json
"start": "tsx server.ts"
```
3. Also add `NODE_ENV=production` to the start script so Vite middleware isn't loaded:
```json
"start": "NODE_ENV=production tsx server.ts"
```

---

## GAP 3: Playwright/Chromium Not Available (Critical — will crash on import)
**File**: `server.ts`  
**Current code**:
```ts
import { chromium } from 'playwright';
```
And the `/api/pdf/export` endpoint uses headless Chromium.

**Problem**: Databricks Apps cannot install Chromium. The `playwright` package itself installs but the browser binary download will fail or won't be available at runtime.

**Required changes**:
1. Remove `playwright` from `dependencies` in `package.json`.
2. Remove the `import { chromium } from 'playwright';` from `server.ts`.
3. Remove or replace the entire `/api/pdf/export` endpoint. Options:
   - **Option A (Recommended)**: Use client-side PDF generation with the already-installed `jspdf` + `html2canvas` libraries. The frontend already has these dependencies. Remove the server endpoint and implement PDF export purely in the browser.
   - **Option B**: Stub the endpoint to return a 501 with a message that PDF export is unavailable in this deployment.
4. Also remove `scripts/export-pdf.ts` if it depends on Playwright, or convert it similarly.
5. Remove the `"export-pdf"` script from `package.json` scripts section.

---

## GAP 4: Ephemeral SQLite Storage (High — data loss on every redeploy)
**File**: `database.ts`  
**Current behavior**: Writes to `/data/team_effort.db` (production) or `./team_effort.db` (dev).

**Problem**: The filesystem is wiped on each deployment. All team data is lost.

**Required changes** — choose one strategy:

### Strategy A: Use Databricks Volume for persistence (simplest migration)
Databricks Volumes provide persistent file storage accessible at `/Volumes/<catalog>/<schema>/<volume>/`.
1. In `database.ts`, update the production path:
```ts
const dbPath = process.env.DATABASE_PATH || 
  (process.env.NODE_ENV === 'production' 
    ? '/Volumes/catalog_name/schema_name/volume_name/team_effort.db' 
    : join(process.cwd(), 'team_effort.db'));
```
2. Expose `DATABASE_PATH` as a configurable env var in `app.yaml`.
3. The Volume must be pre-created in the workspace and the app's service principal must have access.

### Strategy B: Keep SQLite but accept ephemeral data
If the app is only for demos/prototyping, accept that data resets on redeploy. The seed data in `initDb()` will recreate defaults. No code change needed beyond acknowledging this limitation.

---

## GAP 5: Missing `app.yaml` (Required for secrets and custom config)
**File to create**: `app.yaml` (in project root)  
**Content**:
```yaml
command: ["npx", "tsx", "server.ts"]
env:
  - name: NODE_ENV
    value: "production"
  - name: GEMINI_API_KEY
    valueFrom: gemini-api-key
  - name: DATABASE_PATH
    value: "/Volumes/catalog_name/schema_name/volume_name/team_effort.db"
```
Notes:
- The `command` is optional if `npm run start` works correctly (which it will after GAP 2 fix). Include it for explicitness.
- The `valueFrom` references a Databricks secret that must be configured in the app's resource settings.

---

## GAP 6: `.env.example` Update (Low — documentation clarity)
**File**: `.env.example`  
**Current content** references Google AI Studio conventions (`APP_URL`).  
**Replace with**:
```env
# Databricks Apps Environment
# PORT is auto-injected by Databricks (do not set manually)
# GEMINI_API_KEY: Configure via app.yaml valueFrom secret reference
GEMINI_API_KEY="your-gemini-api-key"
# DATABASE_PATH: Path to SQLite DB (uses Databricks Volume in production)
DATABASE_PATH="./team_effort.db"
```

---

## GAP 7: Remove/Ignore Google AI Studio Artifacts (Low — cosmetic)
- `metadata.json` — Databricks ignores this file. Either delete it or leave it; it causes no harm.
- `Dockerfile` — Not used by Databricks Apps. Keep for alternative deployments (Docker/Azure) or delete.

---

## Summary of File Changes

| File | Action |
|------|--------|
| `server.ts` | Fix PORT, remove Playwright import, remove/replace PDF endpoint |
| `package.json` | Fix start script, move tsx to deps, remove playwright dep |
| `database.ts` | Update production path to Databricks Volume |
| `app.yaml` | CREATE new file |
| `.env.example` | Update for Databricks conventions |
| `vite.config.ts` | No changes needed (already correct) |
| `tsconfig.json` | No changes needed |
| `Dockerfile` | Optional: delete or leave as-is |
| `metadata.json` | Optional: delete or leave as-is |
| `scripts/export-pdf.ts` | Delete or rewrite without Playwright |

---

## Validation Checklist
After changes, verify:
- [ ] `npm install` succeeds without errors
- [ ] `npm run build` produces a `dist/` folder
- [ ] `PORT=8080 npm run start` starts the server on port 8080
- [ ] `GET /api/team-members` returns seeded data
- [ ] `GET /api/categories` returns seeded categories
- [ ] Frontend loads at root `/`
- [ ] No references to `playwright` or `chromium` remain in source
- [ ] `app.yaml` exists in project root