import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { initDb, execute, queryAll, queryOne, generateId } from './database';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const PORT = parseInt(process.env.PORT || '3000', 10);

  await initDb();
  app.use(express.json());

  // ─── PDF Export ───────────────────────────────────────────────────────────
  app.post('/api/pdf/export', (req, res) => {
    res.status(501).json({ error: 'PDF export is not available in this deployment. Use browser Print → Save as PDF.' });
  });

  // ─── Team Members ─────────────────────────────────────────────────────────
  app.get('/api/team-members', async (req, res) => {
    try {
      const members = await queryAll('SELECT * FROM workload_v1_members ORDER BY name ASC');
      res.json(members);
    } catch (err) {
      console.error('GET /api/team-members error:', err);
      res.status(500).json({ error: 'Failed to fetch team members' });
    }
  });

  app.post('/api/team-members', async (req, res) => {
    console.log('POST /api/team-members received');
    try {
      const { name, role, weekly_hours, avatar_color } = req.body;
      const id = generateId();
      await execute('INSERT INTO workload_v1_members (id, name, role, weekly_hours, avatar_color, is_active) VALUES (:id, :name, :role, :wh, :color, 1)', {
        id, name, role, wh: weekly_hours, color: avatar_color
      });
      res.json({ status: 'created', id });
    } catch (err) {
      res.status(500).json({ error: 'Failed to create member' });
    }
  });

  app.post('/api/team-members/:id', async (req, res) => {
    try {
      const { id } = req.params;
      const fields = req.body as Record<string, any>;
      // For safe updates in Databricks SQL with named parameters
      const sets = Object.keys(fields).map(k => `${k} = :${k}`).join(', ');
      const params = { ...fields, id };
      await execute(`UPDATE workload_v1_members SET ${sets} WHERE id = :id`, params);
      res.json({ status: 'updated' });
    } catch (err) {
      res.status(500).json({ error: 'Failed to update member' });
    }
  });

  app.post('/api/team-members/:id/toggle', async (req, res) => {
    try {
      await execute('UPDATE workload_v1_members SET is_active = CASE WHEN is_active = 1 THEN 0 ELSE 1 END WHERE id = :id', { id: req.params.id });
      res.json({ status: 'toggled' });
    } catch (err) {
      res.status(500).json({ error: 'Failed to toggle member' });
    }
  });

  app.delete('/api/team-members/:id', async (req, res) => {
    try {
      const { id } = req.params;
      const tasksCount = await queryOne('SELECT count(*) as count FROM workload_v1_tasks WHERE member_id = :id', { id });
      const count = tasksCount ? parseInt(tasksCount.count) : 0;
      
      if (count > 0) {
        // Soft delete: keep the record but set is_active = 0
        await execute('UPDATE workload_v1_members SET is_active = 0 WHERE id = :id', { id });
        res.json({ status: 'deactivated' });
      } else {
        // Hard delete: permanently remove member and availability records
        await execute('DELETE FROM workload_v1_members WHERE id = :id', { id });
        await execute('DELETE FROM workload_v1_availability WHERE member_id = :id', { id });
        res.json({ status: 'deleted' });
      }
    } catch (err) {
      console.error('Failed to delete member:', err);
      res.status(500).json({ error: 'Failed to delete member' });
    }
  });

  // ─── workload_v1_weeks & workload_v1_tasks ────────────────────────────────────────────────────────
  app.get('/api/weeks/:year/:weekNumber', async (req, res) => {
    try {
      const { year, weekNumber } = req.params;
      let week = await queryOne('SELECT * FROM workload_v1_weeks WHERE year = :year AND week_number = :weekNumber', { year, weekNumber });
      
      if (!week) {
        const id = generateId();
        await execute('INSERT INTO workload_v1_weeks (id, year, week_number) VALUES (:id, :year, :weekNumber)', { id, year, weekNumber });
        week = { id, year: parseInt(year), week_number: parseInt(weekNumber) };
      }
      
      const workload_v1_tasks = await queryAll('SELECT * FROM workload_v1_tasks WHERE week_id = :week_id', { week_id: week.id });
      // Compute ISO week start date (Monday) for filtering by inactive_from
      const getISOWeekStart = (year: number, week: number) => {
        const simple = new Date(Date.UTC(year, 0, 1 + (week - 1) * 7));
        const dow = simple.getUTCDay();
        const ISOweekStart = new Date(simple);
        // Adjust to Monday
        const diff = (dow <= 4 ? simple.getUTCDate() - simple.getUTCDay() + 1 : simple.getUTCDate() + 8 - simple.getUTCDay());
        ISOweekStart.setUTCDate(diff);
        return ISOweekStart.toISOString().slice(0, 10);
      };
      const week_start = getISOWeekStart(week.year, week.week_number);

      const members = await queryAll(`
        SELECT DISTINCT m.* FROM workload_v1_members m
        LEFT JOIN workload_v1_tasks t ON m.id = t.member_id AND t.week_id = :week_id
        WHERE t.id IS NOT NULL
          OR (m.inactive_from IS NULL AND m.is_active = 1)
          OR (m.inactive_from IS NOT NULL AND to_date(m.inactive_from) > to_date(:week_start))
      `, { week_id: week.id, week_start });
      const availability = await queryAll('SELECT * FROM workload_v1_availability WHERE week_id = :week_id', { week_id: week.id });
      
      res.json({ week, tasks: workload_v1_tasks, members, availability });
    } catch (err) {
      console.error('GET /api/weeks/:year/:weekNumber error:', err);
      res.status(500).json({ error: 'Failed to fetch week data' });
    }
  });

  app.post('/api/availability', async (req, res) => {
    try {
      const { week_id, member_id, available_hours, reason } = req.body;
      const id = generateId();
      await execute(`
        MERGE INTO workload_v1_availability target
        USING (SELECT :week_id as week_id, :member_id as member_id) source
        ON target.week_id = source.week_id AND target.member_id = source.member_id
        WHEN MATCHED THEN
          UPDATE SET available_hours = :available_hours, reason = :reason
        WHEN NOT MATCHED THEN
          INSERT (id, week_id, member_id, available_hours, reason)
          VALUES (:id, :week_id, :member_id, :available_hours, :reason)
      `, { id, week_id, member_id, available_hours, reason });
      res.json({ status: 'success' });
    } catch (err) {
      res.status(500).json({ error: 'Failed to update availability' });
    }
  });

  app.post('/api/weeks/:id/global-holiday', async (req, res) => {
    try {
      const { id } = req.params;
      const members = await queryAll('SELECT id, weekly_hours FROM workload_v1_members WHERE is_active = 1');
      
      for (const m of members as any[]) {
        const availHrs = Math.max(0, m.weekly_hours - 8);
        const recordId = generateId();
        await execute(`
          MERGE INTO workload_v1_availability target
          USING (SELECT :week_id as week_id, :member_id as member_id) source
          ON target.week_id = source.week_id AND target.member_id = source.member_id
          WHEN MATCHED THEN
            UPDATE SET available_hours = :available_hours, reason = :reason
          WHEN NOT MATCHED THEN
            INSERT (id, week_id, member_id, available_hours, reason)
            VALUES (:id, :week_id, :member_id, :available_hours, :reason)
        `, { id: recordId, week_id: id, member_id: m.id, available_hours: availHrs, reason: 'Public Holiday' });
      }
      res.json({ status: 'success' });
    } catch (err) {
      res.status(500).json({ error: 'Failed to set global holiday' });
    }
  });

  app.post('/api/tasks', async (req, res) => {
    try {
      const { week_id, member_id, priority, task_name, category_abbr, effort_hours } = req.body;
      const existing = await queryOne('SELECT id FROM workload_v1_tasks WHERE week_id = :week_id AND member_id = :member_id AND priority = :priority', { week_id, member_id, priority });
      
      if (existing) {
        await execute('UPDATE workload_v1_tasks SET task_name = :task_name, category_abbr = :category_abbr, effort_hours = :effort_hours, updated_at = CURRENT_TIMESTAMP() WHERE id = :id', { 
          task_name, category_abbr, effort_hours, id: existing.id 
        });
        res.json({ status: 'updated', id: existing.id });
      } else {
        const id = generateId();
        await execute('INSERT INTO workload_v1_tasks (id, week_id, member_id, priority, task_name, category_abbr, effort_hours) VALUES (:id, :week_id, :member_id, :priority, :task_name, :category_abbr, :effort_hours)', { 
          id, week_id, member_id, priority, task_name, category_abbr, effort_hours 
        });
        res.json({ status: 'created', id });
      }
    } catch (err) {
      res.status(500).json({ error: 'Failed to save task' });
    }
  });

  app.post('/api/tasks/reorder', async (req, res) => {
    try {
      const { week_id, member_id, newOrder } = req.body;
      for (const update of newOrder) {
        const id = generateId();
        await execute(`
          MERGE INTO workload_v1_tasks target
          USING (SELECT :week_id as week_id, :member_id as member_id, :priority as priority) source
          ON target.week_id = source.week_id AND target.member_id = source.member_id AND target.priority = source.priority
          WHEN MATCHED THEN
            UPDATE SET task_name = :task_name, category_abbr = :category_abbr, effort_hours = :effort_hours, updated_at = CURRENT_TIMESTAMP()
          WHEN NOT MATCHED THEN
            INSERT (id, week_id, member_id, priority, task_name, category_abbr, effort_hours)
            VALUES (:id, :week_id, :member_id, :priority, :task_name, :category_abbr, :effort_hours)
        `, { id, week_id, member_id, priority: update.priority, task_name: update.task_name, category_abbr: update.category_abbr, effort_hours: update.effort_hours });
      }
      res.json({ status: 'success' });
    } catch (err) {
      res.status(500).json({ error: 'Failed to reorder workload_v1_tasks' });
    }
  });

  app.post('/api/weeks/carry-over', async (req, res) => {
    try {
      const { from_week_id, to_week_id } = req.body;
      const workload_v1_tasks = await queryAll('SELECT * FROM workload_v1_tasks WHERE week_id = :from_week_id', { from_week_id });
      
      for (const task of workload_v1_tasks as any[]) {
        const existing = await queryOne('SELECT id FROM workload_v1_tasks WHERE week_id = :to_week_id AND member_id = :member_id AND priority = :priority', { 
          to_week_id, member_id: task.member_id, priority: task.priority 
        });
        
        if (existing) {
          await execute('UPDATE workload_v1_tasks SET task_name = :task_name, category_abbr = :category_abbr, effort_hours = 0, updated_at = CURRENT_TIMESTAMP() WHERE id = :id', { 
            task_name: task.task_name, category_abbr: task.category_abbr, id: existing.id 
          });
        } else {
          const id = generateId();
          await execute('INSERT INTO workload_v1_tasks (id, week_id, member_id, priority, task_name, category_abbr, effort_hours) VALUES (:id, :week_id, :member_id, :priority, :task_name, :category_abbr, 0)', { 
            id, week_id: to_week_id, member_id: task.member_id, priority: task.priority, task_name: task.task_name, category_abbr: task.category_abbr 
          });
        }
      }
      res.json({ status: 'success' });
    } catch (err) {
      res.status(500).json({ error: 'Failed to carry over workload_v1_tasks' });
    }
  });

  // ─── workload_v1_categories ───────────────────────────────────────────────────────────
  app.get('/api/categories', async (req, res) => {
    try {
      const workload_v1_categories = await queryAll('SELECT * FROM `workload_v1_categories` ORDER BY abbreviation ASC');
      res.json(workload_v1_categories);
    } catch (err) {
      console.error('GET /api/categories error:', err);
      res.status(500).json({ error: 'Failed to fetch workload_v1_categories' });
    }
  });

  app.post('/api/categories', async (req, res) => {
    try {
      const { id, abbreviation, fullName, color, priority_level } = req.body;
      if (id) {
        const old = await queryOne('SELECT abbreviation FROM `workload_v1_categories` WHERE id = :id', { id });
        await execute('UPDATE `workload_v1_categories` SET abbreviation = :abbreviation, fullName = :fullName, color = :color, priority_level = :priority_level WHERE id = :id', { 
          abbreviation, fullName, color, priority_level, id 
        });
        if (old && old.abbreviation !== abbreviation) {
          await execute('UPDATE workload_v1_tasks SET category_abbr = :abbreviation WHERE category_abbr = :oldAbbr', { abbreviation, oldAbbr: old.abbreviation });
        }
        res.json({ status: 'success', id });
      } else {
        const newId = generateId();
        await execute(`
          MERGE INTO \`workload_v1_categories\` target
          USING (SELECT :abbreviation as abbreviation) source
          ON target.abbreviation = source.abbreviation
          WHEN MATCHED THEN
            UPDATE SET fullName = :fullName, color = :color, priority_level = :priority_level
          WHEN NOT MATCHED THEN
            INSERT (id, abbreviation, fullName, color, priority_level)
            VALUES (:id, :abbreviation, :fullName, :color, :priority_level)
        `, { id: newId, abbreviation, fullName, color, priority_level });
        res.json({ status: 'success', id: newId });
      }
    } catch (err) {
      console.error('Category save error:', err);
      res.status(500).json({ error: 'Failed to save category' });
    }
  });

  app.delete('/api/categories/:id', async (req, res) => {
    try {
      await execute('DELETE FROM `workload_v1_categories` WHERE id = :id', { id: req.params.id });
      res.json({ status: 'success' });
    } catch (err) {
      res.status(500).json({ error: 'Failed to delete category' });
    }
  });

  // ─── Migration: Backfill category_abbr on existing workload_v1_tasks ─────────────────
  app.post('/api/migrate/category-abbr', async (req, res) => {
    try {
      const mappings = [
        { pattern: 'SAT',              abbr: 'SAT' },
        { pattern: 'SFMS',             abbr: 'SFMS' },
        { pattern: 'IATF',             abbr: 'IATF' },
        { pattern: 'LPA',              abbr: 'LPA' },
        { pattern: 'CQTS',             abbr: 'CQTS' },
        { pattern: 'Strat.Proj',       abbr: 'PROJECT' },
        { pattern: 'Power Automate',   abbr: 'TOOL' },
        { pattern: 'Sorting Tool',     abbr: 'TOOL' },
        { pattern: 'Safe Launch Tool', abbr: 'TOOL' },
        { pattern: 'DS & G',           abbr: 'PROJECT' },
        { pattern: 'DQS',              abbr: 'PROJECT' },
        { pattern: 'CFK',              abbr: 'PROJECT' },
        { pattern: 'Admin/Learning',   abbr: 'ALS' },
      ];
      for (const { pattern, abbr } of mappings) {
        await execute("UPDATE workload_v1_tasks SET category_abbr = :abbr WHERE task_name LIKE :pattern AND (category_abbr IS NULL OR category_abbr = '')", {
          abbr, pattern: `%${pattern}%`
        });
      }
      res.json({ status: 'success', updated: 'unknown' });
    } catch (err) {
      console.error('Migration error:', err);
      res.status(500).json({ error: 'Migration failed' });
    }
  });

  // ─── Analytics ────────────────────────────────────────────────────────────
  app.get('/api/analytics/trend/:memberId', async (req, res) => {
    try {
      const history = await queryAll(`
        SELECT w.week_number, w.year, t.priority, t.category_abbr, SUM(t.effort_hours) as effort,
               MAX(COALESCE(a.available_hours, m.weekly_hours, 40)) as capacity
        FROM workload_v1_weeks w 
        JOIN workload_v1_tasks t ON w.id = t.week_id
        JOIN workload_v1_members m ON t.member_id = m.id
        LEFT JOIN workload_v1_availability a ON w.id = a.week_id AND t.member_id = a.member_id
        WHERE t.member_id = :memberId
        GROUP BY w.year, w.week_number, t.priority, t.category_abbr
        ORDER BY w.year DESC, w.week_number DESC LIMIT 60
      `, { memberId: req.params.memberId });
      res.json(history);
    } catch (err) {
      res.status(500).json({ error: 'Failed to fetch analytics' });
    }
  });

  app.post('/api/analytics/range', async (req, res) => {
    try {
      const { weeks } = req.body as { weeks: { year: number, week_number: number }[] };
      if (!weeks || weeks.length === 0) {
        return res.json({ tasks: [], members: [] });
      }

      // We need to dynamically construct the OR clauses since IN with tuples is not standard in Databricks SQL
      const placeholders = weeks.map((w, i) => `(year = :year_${i} AND week_number = :wn_${i})`).join(' OR ');
      const params: Record<string, any> = {};
      weeks.forEach((w, i) => {
        params[`year_${i}`] = w.year;
        params[`wn_${i}`] = w.week_number;
      });

      const dbweeks = await queryAll(`SELECT id FROM workload_v1_weeks WHERE ${placeholders}`, params);
      const weekIds = dbweeks.map((w: any) => `'${w.id}'`);

      if (weekIds.length === 0) {
        const activeMembers = await queryAll('SELECT * FROM workload_v1_members WHERE is_active = 1');
        return res.json({ tasks: [], members: activeMembers });
      }

      const weekIdsStr = weekIds.join(',');

      // GROUP_CONCAT is an SQLite function. Databricks uses collect_set or concat_ws.
      // We will use concat_ws(',', collect_set(task_name))
      const aggregatedTasks = await queryAll(`
        SELECT member_id, priority, category_abbr, concat_ws(',', collect_set(task_name)) as task_name, SUM(effort_hours) as effort_hours
        FROM workload_v1_tasks
        WHERE week_id IN (${weekIdsStr})
        GROUP BY member_id, priority, category_abbr
      `);

      // Compute earliest week start in the requested range for filtering
      const getISOWeekStart = (year: number, week: number) => {
        const simple = new Date(Date.UTC(year, 0, 1 + (week - 1) * 7));
        const dow = simple.getUTCDay();
        const ISOweekStart = new Date(simple);
        const diff = (dow <= 4 ? simple.getUTCDate() - simple.getUTCDay() + 1 : simple.getUTCDate() + 8 - simple.getUTCDay());
        ISOweekStart.setUTCDate(diff);
        return ISOweekStart.toISOString().slice(0, 10);
      };
      const weekStarts = weeks.map(w => getISOWeekStart(w.year, w.week_number));
      const earliestWeekStart = weekStarts.reduce((a, b) => a < b ? a : b, weekStarts[0]);

      const members = await queryAll(`
        SELECT DISTINCT m.* FROM workload_v1_members m
        LEFT JOIN workload_v1_tasks t ON m.id = t.member_id AND t.week_id IN (${weekIdsStr})
        WHERE t.id IS NOT NULL
          OR (m.inactive_from IS NULL AND m.is_active = 1)
          OR (m.inactive_from IS NOT NULL AND to_date(m.inactive_from) > to_date(:earliestWeekStart))
      `, { earliestWeekStart });

      res.json({ tasks: aggregatedTasks, members });
    } catch (err) {
      res.status(500).json({ error: 'Failed to fetch analytics range' });
    }
  });

  // ─── Vite / Static ───────────────────────────────────────────────────────
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({ server: { middlewareMode: true }, appType: 'spa' });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => res.sendFile(path.join(distPath, 'index.html')));
  }

  app.listen(PORT, '0.0.0.0', () => console.log(`Server running on http://localhost:${PORT}`));
}

startServer();
