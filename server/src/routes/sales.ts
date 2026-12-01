import { asyncRouter } from "../asyncRouter.js";
import type { Response } from "express";
import type { PoolClient } from "pg";
import { z } from "zod";
import { pool } from "../db/pool.js";
import { requireAuth, requirePermission } from "../middleware/auth.js";
import type { AuthedRequest } from "../types.js";

const router = asyncRouter();

const saleSchema = z.object({
  customer_name: z.string().optional().nullable(),
  discount: z.coerce.number().default(0),
  adjustment: z.coerce.number().default(0),
  payment_method: z.enum(["cash", "transfer", "flexible", "credit"]).default("cash"),
  cash_received: z.coerce.number().optional().nullable(),
  transfer_received: z.coerce.number().optional().nullable(),
  note: z.string().optional().nullable(),
  items: z
    .array(
      z.object({
        product_id: z.string().uuid(),
        quantity: z.coerce.number().int().positive()
      })
    )
    .min(1)
});

router.use(requireAuth);

function periodWhere(period: string) {
  const localNow = "NOW() AT TIME ZONE 'America/Bogota'";
  if (period === "day") {
    return `s.created_at >= (date_trunc('day', ${localNow}) AT TIME ZONE 'America/Bogota') AND s.created_at < ((date_trunc('day', ${localNow}) + interval '1 day') AT TIME ZONE 'America/Bogota')`;
  }
  if (period === "week") {
    return `s.created_at >= (date_trunc('week', ${localNow}) AT TIME ZONE 'America/Bogota') AND s.created_at < ((date_trunc('week', ${localNow}) + interval '1 week') AT TIME ZONE 'America/Bogota')`;
  }
  if (period === "month") {
    return `s.created_at >= (date_trunc('month', ${localNow}) AT TIME ZONE 'America/Bogota') AND s.created_at < ((date_trunc('month', ${localNow}) + interval '1 month') AT TIME ZONE 'America/Bogota')`;
  }
  return "TRUE";
}

// El historial de ventas solo lo ve el administrador (modulo de contabilidad).
router.get("/", requirePermission("all"), async (req, res) => {
  const period = String(req.query.period ?? "all");
  const result = await pool.query(
    `SELECT s.*, u.name AS user_name
     FROM sales s
     LEFT JOIN users u ON u.id = s.user_id
     WHERE ${periodWhere(period)}
     ORDER BY s.created_at DESC
     LIMIT 100`
  );
  return res.json(result.rows);
});

// Resumen de las ventas del usuario actual en el turno de caja en curso
// (desde el ultimo cierre): agrupado por producto y precio unitario.
router.get("/mine/summary", async (req: AuthedRequest, res) => {
  const since = await pool.query<{ closed_at: string | null }>(
    "SELECT MAX(closed_at) AS closed_at FROM cash_registers WHERE closed_at IS NOT NULL"
  );
  const sinceAt = since.rows[0]?.closed_at ?? null;
  const [items, totals] = await Promise.all([
    pool.query(
      `SELECT COALESCE(p.name, 'Producto eliminado') AS product_name,
              si.unit_price::float AS unit_price,
              SUM(si.quantity)::int AS quantity,
              SUM(si.total)::float AS total
       FROM sales s
       JOIN sale_items si ON si.sale_id = s.id
       LEFT JOIN products p ON p.id = si.product_id
       WHERE s.user_id = $1 AND s.created_at > COALESCE($2::timestamptz, '-infinity'::timestamptz)
       GROUP BY p.name, si.unit_price
       ORDER BY SUM(si.total) DESC, p.name`,
      [req.user?.id, sinceAt]
    ),
    pool.query(
      `SELECT COUNT(*)::int AS sales_count, COALESCE(SUM(total), 0)::float AS total
       FROM sales
       WHERE user_id = $1 AND created_at > COALESCE($2::timestamptz, '-infinity'::timestamptz)`,
      [req.user?.id, sinceAt]
    )
  ]);
  return res.json({ since: sinceAt, ...totals.rows[0], items: items.rows });
});

