import { asyncRouter } from "../asyncRouter.js";
import type { NextFunction, Response } from "express";
import { z } from "zod";
import type { PoolClient } from "pg";
import { pool, query } from "../db/pool.js";
import { requireAuth, requirePermission } from "../middleware/auth.js";
import type { AuthedRequest } from "../types.js";

const router = asyncRouter();

router.use(requireAuth);

function canUseLimitedAccounting(req: AuthedRequest) {
  const permissions = req.user?.permissions ?? [];
  return permissions.includes("all") || permissions.includes("accounting:limited");
}

function requireLimitedAccounting(req: AuthedRequest, res: Response, next: NextFunction) {
  if (canUseLimitedAccounting(req)) return next();
  return res.status(403).json({ message: "Permisos insuficientes" });
}

const expenseTypeSchema = z.object({
  name: z.string().min(2, "El nombre debe tener minimo 2 caracteres."),
  color: z.string().default("#38bdf8"),
  description: z.string().optional().nullable()
});

function periodWhere(alias: string, period: string, column = "created_at") {
  const field = `${alias}.${column}`;
  const localNow = "NOW() AT TIME ZONE 'America/Bogota'";
  if (period === "day") {
    return `${field} >= (date_trunc('day', ${localNow}) AT TIME ZONE 'America/Bogota') AND ${field} < ((date_trunc('day', ${localNow}) + interval '1 day') AT TIME ZONE 'America/Bogota')`;
  }
  if (period === "week") {
    return `${field} >= (date_trunc('week', ${localNow}) AT TIME ZONE 'America/Bogota') AND ${field} < ((date_trunc('week', ${localNow}) + interval '1 week') AT TIME ZONE 'America/Bogota')`;
  }
  if (period === "month") {
    return `${field} >= (date_trunc('month', ${localNow}) AT TIME ZONE 'America/Bogota') AND ${field} < ((date_trunc('month', ${localNow}) + interval '1 month') AT TIME ZONE 'America/Bogota')`;
  }
  return "TRUE";
}

// ---------- Caja por turnos ----------
// Un turno de caja va desde el ultimo cierre (exclusivo) hasta el cierre actual
// (inclusivo). Asi cada peso pertenece exactamente a un cierre: no hay huecos
// entre dias ni ventas contadas dos veces, aunque el turno cruce la medianoche.

// Dia de negocio en Colombia: la jornada que termina en la madrugada cuenta
// como el dia anterior (corte a las 8am).
const BUSINESS_DATE = "((NOW() AT TIME ZONE 'America/Bogota') - interval '8 hours')::date";

type Queryable = { query: PoolClient["query"] };

async function lastClosedAt(db: Queryable = pool): Promise<string | null> {
  const result = await db.query<{ closed_at: string | null }>(
    "SELECT MAX(closed_at) AS closed_at FROM cash_registers WHERE closed_at IS NOT NULL"
  );
  return result.rows[0]?.closed_at ?? null;
}

// Turno abierto = fila sin cerrar creada despues del ultimo cierre (las filas
// viejas que quedaron sin cerrar con el modelo anterior se ignoran).
async function openRegister(db: Queryable, since: string | null) {
  const result = await db.query(
    `SELECT * FROM cash_registers
     WHERE closed_at IS NULL AND created_at > COALESCE($1::timestamptz, '-infinity'::timestamptz)
     ORDER BY created_at DESC LIMIT 1`,
    [since]
  );
  return result.rows[0] ?? null;
}

