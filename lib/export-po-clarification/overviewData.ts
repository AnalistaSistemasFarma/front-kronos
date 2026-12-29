import 'server-only';
import type { ConnectionPool } from 'mssql';
import { sql, withMssqlPool } from '../mssqlPool';
import { checkAdminPrivileges } from '../access-control';
import { parseTableConfig, parseTableValue } from '../requests-general/tableField';
import { formatCell } from '../workflow-doc/fields';
import {
  CLARIFICATION_PROCESS_NAME,
  ITEM_COLUMN_KEY,
  PRODUCTS_FIELD,
  TASK_CANCELLED,
  TASK_RESOLVED,
  fieldArea,
  itemKey,
  taskArea,
} from './constants';
import { listClarifications, type TaskState } from './data';
import {
  displayDay,
  normalize,
  parseDay,
  parseQuantity,
  type Overview,
  type OverviewRow,
  type OverviewTask,
  type ProductLine,
} from './analytics';

/**
 * The new views (workspace, PDF, forecast, customer master) turn on where their SQL scripts were run:
 * 2026-12-28-export-forecast-*.sql and 2026-12-28-export-clarification-automation-*.sql. Until then the
 * module keeps the previous view, so merging does not change production by itself (2026-12-29).
 */
export async function isClarificationWorkspaceInstalled(pool: ConnectionPool): Promise<boolean> {
  const r = await pool.request().query<{ ok: number }>(`
    SELECT CASE WHEN OBJECT_ID(N'dbo.export_forecast_tender', N'U') IS NOT NULL
                 AND OBJECT_ID(N'dbo.export_customer_product', N'U') IS NOT NULL THEN 1 ELSE 0 END AS ok`);
  return r.recordset[0]?.ok === 1;
}

export interface ClarificationViewer {
  userId: string | null;
  email: string;
  canEditForecast: boolean;
  createUrl: string | null;
}

export async function getClarificationViewer(pool: ConnectionPool, email: string): Promise<ClarificationViewer> {
  const user = (
    await pool
      .request()
      .input('email', sql.NVarChar(255), email.trim())
      .query<{ id: string }>(`SELECT TOP 1 id FROM [user] WHERE LOWER(LTRIM(RTRIM(email))) = LOWER(@email) AND isActive = 1`)
  ).recordset[0];
  const admin = await checkAdminPrivileges(email);
  const workflow = (
    await pool
      .request()
      .input('processName', sql.NVarChar, CLARIFICATION_PROCESS_NAME)
      .input('userId', sql.NVarChar(255), user?.id ?? '')
      .query<{ id: number; company_id: number | null; allowed: number; commercial: number }>(`
        SELECT TOP 1 pc.id, cc.id_company,
          CASE WHEN EXISTS (
            SELECT 1 FROM user_process_category_request_general up
            WHERE up.id_process_category = pc.id AND up.id_user = @userId
          ) OR EXISTS (
            SELECT 1 FROM user_category_request_general uc
            WHERE uc.id_category = pc.id_category_request AND uc.id_user = @userId
          ) THEN 1 ELSE 0 END AS allowed,
          CASE WHEN pc.assigned = @userId OR EXISTS (
            SELECT 1 FROM task_process_category t
            INNER JOIN user_task_request_general ut ON ut.id_task = t.id
            WHERE t.id_process_category = pc.id AND t.active = 1 AND t.closes_request = 1 AND ut.id_user = @userId
          ) THEN 1 ELSE 0 END AS commercial
        FROM process_category pc
        LEFT JOIN company_category_request cc ON cc.id_category_request = pc.id_category_request
        WHERE pc.process = @processName AND pc.active = 1
        ORDER BY pc.id,
          CASE WHEN EXISTS (
            SELECT 1 FROM company_user cu WHERE cu.id_company = cc.id_company AND cu.id_user = @userId
          ) THEN 0 ELSE 1 END, cc.id_company`)
  ).recordset[0];

  const canCreate = Boolean(user && workflow && (admin || workflow.allowed || workflow.commercial));
  let createUrl: string | null = null;
  if (canCreate && workflow) {
    const q = new URLSearchParams({ linkedProcess: String(workflow.id) });
    if (workflow.company_id != null) q.set('company', String(workflow.company_id));
    createUrl = `/process/request-general/create-request?${q.toString()}`;
  }
  return {
    userId: user?.id ?? null,
    email,
    canEditForecast: Boolean(user && (admin || workflow?.allowed || workflow?.commercial)),
    createUrl,
  };
}

