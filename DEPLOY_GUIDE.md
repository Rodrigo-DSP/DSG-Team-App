# Databricks Serverless Apps Deployment Guide
### Aumovio Workload Tracker App

This document serves as the onboarding guide for preparing, building, running, and deploying the **Aumovio Workload Tracker App** to **Databricks Apps (Serverless)**. Keep this file in your project root for future reference when making updates or setting up new environments.

---

## 1. Quick Start: 5 Minutes to Local Development

If you are a new developer setting up this repository on your local machine for the first time, follow these steps:

### Step 1: Install Local Dependencies
Clone the repository and install the Node packages:
```bash
npm install
```

### Step 2: Configure your local Environment Variables
1. Copy the example environment template to create your active `.env` file:
   ```bash
   cp .env.example .env
   ```
2. Open the newly created [`.env`](file:///.env) file and fill in your target Databricks SQL connection details and your Personal Access Token (see Section 3 & 4 on how to generate these).

### Step 3: Run the Local Dev Server
Launch the Express backend and Vite frontend dev server locally:
```bash
npm run dev
```
Open **`http://localhost:3000`** in your browser to verify the app runs successfully.

---

## 2. Developer Prerequisites & Prep Work Required

Before running any deploy commands, ensure the following workstation tools and Databricks cloud resources are established:

### A. Workstation Tools
1.  **Databricks CLI**: Install the official Databricks Command Line Interface.
    *   *Windows (PowerShell)*: `winget install Databricks.CLI`
    *   *Mac (Homebrew)*: `brew install databricks`
2.  **Node.js**: Node v18+ is required locally to compile dependencies and verify local runs.

### B. Databricks Personal Access Token (PAT) Setup
To connect to Databricks SQL Warehouses from your local workstation or via PAT fallback mode in production, you must generate a Personal Access Token:

1. Log into your **Databricks Workspace**.
2. Click on your **profile email / username** in the top-right corner.
3. Select **Settings** from the dropdown menu.
4. In the settings sidebar on the left, navigate to **Developer** (under the *User* section).
5. Next to **Access tokens**, click the **Manage** button.
6. Click the **Generate new token** button.
7. Enter a comment (e.g., `workload-app-dev`) and configure the lifetime (in days).
8. Click **Generate**.
9. > [!IMPORTANT]
   > Copy the generated token string immediately! For security reasons, the token will never be displayed again after you close the dialog box. Store this token in your local `.env` file under `DATABRICKS_TOKEN`.

---

## 3. How to Obtain SQL Connection Parameters

To link your application to the correct Databricks compute resources and tables, you must retrieve four parameters from the Databricks UI:

```mermaid
graph LR
    UI[Databricks Web UI] -->|SQL Warehouses| Host[Server Hostname]
    UI -->|SQL Warehouses| Path[HTTP Path]
    UI -->|Catalog Explorer| Cat[Catalog Name]
    UI -->|Catalog Explorer| Sch[Schema Name]
```

### A. SQL Warehouse Host Name and HTTP Path
1. Log into your **Databricks Workspace**.
2. In the left sidebar navigation menu, click on **SQL Warehouses** (under the *Compute* section).
3. Click on the name of the specific SQL Warehouse you want to target (e.g., `3d6da1de4808ff42`).
4. Click on the **Connection details** tab in the warehouse options pane.
5. Retrieve and copy the two parameters:
   *   **Server hostname**: e.g., `dbc-0bb60ed4-3b18.cloud.databricks.com`
   *   **HTTP path**: e.g., `/sql/1.0/warehouses/3d6da1de4808ff42`

### B. Unity Catalog and Schema Names
1. In the left sidebar navigation menu of your Databricks Workspace, click on **Catalog**.
2. The Catalog Explorer main pane will list all available Catalogs.
3. Locate and click on the target Catalog (e.g., **`playground`**).
4. Inside the selected Catalog, a list of Schemas will be rendered.
5. Locate and click on the target Schema (e.g., **`pg_uidr1823`**).
6. Copy these exact Catalog and Schema names to your configuration files.

---

## 4. Configuration & Authentication System

Our configuration guarantees that the application connects seamlessly within the stateless, serverless Databricks runtime:

### A. Environment Variables (`app.yaml`)
Databricks Serverless Apps rely on `app.yaml` in the root folder to inject cloud properties. We have configured the following parameters:

```yaml
command: ["npx", "tsx", "server.ts"]
env:
  - name: NODE_ENV
    value: "production"
  - name: DATABRICKS_SERVER_HOSTNAME
    value: "dbc-0bb60ed4-3b18.cloud.databricks.com"
  - name: DATABRICKS_HTTP_PATH
    value: "/sql/1.0/warehouses/3d6da1de4808ff42"
  - name: DATABRICKS_CATALOG
    value: "playground"
  - name: DATABRICKS_SCHEMA
    value: "pg_uidr1823"
  # OPTIONAL: Uncomment and paste your Personal Access Token below to bypass OAuth Service Principal permissions
  # - name: DATABRICKS_TOKEN
  #   value: "your-personal-access-token"
```

### B. Two Supported Authentication Methods
The database driver (`database.ts`) has been fully optimized to support both authentication modes:

#### Option A: Managed Service Principal OAuth (Default & Recommended)
*   **How it works**: Databricks automatically injects the App's Service Principal credentials (`DATABRICKS_CLIENT_ID` and `DATABRICKS_CLIENT_SECRET`) into the environment. Our driver automatically detects these and authenticates via `databricks-oauth` securely without hardcoding any tokens.
*   **Required Configuration**: You must grant your App's Service Principal access to your SQL Warehouse:
    1. Go to **SQL Warehouses** -> **`3d6da1de4808ff42`** -> **Permissions**.
    2. Add the service principal matching your app name (**`workload-app`**).
    3. Grant it the **"Can Use"** permission and save.

#### Option B: Personal Access Token (PAT) Fallback (60-second fix)
*   **How it works**: Simply uncomment the `DATABRICKS_TOKEN` environment variable in `app.yaml` and paste your Personal Access Token (generated in Section 2.B).
*   **Benefit**: Instantly bypasses all Service Principal permissions, querying the database with your account permissions.

---

## 5. Port & Network Bindings

*   **Dynamic Port Allocation**: In production, the server automatically reads the dynamically assigned port from the platform:
    ```typescript
    const PORT = parseInt(process.env.PORT || '3000', 10);
    ```
*   **Interface Binding**: Binds to `0.0.0.0` (all interfaces) to support internal serverless container network routing:
    ```typescript
    app.listen(PORT, '0.0.0.0', () => console.log(`Server running on port ${PORT}`));
    ```

### Build & Scripts (package.json)
*   `tsx` has been declared as a primary dependency (`"dependencies"`) to ensure the serverless runtime can run TypeScript files directly in production without local bundling limits.
*   `start` script configured: `"start": "tsx server.ts"`.

---

## 6. Step-by-Step Deployment Workflow

Whenever you modify code locally and want to push the updates to production, execute the following commands in order:

### Step 1: Authenticate CLI
Open your terminal (PowerShell) and configure credentials:
```powershell
databricks configure
```
*   **Databricks Host**: `https://dbc-0bb60ed4-3b18.cloud.databricks.com`
*   **Token**: Enter your Databricks Personal Access Token (generated in Section 2.B).

### Step 2: Sync Local Changes to the Workspace
Sync your local files to your cloud workspace folder (this ignores `node_modules` via `.gitignore` automatically). 
> [!WARNING]
> Replace `<your-databricks-username>` in the commands below with your actual Databricks username/email (e.g., `john.doe@automotive-wan.com`):
```powershell
databricks sync . "/Workspace/Users/<your-databricks-username>/Code/Workload-App"
```

### Step 3: Trigger deployment
Deploys the workspace folder snapshot as a Serverless Databricks App:
```powershell
databricks apps deploy workload-app --source-code-path "/Workspace/Users/<your-databricks-username>/Code/Workload-App"
```
*(Always use double quotes around the paths to ensure the `@` symbol in the email address is parsed properly by PowerShell).*

---

## 7. Maintenance & Troubleshooting

### A. Tailing Production Logs
If you need to view live console logs from the serverless container, run:
```powershell
databricks apps logs workload-app
```

### B. SQLite vs. Databricks SQL Persistence
*   **SQLite File Warning**: Never store persistent data in a local `.db` file at runtime (e.g. `/data/team_effort.db`) on Databricks Apps, since the serverless container filesystem is **ephemeral** and will reset on every update or restart.
*   **Delta Tables Solution**: All data in this application is successfully routed to remote Databricks SQL tables which remain permanently persisted in Unity Catalog regardless of container life cycles.

### C. Self-Healing Migrations
On startup, the server automatically checks table health. In the event that a user has invalid, legacy null states, the system executes self-healing queries:
```sql
UPDATE workload_v1_members SET is_active = 1 WHERE is_active IS NULL
```
No manual table SQL repairs are required.