async function calculateCashSummary(db: Queryable, since: string | null, baseAmount: number) {
  const window = (column: string) =>
    `${column} > COALESCE($1::timestamptz, '-infinity'::timestamptz) AND ${column} <= NOW()`;
  const [totals, bySeller, expenses] = await Promise.all([
    db.query(
      `SELECT
        COALESCE((SELECT SUM(
          CASE
            WHEN payment_method = 'cash' THEN COALESCE(cash_received - change_amount, total)
            WHEN payment_method = 'flexible' THEN COALESCE(cash_received, 0) - COALESCE(change_amount, 0)
            ELSE 0
          END) FROM sales WHERE ${window("created_at")}), 0)::float AS cash_sales,
        COALESCE((SELECT SUM(
          CASE
            WHEN payment_method = 'transfer' THEN total
            WHEN payment_method = 'flexible' THEN COALESCE(transfer_received, 0)
            ELSE 0
          END) FROM sales WHERE ${window("created_at")}), 0)::float AS transfer_sales,
        COALESCE((SELECT SUM(total) FROM sales WHERE payment_method = 'credit' AND ${window("created_at")}), 0)::float AS credit_sales,
        (SELECT COUNT(*) FROM sales WHERE ${window("created_at")})::int AS sales_count,
        COALESCE((SELECT SUM(amount) FROM employee_credits
                  WHERE status = 'paid' AND COALESCE(payment_method, 'cash') = 'cash' AND ${window("paid_at")}), 0)::float AS paid_credits,
        COALESCE((SELECT SUM(amount) FROM employee_credits
                  WHERE status = 'paid' AND payment_method = 'transfer' AND ${window("paid_at")}), 0)::float AS paid_credits_transfer,
        COALESCE((SELECT SUM(amount) FROM expenses WHERE payment_source = 'cash' AND ${window("created_at")}), 0)::float AS expenses,
        COALESCE((SELECT SUM(amount) FROM expenses WHERE payment_source = 'transfer' AND ${window("created_at")}), 0)::float AS expenses_transfer,
        COALESCE((SELECT SUM(amount) FROM employee_credits WHERE status = 'pending'), 0)::float AS pending_credits`,
      [since]
    ),
    db.query(
      `SELECT COALESCE(u.name, 'Usuario eliminado') AS name, COUNT(*)::int AS sales_count,
              COALESCE(SUM(CASE WHEN s.payment_method = 'cash' THEN COALESCE(s.cash_received - s.change_amount, s.total)
                                WHEN s.payment_method = 'flexible' THEN COALESCE(s.cash_received, 0) - COALESCE(s.change_amount, 0)
                                ELSE 0 END), 0)::float AS cash,
              COALESCE(SUM(CASE WHEN s.payment_method = 'transfer' THEN s.total
                                WHEN s.payment_method = 'flexible' THEN COALESCE(s.transfer_received, 0)
                                ELSE 0 END), 0)::float AS transfer,
              COALESCE(SUM(CASE WHEN s.payment_method = 'credit' THEN s.total ELSE 0 END), 0)::float AS credit
       FROM sales s
       LEFT JOIN users u ON u.id = s.user_id
       WHERE ${window("s.created_at")}
       GROUP BY u.name
       ORDER BY SUM(s.total) DESC`,
      [since]
    ),
    db.query(
      `SELECT e.concept, e.amount::float AS amount, e.payment_source, e.created_at,
              COALESCE(et.name, e.category) AS type_name, COALESCE(u.name, 'Usuario eliminado') AS user_name
       FROM expenses e
       LEFT JOIN expense_types et ON et.id = e.type_id
       LEFT JOIN users u ON u.id = e.user_id
       WHERE ${window("e.created_at")}
       ORDER BY e.created_at`,
      [since]
    )
  ]);
  const row = totals.rows[0] as {
    cash_sales: number;
    transfer_sales: number;
    credit_sales: number;
    sales_count: number;
    paid_credits: number;
    paid_credits_transfer: number;
    expenses: number;
    expenses_transfer: number;
    pending_credits: number;
  };
  return {
    period_start: since,
    base_amount: baseAmount,
    ...row,
    expected_cash: baseAmount + row.cash_sales + row.paid_credits - row.expenses,
    by_seller: bySeller.rows,
    expense_list: expenses.rows
  };
}

async function currentCash(db: Queryable = pool) {
  const since = await lastClosedAt(db);
  const register = await openRegister(db, since);
  const summary = await calculateCashSummary(db, since, Number(register?.base_amount ?? 0));
  return { since, register, summary };
}

// "Guardar registros" existe en el Panel y en Contabilidad, cada uno con su propio
// historial de cierres (dashboard_closures.scope).
type ClosureScope = "panel" | "accounting";
const closureScopeSchema = z.enum(["panel", "accounting"]);
const lastClosureSql = (scope: ClosureScope) =>
  `COALESCE((SELECT MAX(closed_at) FROM dashboard_closures WHERE scope = '${scope}'), '-infinity'::timestamptz)`;