router.post("/", async (req: AuthedRequest, res) => {
  const parsed = saleSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(parsed.error);

  // Descuentos y ajustes manuales cambian lo que entra a caja: solo el administrador
  // puede aplicarlos (la venta rapida no los usa).
  const isAdmin = req.user?.permissions?.includes("all") ?? false;
  if (!isAdmin && (parsed.data.discount !== 0 || parsed.data.adjustment !== 0)) {
    return res.status(403).json({ message: "Solo un administrador puede aplicar descuentos o ajustes a una venta." });
  }
  if (parsed.data.discount < 0) {
    return res.status(400).json({ message: "El descuento no puede ser negativo." });
  }
  const ids = parsed.data.items.map((item) => item.product_id);
  if (new Set(ids).size !== ids.length) {
    return res.status(400).json({ message: "Cada producto debe aparecer una sola vez en la venta." });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const products = await client.query<{
      id: string;
      price: string;
      employee_discount_percent: string;
      cost: string;
      stock: number;
    }>(
      "SELECT id, price, employee_discount_percent, cost, stock FROM products WHERE id = ANY($1::uuid[]) AND is_active = TRUE FOR UPDATE",
      [ids]
    );

    const productMap = new Map(products.rows.map((product) => [product.id, product]));
    // Precio por unidad en pesos enteros (el descuento de empleado puede dejar centavos).
    const unitPriceOf = (product: { price: string; employee_discount_percent: string }) =>
      parsed.data.payment_method === "credit"
        ? Math.round(Number(product.price) * (1 - Number(product.employee_discount_percent ?? 0) / 100))
        : Number(product.price);
    let subtotal = 0;

    for (const item of parsed.data.items) {
      const product = productMap.get(item.product_id);
      if (!product) throw new Error("Producto no encontrado o inactivo");
      if (product.stock < item.quantity) throw new Error("Stock insuficiente");
      subtotal += unitPriceOf(product) * item.quantity;
    }

    const total = subtotal - parsed.data.discount + parsed.data.adjustment;
    if (total <= 0) throw new Error("El total de la venta debe ser mayor a 0");
    if (parsed.data.payment_method === "credit" && req.user?.permissions?.includes("all")) {
      throw new Error("El credito solo aplica para consumo de empleados");
    }

    // En la venta rapida no se digita el valor recibido: se asume el pago exacto.
    const method = parsed.data.payment_method;
    const cashReceived =
      method === "cash"
        ? Number(parsed.data.cash_received ?? total)
        : method === "flexible"
          ? Number(parsed.data.cash_received ?? 0)
          : null;
    const transferReceived =
      method === "transfer"
        ? Number(parsed.data.transfer_received ?? total)
        : method === "flexible"
          ? Number(parsed.data.transfer_received ?? 0)
          : null;

    if (cashReceived !== null && cashReceived < 0) throw new Error("El efectivo recibido no puede ser negativo");
    if (transferReceived !== null && transferReceived < 0) throw new Error("El valor transferido no puede ser negativo");

    if (parsed.data.payment_method === "cash" && Number(cashReceived) < total) {
      throw new Error("El efectivo recibido no alcanza para cubrir el total de la venta");
    }
    if (parsed.data.payment_method === "transfer" && Number(transferReceived) < total) {
      throw new Error("La transferencia no alcanza para cubrir el total de la venta");
    }
    if (parsed.data.payment_method === "transfer" && Number(transferReceived) > total) {
      throw new Error("La transferencia no puede superar el total de la venta");
    }
    if (parsed.data.payment_method === "flexible" && Number(transferReceived) > total) {
      throw new Error("En pago flexible, la transferencia no puede superar el total de la venta");
    }
    if (parsed.data.payment_method === "flexible" && Number(cashReceived) + Number(transferReceived) < total) {
      throw new Error("La suma de efectivo y transferencia no alcanza para cubrir el total de la venta");
    }

    const amountCoveredBeforeCash = parsed.data.payment_method === "flexible" ? Number(transferReceived) : 0;
    const cashNeeded = Math.max(total - amountCoveredBeforeCash, 0);
    const changeAmount = cashReceived === null ? 0 : Math.max(cashReceived - cashNeeded, 0);

    const sale = await client.query<{ id: string }>(
      `INSERT INTO sales
       (user_id, customer_name, subtotal, discount, adjustment, total, payment_method, cash_received, transfer_received, change_amount, note)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [
        req.user?.id,
        parsed.data.customer_name ?? null,
        subtotal,
        parsed.data.discount,
        parsed.data.adjustment,
        total,
        parsed.data.payment_method,
        cashReceived,
        transferReceived,
        changeAmount,
        parsed.data.note ?? null
      ]
    );

    for (const item of parsed.data.items) {
      const product = productMap.get(item.product_id)!;
      const unitPrice = unitPriceOf(product);
      const lineTotal = unitPrice * item.quantity;
      await client.query(
        `INSERT INTO sale_items
         (sale_id, product_id, quantity, unit_price, unit_cost, total)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [sale.rows[0].id, item.product_id, item.quantity, unitPrice, product.cost, lineTotal]
      );
      await client.query("UPDATE products SET stock = stock - $1 WHERE id=$2", [
        item.quantity,
        item.product_id
      ]);
    }

    if (parsed.data.payment_method === "credit") {
      await client.query(
        `INSERT INTO employee_credits (sale_id, user_id, amount)
         VALUES ($1,$2,$3)`,
        [sale.rows[0].id, req.user?.id, total]
      );
    }

    await client.query("COMMIT");
    return res.status(201).json({
      id: sale.rows[0].id,
      total,
      cash_received: cashReceived,
      transfer_received: transferReceived,
      change_amount: changeAmount
    });
  } catch (error) {
    await client.query("ROLLBACK");
    return res.status(400).json({ message: (error as Error).message });
  } finally {
    client.release();
  }
});

