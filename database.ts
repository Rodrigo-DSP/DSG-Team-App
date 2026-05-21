import { DBSQLClient } from '@databricks/sql';
import { v4 as uuidv4 } from 'uuid';

const serverHostname = process.env.DATABRICKS_SERVER_HOSTNAME || '';
const httpPath = process.env.DATABRICKS_HTTP_PATH || '';
const token = process.env.DATABRICKS_TOKEN || '';
const catalog = process.env.DATABRICKS_CATALOG || 'main';
const schema = process.env.DATABRICKS_SCHEMA || 'default';

const client = new DBSQLClient();

let sessionCache: any = null;

async function runSessionStatement(session: any, query: string, params?: Record<string, any>) {
  const operation = await session.executeStatement(query, params ? { namedParameters: params } : undefined);
  await operation.waitUntilReady();
  const result = await operation.fetchAll();
  await operation.close();
  return result;
}

async function ensureSessionContext(session: any) {
  if (!catalog || !schema) return;
  await runSessionStatement(session, `USE CATALOG \`${catalog}\``);
  await runSessionStatement(session, `CREATE SCHEMA IF NOT EXISTS \`${schema}\``);
  await runSessionStatement(session, `USE SCHEMA \`${schema}\``);
}

export async function getSession() {
  if (sessionCache) return sessionCache;
  if (!serverHostname || !httpPath) {
    console.warn('Databricks SQL connection hostname or HTTP path missing.');
  }
  try {
    console.log('Connecting to Databricks:', serverHostname);
    const connectOptions: any = {
      host: serverHostname,
      path: httpPath,
    };
    if (token) {
      connectOptions.token = token;
    } else {
      console.log('No DATABRICKS_TOKEN found. Authenticating using Databricks Serverless OAuth...');
      console.log('DATABRICKS_CLIENT_ID defined:', !!process.env.DATABRICKS_CLIENT_ID);
      console.log('DATABRICKS_CLIENT_SECRET defined:', !!process.env.DATABRICKS_CLIENT_SECRET);
      connectOptions.authType = 'databricks-oauth';
      // Map auto-injected SP environment variables for Node connector
      connectOptions.clientId = process.env.DATABRICKS_CLIENT_ID;
      connectOptions.clientSecret = process.env.DATABRICKS_CLIENT_SECRET;
      connectOptions.oauthClientId = process.env.DATABRICKS_CLIENT_ID;
      connectOptions.oauthClientSecret = process.env.DATABRICKS_CLIENT_SECRET;
    }
    await client.connect(connectOptions);
    sessionCache = await client.openSession();
    await ensureSessionContext(sessionCache);
    console.log('Successfully opened Databricks session.');
    return sessionCache;
  } catch (err: any) {
    console.error('Failed to connect to Databricks SQL:', err.message || err);
    throw err;
  }
}

export async function execute(query: string, params?: Record<string, any>) {
  let session = await getSession();
  console.log('SQL Execute:', query.trim().substring(0, 100));
  try {
    const operation = await session.executeStatement(query, { namedParameters: params });
    await operation.waitUntilReady();
    const result = await operation.fetchAll();
    await operation.close();
    return result;
  } catch (err: any) {
    console.error('SQL execution error:', err?.message || err);
    sessionCache = null;
    const message = String(err?.message || '');
    if (message.match(/session|closed|expired|authorization|authenticate/i)) {
      console.log('Reconnecting Databricks session and retrying SQL execution');
      session = await getSession();
      const operation = await session.executeStatement(query, { namedParameters: params });
      await operation.waitUntilReady();
      const result = await operation.fetchAll();
      await operation.close();
      return result;
    }
    throw err;
  }
}

export async function queryAll(query: string, params?: Record<string, any>) {
  return await execute(query, params);
}

export async function queryOne(query: string, params?: Record<string, any>) {
  const result = await execute(query, params);
  return result && result.length > 0 ? result[0] : null;
}

export const generateId = () => uuidv4();

export async function initDb() {
  try {
    console.log(`Using Catalog: ${catalog}, Schema: ${schema}`);
    await execute(`USE CATALOG ${catalog}`);
    await execute(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
    await execute(`USE SCHEMA ${schema}`);

    console.log('Initializing Databricks Delta Tables (v1)...');
    
    // Simplest possible table creation
    await execute(`CREATE TABLE IF NOT EXISTS workload_v1_members (id STRING, name STRING, role STRING, avatar_color STRING, avatar_url STRING, weekly_hours DOUBLE, is_active INT)`);
    try {
      await execute('ALTER TABLE workload_v1_members ADD COLUMNS (inactive_from STRING)');
    } catch (err) {
      // Column may already exist; ignore
    }
    await execute(`CREATE TABLE IF NOT EXISTS workload_v1_weeks (id STRING, week_number INT, year INT, created_at TIMESTAMP)`);
    await execute(`CREATE TABLE IF NOT EXISTS workload_v1_tasks (id STRING, week_id STRING, member_id STRING, priority STRING, task_name STRING, category_abbr STRING, effort_hours DOUBLE, updated_at TIMESTAMP)`);
    await execute(`CREATE TABLE IF NOT EXISTS workload_v1_categories (id STRING, abbreviation STRING, fullName STRING, color STRING, priority_level INT)`);
    await execute(`CREATE TABLE IF NOT EXISTS workload_v1_availability (id STRING, week_id STRING, member_id STRING, available_hours DOUBLE, reason STRING)`);

    // Self-healing migration for legacy rows
    await execute('UPDATE workload_v1_members SET is_active = 1 WHERE is_active IS NULL');

    // Seed default categories
    const categoriesCount = await queryOne('SELECT count(*) as count FROM workload_v1_categories') as { count: any };
    if (categoriesCount && Number(categoriesCount.count) === 0) {
      console.log('Seeding default categories...');
      const cats = [
        { abbr: 'SAT', name: 'System Acceptance Testing', color: '#EF4444', prio: 1 },
        { abbr: 'SFMS', name: 'Smart Factory Management System', color: '#F97316', prio: 2 },
        { abbr: 'IATF', name: 'International Automotive Task Force', color: '#F59E0B', prio: 1 },
        { abbr: 'ALS', name: 'Admin/Learning/Social', color: '#64748B', prio: 5 },
      ];
      for (const cat of cats) {
        await execute('INSERT INTO workload_v1_categories VALUES (:id, :abbr, :name, :color, :prio)', {
          id: generateId(), abbr: cat.abbr, name: cat.name, color: cat.color, prio: cat.prio
        });
      }
    }
    console.log('Databricks DB Initialization Complete.');
  } catch (err) {
    console.error('Databricks DB Init Failed:', err);
    throw err;
  }
}