// Indicadores. Con un scope solo cuenta lo ocurrido despues del ultimo
// "Guardar registros" de esa vista, que es lo que la deja limpia tras cada cierre.
async function buildDashboard(period: string, sinceScope: ClosureScope | null, flowLimit: number) {
  const scoped = (alias: string, column = "created_at") =>
    sinceScope
      ? `(${periodWhere(alias, period, column)}) AND ${alias}.${column} > ${lastClosureSql(sinceScope)}`
      : periodWhere(alias, period, column);
  const salesPeriod = scoped("s");
  const expensesPeriod = scoped("expenses");
  const adjustmentsPeriod = scoped("cash_adjustments");
  // Los creditos cuentan como ingreso cuando se pagan (paid_at), no cuando se fian.
  const creditsPaidPeriod = scoped("ec", "paid_at");
  const registersPeriod = scoped("cr", "closed_at");
  const [totals, topProducts, lowStock, productivity, moneyFlow] = await Promise.all([
    query(`
      SELECT
        (
          COALESCE(SUM(CASE WHEN s.payment_method <> 'credit' THEN s.total ELSE 0 END), 0)
          + COALESCE((SELECT SUM(ec.amount) FROM employee_credits ec WHERE ec.status='paid' AND ${creditsPaidPeriod}), 0)
        )::float AS income,
        COALESCE((SELECT SUM(amount) FROM expenses WHERE ${expensesPeriod}), 0)::float AS expenses,
        (
          COALESCE((SELECT SUM(CASE WHEN type='surplus' THEN amount ELSE -amount END) FROM cash_adjustments WHERE ${adjustmentsPeriod}), 0)
          -- Faltantes (-) y sobrantes (+) detectados en los cierres de caja.
          + COALESCE((SELECT SUM(cr.discrepancy) FROM cash_registers cr WHERE cr.closed_at IS NOT NULL AND ${registersPeriod}), 0)
        )::float AS balance_adjustments,
        COUNT(s.id)::int AS sales_count
      FROM sales s
      WHERE ${salesPeriod}
    `),
    query(`
      SELECT p.name, COALESCE(SUM(si.quantity),0)::int AS quantity, COALESCE(SUM(si.total),0)::float AS total
      FROM sale_items si
      JOIN sales s ON s.id = si.sale_id
      JOIN products p ON p.id = si.product_id
      WHERE ${salesPeriod}
      GROUP BY p.name
      ORDER BY quantity DESC
      LIMIT 6
    `),
    query(`
      -- Agotados, bajo el minimo y los que se acercan (hasta 1,5 veces el minimo),
      -- del mas critico al menos critico segun su proporcion frente al minimo.
      SELECT id, name, stock, min_stock, image_url
      FROM products
      WHERE is_active = TRUE AND (stock <= 0 OR (min_stock > 0 AND stock <= CEIL(min_stock * 1.5)))
      ORDER BY (stock::float / GREATEST(min_stock, 1)) ASC, stock ASC
      LIMIT 12
    `),
    query(`
      SELECT u.id, u.name, COUNT(s.id)::int AS sales_count, COALESCE(SUM(s.total),0)::float AS total
      FROM users u
      LEFT JOIN sales s ON s.user_id = u.id
      LEFT JOIN dashboard_productivity_hidden dph ON dph.user_id = u.id
      WHERE dph.user_id IS NULL AND (${salesPeriod})
      GROUP BY u.id, u.name
      ORDER BY total DESC
      LIMIT 6
    `),
    query(`
      SELECT
        'Ingreso' AS type,
        s.total::float AS amount,
        created_at,
        CASE payment_method
          WHEN 'cash' THEN 'Efectivo'
          WHEN 'transfer' THEN 'Transferencia'
          WHEN 'flexible' THEN 'Flexible'
          WHEN 'credit' THEN 'Credito empleado'
          ELSE payment_method
        END AS label
      FROM sales s
      WHERE s.payment_method <> 'credit' AND ${salesPeriod}
      UNION ALL
      SELECT 'Ingreso' AS type, ec.amount::float AS amount, ec.paid_at AS created_at, 'Credito empleado pagado' AS label
      FROM employee_credits ec
      WHERE ec.status = 'paid' AND ec.paid_at IS NOT NULL AND ${scoped("ec", "paid_at")}
      UNION ALL
      SELECT 'Egreso' AS type, e.amount::float AS amount, e.created_at, COALESCE(et.name, e.category) AS label
      FROM expenses e
      LEFT JOIN expense_types et ON et.id = e.type_id
      WHERE ${scoped("e")}
      UNION ALL
      SELECT 'Ajuste' AS type, amount::float AS amount, created_at, type AS label FROM cash_adjustments ca
      WHERE ${scoped("ca")}
      UNION ALL
      SELECT 'Ajuste' AS type, cr.discrepancy::float AS amount, cr.closed_at AS created_at,
             CASE WHEN cr.discrepancy < 0 THEN 'Faltante en cierre de caja' ELSE 'Sobrante en cierre de caja' END AS label
      FROM cash_registers cr
      WHERE cr.closed_at IS NOT NULL AND cr.discrepancy <> 0 AND ${registersPeriod}
      ORDER BY created_at DESC
      LIMIT ${Math.max(1, Math.floor(flowLimit))}
    `)
  ]);

  return {
    totals: totals.rows[0],
    topProducts: topProducts.rows,
    lowStock: lowStock.rows,
    productivity: productivity.rows,
    moneyFlow: moneyFlow.rows
  };
}