// Venta rapida "1 x 1": cada unidad del pedido se registra como una venta propia,
// para poder anular (o pedir anular) una sola unidad si hubo un error. Todo el
// pedido entra en una transaccion: o se registran todas las unidades o ninguna.
const unitsSchema = z.object({
  payment_method: z.enum(["cash", "transfer", "credit"]),
  items: z
    .array(z.object({ product_id: z.string().uuid(), quantity: z.coerce.number().int().positive().max(200) }))
    .min(1)
    .max(50)
});

router.post("/units", async (req: AuthedRequest, res) => {
  const parsed = unitsSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "El pedido no es valido." });
  const method = parsed.data.payment_method;
  if (method === "credit" && (req.user?.permissions?.includes("all") ?? false)) {
    return res.status(400).json({ message: "El credito solo aplica para consumo de empleados." });
  }
  // Unifica productos repetidos en el pedido.
  const quantities = new Map<string, number>();
  for (const item of parsed.data.items) {
    quantities.set(item.product_id, (quantities.get(item.product_id) ?? 0) + item.quantity);
  }
  const ids = [...quantities.keys()];

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const products = await client.query<{
      id: string;
      name: string;
      price: string;
      employee_discount_percent: string;
      cost: string;
      stock: number;
    }>(
      `SELECT id, name, price, employee_discount_percent, cost, stock
       FROM products WHERE id = ANY($1::uuid[]) AND is_active = TRUE FOR UPDATE`,
      [ids]
    );
    const productMap = new Map(products.rows.map((product) => [product.id, product]));
    const created: Array<{ id: string; product_id: string; total: number }> = [];

    for (const [productId, quantity] of quantities) {
      const product = productMap.get(productId);
      if (!product) throw new Error("Un producto del pedido no existe o fue eliminado.");
      if (product.stock < quantity) throw new Error(`Stock insuficiente de "${product.name}": quedan ${product.stock}.`);
      const unitPrice =
        method === "credit"
          ? Math.round(Number(product.price) * (1 - Number(product.employee_discount_percent ?? 0) / 100))
          : Number(product.price);
      if (unitPrice <= 0) throw new Error(`"${product.name}" no tiene un precio valido.`);

      for (let unit = 0; unit < quantity; unit++) {
        const sale = await client.query<{ id: string }>(
          `INSERT INTO sales (user_id, subtotal, total, payment_method, cash_received, transfer_received, change_amount)
           VALUES ($1, $2, $2, $3, $4, $5, 0) RETURNING id`,
          [req.user?.id, unitPrice, method, method === "cash" ? unitPrice : null, method === "transfer" ? unitPrice : null]
        );
        await client.query(
          `INSERT INTO sale_items (sale_id, product_id, quantity, unit_price, unit_cost, total)
           VALUES ($1, $2, 1, $3, $4, $3)`,
          [sale.rows[0].id, productId, unitPrice, product.cost]
        );
        if (method === "credit") {
          await client.query("INSERT INTO employee_credits (sale_id, user_id, amount) VALUES ($1, $2, $3)", [
            sale.rows[0].id,
            req.user?.id,
            unitPrice
          ]);
        }
        created.push({ id: sale.rows[0].id, product_id: productId, total: unitPrice });
      }
      await client.query("UPDATE products SET stock = stock - $1 WHERE id = $2", [quantity, productId]);
    }

    await client.query("COMMIT");
    return res.status(201).json({ sales: created, total: created.reduce((sum, sale) => sum + sale.total, 0) });
  } catch (error) {
    await client.query("ROLLBACK");
    return res.status(400).json({ message: (error as Error).message });
  } finally {
    client.release();
  }
});

// ---------- Anulacion de ventas ----------
// Solo el administrador anula. Un vendedor solicita la anulacion de su venta con
// un motivo y el administrador la valida (o la rechaza). Toda anulacion queda
// registrada en sale_void_requests con una foto de la venta.

