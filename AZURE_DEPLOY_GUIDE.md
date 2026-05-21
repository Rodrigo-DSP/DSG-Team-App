# Azure Deployment Guide: AUMOVIO Workload App

This guide outlines the steps to deploy the **Workload App** to Microsoft Azure using **Azure App Service** and **Docker**.

---

## 1. Prerequisites
- An active [Azure Account](https://azure.microsoft.com/).
- [Azure CLI](https://learn.microsoft.com/en-us/cli/azure/install-azure-cli) installed.
- [Docker](https://www.docker.com/) installed on your machine.

---

## 2. Step 1: Prepare the Container

The application requires Playwright for PDF export, which needs specific system dependencies. Using Docker is the most reliable way to ensure these are present in the cloud.

1. **Build the Image locally**:
   ```bash
   docker build -t workload-app:latest .
   ```

2. **Push to Azure Container Registry (ACR)**:
   - Create an ACR in the Azure Portal.
   - Login and push:
     ```bash
     az acr login --name <your-registry-name>
     docker tag workload-app:latest <your-registry-name>.azurecr.io/workload-app:latest
     docker push <your-registry-name>.azurecr.io/workload-app:latest
     ```

---

## 3. Step 2: Create Azure App Service

1. **Create a Web App for Containers**:
   - Go to **Create a Resource > Web App**.
   - Select **Docker Container** as the Publish method.
   - Select **Linux** as the Operating System.
2. **Configure Docker**:
   - Under the **Docker** tab, select **Azure Container Registry**.
   - Choose your registry and the `workload-app:latest` image.

---

## 4. Step 3: Set up Persistent Storage (SQLite)

Since the app uses SQLite, the database file will be lost whenever the container restarts unless we mount a persistent volume.

1. **Create an Azure Storage Account**:
   - Create a standard storage account.
   - Create a **File Share** (e.g., named `workload-data`).
2. **Mount the File Share to App Service**:
   - In your Web App, go to **Settings > Configuration > Path mappings**.
   - Click **New Azure Storage Mount**.
   - **Name**: `sqlite-storage`
   - **Configuration Options**: Basic
   - **Storage Accounts**: Select yours.
   - **Storage Type**: Azure Files
   - **Storage Container**: `workload-data`
   - **Mount Path**: `/data` (This matches the default production path in `database.ts`).

---

## 5. Step 4: Environment Variables

Go to **Settings > Configuration > Application settings** and add:

| Name | Value | Description |
| :--- | :--- | :--- |
| `DATABASE_PATH` | `/data/team_effort.db` | Points to the persistent mount |
| `NODE_ENV` | `production` | Enables production optimizations |
| `PORT` | `3000` | Port used by the container |

---

## 6. Verification

1. **Check the Logs**: Use **Log Stream** to ensure the server starts and "Database initialized" appears.
2. **Visit the URL**: Open `https://<your-app-name>.azurewebsites.net`.
3. **Test PDF Export**: Click "Export Report" to verify the Playwright engine is working correctly in the cloud.

---

> [!TIP]
> For higher scalability, consider migrating from SQLite to **Azure Database for PostgreSQL**. This would require updating `database.ts` to use the `pg` library instead of `better-sqlite3`.

---
Designed for **AUMOVIO DIGITAL SOLUTIONS & GOVERNANCE**.