router.get("/dashboard", requireLimitedAccounting, async (req, res) => {
  const period = String(req.query.period ?? "all");
  // scope=panel|accounting: la vista solo muestra lo que va desde su ultimo cierre de registros.
  const scopeParsed = closureScopeSchema.safeParse(req.query.scope);
  const scope = scopeParsed.success ? scopeParsed.data : null;
  const [data, lastClosure] = await Promise.all([
    buildDashboard(period, scope, 30),
    scope
      ? query(
          `SELECT dc.closed_at, u.name AS closed_by_name
           FROM dashboard_closures dc
           LEFT JOIN users u ON u.id = dc.closed_by
           WHERE dc.scope = $1
           ORDER BY dc.closed_at DESC
           LIMIT 1`,
          [scope]
        )
      : Promise.resolve({ rows: [] as Array<Record<string, unknown>> })
  ]);
  return res.json({ ...data, lastClosure: lastClosure.rows[0] ?? null });
});

// Creditos para la foto de Contabilidad: todos los pendientes y los pagados desde el cierre anterior.
async function creditsSince(scope: ClosureScope) {
  const result = await query(`
    SELECT ec.id, ec.amount::float AS amount, ec.status, ec.created_at, ec.paid_at, ec.payment_method,
           u.name AS user_name
    FROM employee_credits ec
    JOIN users u ON u.id = ec.user_id
    WHERE ec.status = 'pending' OR ec.paid_at > ${lastClosureSql(scope)}
    ORDER BY ec.created_at DESC
  `);
  return result.rows;
}

// "Guardar registros": guarda la foto de la vista (Panel o Contabilidad) desde su
// cierre anterior hasta ahora; despues de esto esa vista arranca en cero.
router.post("/closures", requirePermission("all"), async (req: AuthedRequest, res) => {
  const scopeParsed = closureScopeSchema.safeParse(req.body?.scope ?? "panel");
  if (!scopeParsed.success) return res.status(400).json({ message: "Vista de registros no valida." });
  const scope = scopeParsed.data;
  try {
    const previous = await query<{ closed_at: string }>(
      "SELECT MAX(closed_at) AS closed_at FROM dashboard_closures WHERE scope = $1",
      [scope]
    );
    const dashboard = await buildDashboard("all", scope, 1000);
    const summary = scope === "accounting" ? { ...dashboard, credits: await creditsSince(scope) } : dashboard;
    const result = await query(
      `INSERT INTO dashboard_closures (period_start, closed_by, summary, scope)
       VALUES ($1, $2, $3, $4)
       RETURNING id, period_start, closed_at, scope`,
      [previous.rows[0]?.closed_at ?? null, req.user?.id, JSON.stringify(summary), scope]
    );
    return res.status(201).json(result.rows[0]);
  } catch {
    return res.status(500).json({ message: "No se pudieron guardar los registros por un error interno." });
  }
});