type DbClient = PoolClient;

async function snapshotSale(client: DbClient, saleId: string) {
  const result = await client.query(
    `SELECT s.id, s.created_at, s.total::float AS total, s.payment_method, s.user_id,
            COALESCE(u.name, 'Usuario eliminado') AS user_name,
            COALESCE(
              json_agg(
                json_build_object(
                  'product_name', COALESCE(p.name, 'Producto eliminado'),
                  'quantity', si.quantity,
                  'unit_price', si.unit_price::float,
                  'total', si.total::float
                )
              ) FILTER (WHERE si.id IS NOT NULL),
              '[]'
            ) AS items
     FROM sales s
     LEFT JOIN users u ON u.id = s.user_id
     LEFT JOIN sale_items si ON si.sale_id = s.id
     LEFT JOIN products p ON p.id = si.product_id
     WHERE s.id = $1
     GROUP BY s.id, u.name`,
    [saleId]
  );
  return result.rows[0] as { user_id: string | null } | undefined;
}

// Una venta no se puede anular si su dinero ya quedo cuadrado en un cierre de caja
// (borrarla descuadraria un cierre que ya se guardo) o si era un credito de
// empleado que ya se pago (se perderia el registro de ese ingreso).
class VoidBlockedError extends Error {}

async function assertVoidable(client: DbClient, saleId: string) {
  const result = await client.query<{ in_closed_cash: boolean; paid_credit: boolean }>(
    `SELECT
       s.created_at <= COALESCE((SELECT MAX(closed_at) FROM cash_registers WHERE closed_at IS NOT NULL), '-infinity'::timestamptz) AS in_closed_cash,
       EXISTS (SELECT 1 FROM employee_credits ec WHERE ec.sale_id = s.id AND ec.status = 'paid') AS paid_credit
     FROM sales s WHERE s.id = $1`,
    [saleId]
  );
  const row = result.rows[0];
  if (!row) return;
  if (row.in_closed_cash) {
    throw new VoidBlockedError(
      "No se puede anular: esta venta pertenece a una caja que ya se cerro. Si hubo un error, registralo como ajuste en contabilidad."
    );
  }
  if (row.paid_credit) {
    throw new VoidBlockedError("No se puede anular: es un credito de empleado que ya fue pagado.");
  }
}

function voidErrorResponse(res: Response, error: unknown, fallback: string) {
  if (error instanceof VoidBlockedError) return res.status(409).json({ message: error.message });
  return res.status(500).json({ message: fallback });
}

async function voidSale(client: DbClient, saleId: string) {
  await assertVoidable(client, saleId);
  await client.query(
    `UPDATE products p SET stock = p.stock + si.quantity
     FROM sale_items si
     WHERE si.sale_id=$1 AND si.product_id = p.id`,
    [saleId]
  );
  await client.query("DELETE FROM sales WHERE id=$1", [saleId]);
}

// Un id que no es UUID haria fallar a Postgres con un 500: se responde 404 antes.
router.param("id", (_req, res, next, id) => {
  if (!z.string().uuid().safeParse(id).success) {
    return res.status(404).json({ message: "La venta o solicitud no existe." });
  }
  return next();
});

const voidReasonSchema = z.object({
  reason: z
    .string({ required_error: "Escribe el motivo de la anulacion." })
    .trim()
    .min(5, "El motivo debe tener minimo 5 caracteres.")
    .max(500, "El motivo no puede superar 500 caracteres.")
});

// Anulacion directa del administrador (queda registrada como aprobada).
router.delete("/:id", requirePermission("all"), async (req: AuthedRequest, res) => {
  const reason = typeof req.body?.reason === "string" && req.body.reason.trim() ? req.body.reason.trim() : "Anulada por el administrador";
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const locked = await client.query("SELECT id FROM sales WHERE id=$1 FOR UPDATE", [req.params.id]);
    if (!locked.rows[0]) {
      await client.query("ROLLBACK");
      return res.status(404).json({ message: "La venta no existe o ya fue anulada." });
    }
    await assertVoidable(client, String(req.params.id));
    const snapshot = await snapshotSale(client, String(req.params.id));
    // Si habia una solicitud pendiente de un vendedor, queda resuelta con esta anulacion.
    const pending = await client.query(
      `UPDATE sale_void_requests
       SET status='approved', reviewed_by=$2, reviewed_at=NOW()
       WHERE sale_id=$1 AND status='pending'
       RETURNING id`,
      [req.params.id, req.user?.id]
    );
    if (!pending.rows[0]) {
      await client.query(
        `INSERT INTO sale_void_requests
         (sale_id, sale_snapshot, reason, requested_by, status, reviewed_by, reviewed_at)
         VALUES ($1, $2, $3, $4, 'approved', $4, NOW())`,
        [req.params.id, JSON.stringify(snapshot), reason, req.user?.id]
      );
    }
    await voidSale(client, String(req.params.id));
    await client.query("COMMIT");
    return res.status(204).send();
  } catch (error) {
    await client.query("ROLLBACK");
    return voidErrorResponse(res, error, "No se pudo anular la venta por un error interno.");
  } finally {
    client.release();
  }
});

