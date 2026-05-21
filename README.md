# 📊 Workload App 2.0

A professional, high-fidelity **Team Effort and Workload Tracking** application designed for premium performance and pixel-perfect clarity. Built with a modern React + Express stack, it streamlines capacity planning and strategic alignment for high-performing teams.

---

## 🚀 Key Features

- **Dynamic Workload Dashboard**: Real-time visualization of team effort, capacity (FTE), and focus hours.
- **Dual-Mode Analytics Engine**:
    - **Weekly View**: Track granular performance based on the current week's man-hours.
    - **Flexible Date Range**: Aggregate data across any custom interval (e.g., Monthly/Quarterly). Displays values in **Man-Days (1 MD = 8 Hours)** for high-level management review.
- **Weekly Availability Overrides**: Granular control over individual capacity on a per-week basis (perfect for managing holidays or part-time schedules).
- **Global Holiday Toggle**: Instantly apply holiday hours (e.g., -8h) to the entire team for a specific week with a single click.
- **Task Carry-Over**: Seamlessly copy task structures from the previous week to save time on recurring workflows.
- **Advanced Visualization**: Interactive Stacked Bar Charts, Strategic Alignment Radars, and Member Trend Lines.
- **Data Export**: Download task data as Excel (`.xlsx`). PDF export is handled browser-side via Print → Save as PDF.

## 🛠️ Tech Stack

- **Frontend**: React 19, Vite 6, Tailwind CSS 4, Recharts, Motion (Framer Motion).
- **Backend**: Node.js, Express, @databricks/sql, tsx.
- **Data Handling**: XLSX (Excel integration), date-fns, jsPDF, html2canvas.
- **Deployment Target**: Databricks Apps (managed serverless Node.js environment).

---

## 📦 Getting Started

### Prerequisites

- **Node.js**: v22.0.0 or higher.
- **NPM**: standard package manager.

### Installation

1. **Clone the repository**
2. **Install dependencies**:
   ```bash
   npm install
   ```
3. **Configure environment** (optional — defaults work for local dev):
   ```bash
   cp .env.example .env
   ```

### Development

Launch the integrated development environment (Vite + Express):
```bash
npm run dev
```
The application will be accessible at `http://localhost:3000`.

---

## 🗃️ Environment Variables

| Variable | Description | Default |
|---|---|---|
| `PORT` | Port the server listens on. Auto-injected by Databricks Apps. | `3000` |
| `NODE_ENV` | Set to `production` to disable Vite middleware and serve `/dist`. | `development` |
| `DATABRICKS_SERVER_HOSTNAME` | Serverless SQL Warehouse hostname. | `""` |
| `DATABRICKS_HTTP_PATH` | Serverless SQL Warehouse HTTP path. | `""` |
| `DATABRICKS_TOKEN` | Service Principal token. Auto-injected in production. | `""` |

See `.env.example` for reference.

---

## 🗄️ Database

The application uses **Databricks SQL** via `@databricks/sql` for native Unity Catalog integration. The schema is auto-initialized on first run. Core tables (Delta):

- `team_members`: Active roster with base weekly hours and roles (UUID).
- `weeks`: Centralized week/year indexing (UUID).
- `tasks`: Detailed effort logs with category and priority mappings.
- `member_availability`: Weekly capacity overrides and holiday reasons.
- `categories`: Global lookup for task types and styling.

> **Note**: For local development, you must provide a `DATABRICKS_TOKEN` in your `.env` file pointing to a SQL Warehouse. In Databricks Apps, this is handled via Service Principal OAuth automatically.

### Migrating from SQLite
If you are migrating an existing `team_effort.db` SQLite file to Databricks SQL, use the provided script:
```bash
# Requires better-sqlite3 installed temporarily: npm i better-sqlite3 @types/better-sqlite3
npx tsx scripts/migrate-to-databricks.ts
```

---

## ☁️ Databricks Apps Deployment

This application is configured for deployment on **Databricks Apps** (managed serverless Node.js). The `app.yaml` in the project root controls the runtime:

```yaml
command: ["npx", "tsx", "server.ts"]
env:
  - name: NODE_ENV
    value: "production"
  - name: DATABRICKS_SERVER_HOSTNAME
    value: "your-workspace-hostname.cloud.databricks.com"
  - name: DATABRICKS_HTTP_PATH
    value: "/sql/1.0/warehouses/your-warehouse-id"
```

### Deployment Steps

1. **Create a Databricks Volume** for persistent SQLite storage and grant `READ FILES` / `WRITE FILES` to the App's service principal.
2. **Update `app.yaml`** and `database.ts` — replace the placeholder `catalog_name/schema_name/volume_name` with your actual Unity Catalog path.
3. **Deploy** — Databricks will automatically run `npm install`, `npm run build`, then start the app using the command in `app.yaml`.

### Production Simulation (local)

To test a production build locally before deploying:
```powershell
npm run build
$env:PORT="8080"; $env:NODE_ENV="production"; npm run start
```

Then navigate to `http://localhost:8080`.

---

## 📄 PDF Export

Server-side PDF generation via Playwright has been removed to ensure compatibility with the Databricks Apps environment (Chromium binaries are not available). To export reports as PDF, use your browser's built-in **Print → Save as PDF** functionality.

---

Designed for **AUMOVIO DIGITAL SOLUTIONS & GOVERNANCE**.