router.get("/closures", requirePermission("all"), async (_req, res) => {
  const result = await query(`
    SELECT dc.id, dc.period_start, dc.closed_at, dc.summary, dc.scope, u.name AS closed_by_name
    FROM dashboard_closures dc
    LEFT JOIN users u ON u.id = dc.closed_by
    ORDER BY dc.closed_at DESC
    LIMIT 100
  `);
  return res.json(result.rows);
});

// Historial de ventas por usuario: cada venta con sus productos, precios y hora.
router.get("/sales-history", requirePermission("all"), async (req, res) => {
  const period = String(req.query.period ?? "all");
  const userId = String(req.query.user_id ?? "");
  const params: unknown[] = [];
  let userFilter = "";
  if (userId) {
    if (!z.string().uuid().safeParse(userId).success) {
      return res.status(400).json({ message: "Usuario no valido." });
    }
    params.push(userId);
    userFilter = `AND s.user_id = $${params.length}`;
  }
  const result = await query(
    `SELECT s.id, s.created_at, s.total::float AS total, s.payment_method,
            s.user_id, COALESCE(u.name, 'Usuario eliminado') AS user_name,
            COALESCE(
              json_agg(
                json_build_object(
                  'product_name', COALESCE(p.name, 'Producto eliminado'),
                  'quantity', si.quantity,
                  'unit_price', si.unit_price::float,
                  'total', si.total::float
                ) ORDER BY p.name
              ) FILTER (WHERE si.id IS NOT NULL),
              '[]'
            ) AS items
     FROM sales s
     LEFT JOIN users u ON u.id = s.user_id
     LEFT JOIN sale_items si ON si.sale_id = s.id
     LEFT JOIN products p ON p.id = si.product_id
     WHERE ${periodWhere("s", period)} ${userFilter}
     GROUP BY s.id, u.name
     ORDER BY s.created_at DESC
     LIMIT 300`,
    params
  );
  return res.json(result.rows);
});

router.get("/cash-register/today", requireLimitedAccounting, async (req: AuthedRequest, res) => {
  const isAdmin = req.user?.permissions?.includes("all") ?? false;
  const { since, register, summary } = await currentCash();
  const last = await query(
    `SELECT cr.closed_at, cr.discrepancy::float AS discrepancy, cr.closing_amount::float AS closing_amount,
            COALESCE(cr.review_status, 'pending') AS review_status, u.name AS closed_by_name
     FROM cash_registers cr
     LEFT JOIN users u ON u.id = COALESCE(cr.closed_by, cr.user_id)
     WHERE cr.closed_at IS NOT NULL
     ORDER BY cr.closed_at DESC LIMIT 1`
  );
  if (isAdmin) return res.json({ register, summary, period_start: since, lastClosing: last.rows[0] ?? null });
  // El empleado ve el efectivo que debe haber en caja, pero no el detalle por
  // vendedor, los egresos de otros, ni los creditos pendientes de los demas.
  const { by_seller: _sellers, expense_list: _list, pending_credits: _pending, ...visible } = summary;
  const ownPending = await query<{ total: number }>(
    "SELECT COALESCE(SUM(amount), 0)::float AS total FROM employee_credits WHERE status = 'pending' AND user_id = $1",
    [req.user?.id]
  );
  const lastClosing = last.rows[0]
    ? { closed_at: last.rows[0].closed_at, closed_by_name: last.rows[0].closed_by_name, review_status: last.rows[0].review_status }
    : null;
  return res.json({
    register: register ? { id: register.id, base_amount: register.base_amount, opened_at: register.opened_at } : null,
    summary: { ...visible, pending_credits: ownPending.rows[0]?.total ?? 0, by_seller: [], expense_list: [] },
    period_start: since,
    lastClosing
  });
});

// Validacion del administrador: el cierre pasa al historial de cierres validados.
router.post("/cash-register/closings/:id/validate", requirePermission("all"), async (req: AuthedRequest, res) => {
  if (!z.string().uuid().safeParse(req.params.id).success) {
    return res.status(404).json({ message: "El cierre no existe." });
  }
  const parsed = z.object({ notes: z.string().trim().max(500).optional().nullable() }).safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ message: "Las observaciones no pueden superar 500 caracteres." });
  const result = await query(
    `UPDATE cash_registers
     SET review_status='validated', validated_by=$2, validated_at=NOW(), validation_notes=$3, updated_at=NOW()
     WHERE id=$1 AND closed_at IS NOT NULL AND COALESCE(review_status, 'pending') = 'pending'
     RETURNING id`,
    [req.params.id, req.user?.id, parsed.data.notes || null]
  );
  if (!result.rows[0]) return res.status(404).json({ message: "El cierre no existe o ya fue validado." });
  return res.status(204).send();
});