function cellText(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return String(o.label ?? o.name ?? o.ItemName ?? o.ItemCode ?? o.code ?? o.value ?? '').trim();
  }
  return String(value).trim();
}

const iso = (d: Date | null | undefined) => (d ? new Date(d).toISOString() : null);

interface TaskDb {
  id_request_general: number;
  id: number;
  task: string;
  id_status: number;
  start_date: Date | null;
  date_resolution: Date | null;
}

interface AssigneeDb {
  task_id: number;
  user_id: string;
  name: string | null;
}

export async function getClarificationOverview(email: string): Promise<Overview> {
  const enabled = await withMssqlPool(isClarificationWorkspaceInstalled);
  const empty: Overview = { enabled: false, rows: [], truncated: false, createUrl: null, canEditForecast: false, workflow: [] };
  if (!enabled) return empty;

  const list = await listClarifications();
  return withMssqlPool(async (pool) => {
    const viewer = await getClarificationViewer(pool, email);
    const workflowRows = (
      await pool
        .request()
        .input('processName', sql.NVarChar, CLARIFICATION_PROCESS_NAME)
        .query<{ id: number; task: string; conditional: number; assignee: string | null }>(`
          SELECT t.id, t.task,
            CASE WHEN EXISTS (SELECT 1 FROM task_condition_option c WHERE c.id_task = t.id) THEN 1 ELSE 0 END AS conditional,
            u.name AS assignee
          FROM task_process_category t
          INNER JOIN process_category pc ON pc.id = t.id_process_category
          LEFT JOIN user_task_request_general ut ON ut.id_task = t.id
          LEFT JOIN [user] u ON u.id = ut.id_user
          WHERE pc.process = @processName AND pc.active = 1 AND t.active = 1
          ORDER BY pc.id, t.display_order, t.id, u.name`)
    ).recordset;
    const workflowMap = new Map<number, Overview['workflow'][number]>();
    for (const w of workflowRows) {
      const prev = workflowMap.get(w.id);
      if (prev) {
        if (w.assignee) prev.assignees = [prev.assignees, w.assignee.trim()].filter(Boolean).join(', ');
      } else {
        workflowMap.set(w.id, {
          task: w.task,
          area: taskArea(w.task),
          assignees: w.assignee?.trim() ?? '',
          conditional: Boolean(w.conditional),
        });
      }
    }
    const base = {
      enabled: true,
      truncated: list.truncated,
      createUrl: viewer.createUrl,
      canEditForecast: viewer.canEditForecast,
      workflow: [...workflowMap.values()],
    };
    if (!list.rows.length) return { ...base, rows: [] };

    const ids = JSON.stringify(list.rows.map((r) => r.id));
    const request = () => pool.request().input('ids', sql.NVarChar(sql.MAX), ids);
    const meta = (
      await request().query<{ id: number; status_req: number; id_company: number | null; id_requester: string | null; date_resolution: Date | null }>(`
        SELECT id, status_req, id_company, id_requester, date_resolution
        FROM requests_general
        WHERE id IN (SELECT CAST(value AS INT) FROM OPENJSON(@ids))`)
    ).recordset;
    const values = (
      await request().query<{
        id_request_general: number;
        field_label: string;
        field_type: string;
        config_json: string | null;
        value_text: string | null;
        option_label: string | null;
      }>(`
        SELECT rfv.id_request_general, pff.field_label, pff.field_type, pff.config_json, rfv.value_text, opt.option_label
        FROM request_form_value rfv
        INNER JOIN process_form_field pff ON pff.id = rfv.id_form_field
        LEFT JOIN process_form_field_option opt ON opt.id = rfv.id_option
        WHERE rfv.id_request_general IN (SELECT CAST(value AS INT) FROM OPENJSON(@ids))
        ORDER BY pff.display_order, pff.id`)
    ).recordset;
    const tasks = (
      await request().query<TaskDb>(`
        SELECT trg.id_request_general, trg.id, tpc.task, trg.id_status, trg.start_date, trg.date_resolution
        FROM task_request_general trg
        INNER JOIN task_process_category tpc ON tpc.id = trg.id_task
        WHERE trg.id_request_general IN (SELECT CAST(value AS INT) FROM OPENJSON(@ids))
        ORDER BY trg.id_request_general, trg.id`)
    ).recordset;
    const assignees = (
      await request().query<AssigneeDb>(`
        SELECT trg.id AS task_id, u.id AS user_id, u.name
        FROM task_request_general trg
        INNER JOIN [user] u ON u.id = trg.id_assigned
        WHERE trg.id_request_general IN (SELECT CAST(value AS INT) FROM OPENJSON(@ids))
        UNION
        SELECT trg.id, u.id, u.name
        FROM task_request_general trg
        INNER JOIN user_task_request_general ut ON ut.id_task = trg.id_task
        INNER JOIN [user] u ON u.id = ut.id_user
        WHERE trg.id_assigned IS NULL
          AND trg.id_request_general IN (SELECT CAST(value AS INT) FROM OPENJSON(@ids))
        UNION
        SELECT trg.id, u.id, u.name
        FROM task_request_general trg
        INNER JOIN task_process_category tpc ON tpc.id = trg.id_task
        INNER JOIN user_types_authorization uta ON uta.type_authorization = tpc.type_authorization
        INNER JOIN [user] u ON u.id = uta.id_user
        WHERE trg.id_assigned IS NULL AND tpc.is_authorization = 1
          AND NOT EXISTS (SELECT 1 FROM user_task_request_general ut WHERE ut.id_task = trg.id_task)
          AND trg.id_request_general IN (SELECT CAST(value AS INT) FROM OPENJSON(@ids))`)
    ).recordset;

    const metaBy = new Map(meta.map((m) => [m.id, m]));
    const group = <T, K>(items: T[], key: (item: T) => K) => {
      const m = new Map<K, T[]>();
      for (const item of items) {
        const k = key(item);
        const arr = m.get(k);
        if (arr) arr.push(item);
        else m.set(k, [item]);
      }
      return m;
    };
    const valuesBy = group(values, (v) => v.id_request_general);
    const tasksBy = group(tasks, (t) => t.id_request_general);
    const assigneesBy = group(assignees, (a) => a.task_id);

    const rows: OverviewRow[] = list.rows.map((r) => {
      const m = metaBy.get(r.id);
      const vals = valuesBy.get(r.id) ?? [];
      const productValue = vals.find((v) => v.field_label === PRODUCTS_FIELD && v.field_type === 'table');
      const products: ProductLine[] = parseTableValue(productValue?.value_text).rows.map((p) => ({
        itemCode: itemKey(p[ITEM_COLUMN_KEY]),
        item: cellText(p[ITEM_COLUMN_KEY]),
        quantity: parseQuantity(p.cantidad),
        presentation: cellText(p.presentacion),
        saleType: cellText(p['tipo_venta']),
        tender: cellText(p.licitacion),
        labelMarking: cellText(p['marcacion_etiqueta']),
        cartonMarking: cellText(p['marcacion_plegadiza']),
        markingText: cellText(p['texto_marcacion']),
        minShelfLife: cellText(p['vida_util_minima']),
        holder: cellText(p.titular),
        requirements: cellText(p.requisitos),
        samples: cellText(p.muestras),
        areaValues: [],
      }));

      const extraAlerts: string[] = [];
      const ship = parseDay(r.shipDate);
      const acceptance = vals.find((v) => v.field_label.startsWith('[Comercial exterior]') && v.field_type === 'select');
      const accepted = normalize(acceptance?.option_label ?? acceptance?.value_text) === 'si';

      for (const v of vals) {
        const parsed = fieldArea(v.field_label);
        if (v === productValue || !parsed.area) continue;
        if (v.field_type !== 'table') continue;
        const columns = parseTableConfig(v.config_json).columns;
        let unmatched = 0;
        for (const areaRow of parseTableValue(v.value_text).rows) {
          const key = itemKey(areaRow[ITEM_COLUMN_KEY]);
          const matches = products.filter((p) => key && p.itemCode === key);
          if (!matches.length) {
            unmatched++;
            continue;
          }
          for (const p of matches) {
            for (const c of columns) {
              if (c.key === ITEM_COLUMN_KEY) continue;
              const value = formatCell(c, areaRow[c.key]);
              if (value) p.areaValues.push({ area: parsed.area, label: c.label, value });
            }
          }
          for (const c of columns) {
            if (c.type === 'date' && ship && (c.key === 'fecha_entrega' || c.key === 'fecha_calidad')) {
              const day = parseDay(cellText(areaRow[c.key]));
              if (day && day > ship) {
                extraAlerts.push(`${key}: ${c.label.toLowerCase()} (${displayDay(day)}) es posterior al despacho (${displayDay(ship)}).`);
              }
            }
            if (c.key === 'aprueba_marcacion' && !accepted) {
              const answer = normalize(cellText(areaRow[c.key]));
              if (['no', 'false', '0'].includes(answer)) {
                extraAlerts.push(`${key}: Planta propone cambiar la marcación y falta la aceptación de Comercial exterior.`);
              }
            }
          }
        }
        if (unmatched) {
          extraAlerts.push(`${parsed.area}: ${unmatched} fila(s) con un artículo que no está en la orden.`);
        }
      }

      let currentSeen = false;
      let previousEnd = r.createdAt;
      const taskList: OverviewTask[] = (tasksBy.get(r.id) ?? []).map((t) => {
        let state: TaskState;
        if (t.id_status === TASK_RESOLVED) state = 'done';
        else if (t.id_status === TASK_CANCELLED) state = 'cancelled';
        else state = currentSeen ? 'pending' : 'in_progress';
        if (state === 'in_progress') currentSeen = true;
        const people = assigneesBy.get(t.id) ?? [];
        const startedAt = iso(t.start_date) ?? previousEnd;
        if (t.date_resolution) previousEnd = iso(t.date_resolution);
        return {
          id: t.id,
          area: taskArea(t.task),
          task: t.task,
          state,
          assignee: people.map((p) => p.name?.trim()).filter(Boolean).join(', ') || null,
          mine: Boolean(viewer.userId && people.some((p) => p.user_id === viewer.userId)),
          startedAt,
          resolvedAt: iso(t.date_resolution),
        };
      });
      const createdByMe = Boolean(viewer.userId && m?.id_requester === viewer.userId);
      return {
        ...r,
        statusCode: Number(m?.status_req ?? 0),
        companyId: m?.id_company ?? null,
        createdByMe,
        pendingForMe: r.open && taskList.some((t) => t.state === 'in_progress' && t.mine),
        participates: createdByMe || taskList.some((t) => t.mine),
        closedAt: iso(m?.date_resolution),
        products,
        tasks: taskList,
        extraAlerts: [...new Set(extraAlerts)],
      };
    });
    return { ...base, rows };
  });
}