// El vendedor solicita anular una venta suya, con motivo obligatorio.
router.post("/:id/void-requests", async (req: AuthedRequest, res) => {
  const parsed = voidReasonSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    return res.status(400).json({
      message: "No se pudo enviar la solicitud.",
      fields: parsed.error.issues.map((issue) => issue.message)
    });
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const snapshot = await snapshotSale(client, String(req.params.id));
    if (!snapshot) {
      await client.query("ROLLBACK");
      return res.status(404).json({ message: "La venta no existe o ya fue anulada." });
    }
    if (snapshot.user_id !== req.user?.id) {
      await client.query("ROLLBACK");
      return res.status(403).json({ message: "Solo puedes solicitar la anulacion de tus propias ventas." });
    }
    await assertVoidable(client, String(req.params.id));
    const result = await client.query(
      `INSERT INTO sale_void_requests (sale_id, sale_snapshot, reason, requested_by)
       VALUES ($1, $2, $3, $4)
       RETURNING id, status, requested_at`,
      [req.params.id, JSON.stringify(snapshot), parsed.data.reason, req.user?.id]
    );
    await client.query("COMMIT");
    return res.status(201).json(result.rows[0]);
  } catch (error) {
    await client.query("ROLLBACK");
    if ((error as { code?: string }).code === "23505") {
      return res.status(409).json({ message: "Esta venta ya tiene una solicitud de anulacion pendiente." });
    }
    return voidErrorResponse(res, error, "No se pudo enviar la solicitud por un error interno.");
  } finally {
    client.release();
  }
});

router.get("/void-requests", requirePermission("all"), async (req, res) => {
  const status = String(req.query.status ?? "");
  const params: unknown[] = [];
  let where = "TRUE";
  if (["pending", "approved", "rejected"].includes(status)) {
    params.push(status);
    where = `r.status = $1`;
  }
  const result = await pool.query(
    `SELECT r.id, r.sale_id, r.sale_snapshot, r.reason, r.status, r.requested_at, r.reviewed_at,
            COALESCE(req.name, 'Usuario eliminado') AS requested_by_name,
            rev.name AS reviewed_by_name
     FROM sale_void_requests r
     LEFT JOIN users req ON req.id = r.requested_by
     LEFT JOIN users rev ON rev.id = r.reviewed_by
     WHERE ${where}
     ORDER BY (r.status = 'pending') DESC, r.requested_at DESC
     LIMIT 200`,
    params
  );
  return res.json(result.rows);
});

async function resolveRequest(req: AuthedRequest, res: Response, approve: boolean) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const request = await client.query<{ sale_id: string | null }>(
      "SELECT sale_id FROM sale_void_requests WHERE id=$1 AND status='pending' FOR UPDATE",
      [req.params.id]
    );
    if (!request.rows[0]) {
      await client.query("ROLLBACK");
      return res.status(404).json({ message: "La solicitud no existe o ya fue resuelta." });
    }
    const saleId = request.rows[0].sale_id;
    if (approve && saleId) {
      await client.query("SELECT id FROM sales WHERE id=$1 FOR UPDATE", [saleId]);
      await voidSale(client, saleId);
    }
    await client.query(
      `UPDATE sale_void_requests
       SET status=$2, reviewed_by=$3, reviewed_at=NOW()
       WHERE id=$1`,
      [req.params.id, approve ? "approved" : "rejected", req.user?.id]
    );
    await client.query("COMMIT");
    return res.status(204).send();
  } catch (error) {
    await client.query("ROLLBACK");
    return voidErrorResponse(res, error, "No se pudo resolver la solicitud por un error interno.");
  } finally {
    client.release();
  }
}

router.post("/void-requests/:id/approve", requirePermission("all"), (req: AuthedRequest, res) =>
  resolveRequest(req, res, true)
);

router.post("/void-requests/:id/reject", requirePermission("all"), (req: AuthedRequest, res) =>
  resolveRequest(req, res, false)
);

export default router;