// Base de caja del turno en curso (solo admin). Si no hay turno abierto, lo abre.
router.post("/cash-register/base", requirePermission("all"), async (req: AuthedRequest, res) => {
  const parsed = z.object({ base_amount: z.coerce.number().nonnegative() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Ingresa una base de caja valida." });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('pola_cash_register'))");
    const since = await lastClosedAt(client);
    const open = await openRegister(client, since);
    const result = open
      ? await client.query(
          `UPDATE cash_registers SET base_amount=$1, user_id=$2, updated_at=NOW() WHERE id=$3 RETURNING *`,
          [parsed.data.base_amount, req.user?.id, open.id]
        )
      : await client.query(
          `INSERT INTO cash_registers (business_date, base_amount, user_id, opened_at, opened_by, period_start)
           VALUES (${BUSINESS_DATE}, $1, $2, NOW(), $2, $3)
           RETURNING *`,
          [parsed.data.base_amount, req.user?.id, since]
        );
    await client.query("COMMIT");
    return res.status(201).json(result.rows[0]);
  } catch {
    await client.query("ROLLBACK");
    return res.status(500).json({ message: "No se pudo guardar la base de caja por un error interno." });
  } finally {
    client.release();
  }
});

// Cierre de caja: guarda una foto completa del turno y deja el siguiente turno en cero.
// Un cierre no se puede editar ni repetir sobre el mismo periodo.
router.post("/cash-register/close", requireLimitedAccounting, async (req: AuthedRequest, res) => {
  const parsed = z
    .object({
      closing_amount: z.coerce.number().nonnegative(),
      notes: z.string().trim().max(500).optional().nullable()
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Ingresa el efectivo contado en caja." });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Un solo cierre a la vez, y mientras se calcula no entran ventas, egresos ni
    // pagos de credito a medio registrar: todo lo anterior queda en este cierre y
    // lo posterior en el siguiente.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('pola_cash_register'))");
    await client.query("LOCK TABLE sales, expenses, employee_credits IN SHARE MODE");
    const { since, register, summary } = await currentCash(client);
    const discrepancy = parsed.data.closing_amount - summary.expected_cash;
    const snapshot = JSON.stringify({
      ...summary,
      closing_amount: parsed.data.closing_amount,
      discrepancy,
      notes: parsed.data.notes || null
    });
    const values = [
      summary.base_amount,
      parsed.data.closing_amount,
      summary.expected_cash,
      discrepancy,
      req.user?.id,
      since,
      snapshot
    ];
    const result = register
      ? await client.query(
          `UPDATE cash_registers SET
             closing_amount=$1, expected_cash=$2, discrepancy=$3, closed_at=NOW(), closed_by=$4,
             period_start=$5, summary=$6, user_id=$4, updated_at=NOW()
           WHERE id=$7 RETURNING *`,
          [...values.slice(1), register.id]
        )
      : await client.query(
          `INSERT INTO cash_registers
             (business_date, base_amount, closing_amount, expected_cash, discrepancy, closed_at, closed_by,
              user_id, opened_at, period_start, summary)
           VALUES (${BUSINESS_DATE}, $1, $2, $3, $4, NOW(), $5, $5, $6, $6, $7)
           RETURNING *`,
          values
        );
    // El cierre de un empleado queda pendiente hasta que un administrador lo valide;
    // si cierra un administrador, queda validado por el mismo.
    const isAdmin = req.user?.permissions?.includes("all") ?? false;
    await client.query(
      `UPDATE cash_registers
       SET review_status=$2,
           validated_by = CASE WHEN $2 = 'validated' THEN $3::uuid END,
           validated_at = CASE WHEN $2 = 'validated' THEN NOW() END
       WHERE id=$1`,
      [result.rows[0].id, isAdmin ? "validated" : "pending", req.user?.id]
    );
    await client.query("COMMIT");
    if (!isAdmin) {
      return res.json({
        register: { id: result.rows[0].id, closed_at: result.rows[0].closed_at },
        summary: { expected_cash: summary.expected_cash, discrepancy },
        review_status: "pending"
      });
    }
    return res.json({ register: result.rows[0], summary: { ...summary, discrepancy }, review_status: "validated" });
  } catch {
    await client.query("ROLLBACK");
    return res.status(500).json({ message: "No se pudo cerrar la caja por un error interno." });
  } finally {
    client.release();
  }
});

// Historial de cierres de caja (solo admin).
router.get("/cash-register/closings", requirePermission("all"), async (_req, res) => {
  const result = await query(`
    SELECT cr.id, cr.business_date, cr.period_start, cr.closed_at,
           cr.base_amount::float AS base_amount, cr.closing_amount::float AS closing_amount,
           cr.expected_cash::float AS expected_cash, cr.discrepancy::float AS discrepancy,
           cr.summary, closer.name AS closed_by_name, opener.name AS opened_by_name,
           COALESCE(cr.review_status, 'pending') AS review_status, cr.validated_at, cr.validation_notes,
           validator.name AS validated_by_name
    FROM cash_registers cr
    LEFT JOIN users closer ON closer.id = COALESCE(cr.closed_by, cr.user_id)
    LEFT JOIN users opener ON opener.id = cr.opened_by
    LEFT JOIN users validator ON validator.id = cr.validated_by
    WHERE cr.closed_at IS NOT NULL
    ORDER BY (COALESCE(cr.review_status, 'pending') = 'pending') DESC, cr.closed_at DESC
    LIMIT 200
  `);
  return res.json(result.rows);
});

router.delete("/productivity/:userId", requirePermission("all"), async (req, res) => {
  try {
    const exists = await query("SELECT id FROM users WHERE id=$1", [req.params.userId]);
    if (!exists.rows[0]) {
      return res.status(404).json({ message: "No se pudo eliminar: el usuario de productividad no existe." });
    }
    await query(
      `INSERT INTO dashboard_productivity_hidden (user_id)
       VALUES ($1)
       ON CONFLICT (user_id) DO NOTHING`,
      [req.params.userId]
    );
    return res.status(204).send();
  } catch {
    return res.status(500).json({ message: "No se pudo eliminar el dato de productividad por un error interno." });
  }
});

// El administrador ve los creditos de todos; cada empleado solo los suyos.
router.get("/employee-credits", requireLimitedAccounting, async (req: AuthedRequest, res) => {
  const period = String(req.query.period ?? "all");
  const isAdmin = req.user?.permissions?.includes("all") ?? false;
  // scope=accounting: tras "Guardar registros" se ocultan los creditos ya pagados
  // antes del cierre; los pendientes siempre se muestran.
  const sinceClosure =
    req.query.scope === "accounting"
      ? `AND (ec.status = 'pending' OR ec.paid_at > ${lastClosureSql("accounting")})`
      : "";
  const result = await query(
    `SELECT ec.*, u.name AS user_name, paid.name AS paid_by_name
     FROM employee_credits ec
     JOIN users u ON u.id = ec.user_id
     LEFT JOIN users paid ON paid.id = ec.paid_by
     WHERE ${periodWhere("ec", period)} AND ($1::boolean OR ec.user_id = $2) ${sinceClosure}
     ORDER BY ec.created_at DESC
     LIMIT 100`,
    [isAdmin, req.user?.id]
  );
  return res.json(result.rows);
});

router.post("/employee-credits/:id/pay", requirePermission("all"), async (req: AuthedRequest, res) => {
  // Solo los pagos en efectivo entran a la caja; por defecto se asume efectivo.
  const parsed = z.object({ payment_method: z.enum(["cash", "transfer"]).default("cash") }).safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ message: "Selecciona como se pago el credito." });
  const result = await query(
    `UPDATE employee_credits
     SET status='paid', paid_at=NOW(), paid_by=$1, payment_method=$3
     WHERE id=$2 AND status='pending'
     RETURNING *`,
    [req.user?.id, req.params.id, parsed.data.payment_method]
  );
  if (!result.rows[0]) {
    return res.status(404).json({ message: "No se pudo marcar paz y salvo: el credito no existe o ya fue pagado." });
  }
  return res.json(result.rows[0]);
});

router.get("/expenses", requirePermission("all"), async (_req, res) => {
  const result = await query(`
    SELECT e.*, COALESCE(et.name, e.category) AS type_name, et.color AS type_color
    FROM expenses e
    LEFT JOIN expense_types et ON et.id = e.type_id
    ORDER BY e.created_at DESC
    LIMIT 100
  `);
  return res.json(result.rows);
});

router.get("/expense-types", requireLimitedAccounting, async (_req, res) => {
  const result = await query(`
    SELECT et.*, COUNT(e.id)::int AS expenses_count
    FROM expense_types et
    LEFT JOIN expenses e ON e.type_id = et.id
    GROUP BY et.id
    ORDER BY et.name ASC
  `);
  return res.json(result.rows);
});

router.post("/expense-types", requireLimitedAccounting, async (req, res) => {
  const parsed = expenseTypeSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      message: "No se pudo crear el tipo de egreso.",
      fields: parsed.error.issues.map((issue) => issue.message)
    });
  }
  try {
    const result = await query(
      `INSERT INTO expense_types (name, color, description)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [parsed.data.name.trim(), parsed.data.color, parsed.data.description ?? null]
    );
    return res.status(201).json(result.rows[0]);
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      return res.status(409).json({ message: "No se pudo crear el tipo de egreso: ya existe uno con ese nombre." });
    }
    return res.status(500).json({ message: "No se pudo crear el tipo de egreso por un error interno." });
  }
});

router.delete("/expense-types/:id", requirePermission("all"), async (req, res) => {
  try {
    const result = await query("DELETE FROM expense_types WHERE id=$1 RETURNING id", [req.params.id]);
    if (!result.rows[0]) {
      return res.status(404).json({ message: "No se pudo eliminar: el tipo de egreso no existe." });
    }
    return res.status(204).send();
  } catch {
    return res.status(500).json({ message: "No se pudo eliminar el tipo de egreso por un error interno." });
  }
});

router.post("/expenses", requireLimitedAccounting, async (req: AuthedRequest, res) => {
  const parsed = z
    .object({
      concept: z.string().min(2, "El concepto debe tener minimo 2 caracteres."),
      amount: z.coerce.number().nonnegative(),
      type_id: z.string().uuid("Selecciona un tipo de egreso valido."),
      category: z.string().optional(),
      payment_source: z.enum(["cash", "transfer"], { errorMap: () => ({ message: "Indica si el egreso se pago con efectivo de caja o por transferencia." }) }).default("cash")
    })
    .safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      message: "No se pudo guardar el egreso.",
      fields: parsed.error.issues.map((issue) => issue.message)
    });
  }
  if (parsed.data.amount <= 0) {
    return res.status(400).json({ message: "No se pudo guardar el egreso: el valor debe ser mayor a 0." });
  }
  try {
    const expenseType = await query<{ name: string }>("SELECT name FROM expense_types WHERE id=$1", [parsed.data.type_id]);
    if (!expenseType.rows[0]) {
      return res.status(400).json({ message: "No se pudo guardar el egreso: el tipo seleccionado no existe." });
    }
    const result = await query(
      `INSERT INTO expenses (concept, amount, category, type_id, user_id, payment_source)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [
        parsed.data.concept.trim(),
        parsed.data.amount,
        expenseType.rows[0].name,
        parsed.data.type_id,
        req.user?.id,
        parsed.data.payment_source
      ]
    );
    return res.status(201).json(result.rows[0]);
  } catch {
    return res.status(500).json({ message: "No se pudo guardar el egreso por un error interno." });
  }
});

router.post("/adjustments", requirePermission("all"), async (req: AuthedRequest, res) => {
  const parsed = z
    .object({
      type: z.enum(["surplus", "shortage", "correction"]),
      amount: z.coerce.number(),
      reason: z.string().min(3)
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json(parsed.error);
  const result = await query(
    `INSERT INTO cash_adjustments (type, amount, reason, user_id)
     VALUES ($1,$2,$3,$4) RETURNING *`,
    [parsed.data.type, parsed.data.amount, parsed.data.reason, req.user?.id]
  );
  return res.status(201).json(result.rows[0]);
});

export default router;
