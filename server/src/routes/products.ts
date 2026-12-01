import { asyncRouter } from "../asyncRouter.js";
import multer from "multer";
import { z } from "zod";
import { query } from "../db/pool.js";
import { requireAuth, requirePermission } from "../middleware/auth.js";
import { uploadProductImage } from "../services/images.js";

const upload = multer({
  storage: multer.memoryStorage(),
  fileFilter: (_req, file, cb) => {
    cb(null, file.mimetype.startsWith("image/"));
  },
  limits: { fileSize: 4 * 1024 * 1024 }
});

const router = asyncRouter();

// Campos de FormData: llegan como texto, "" significa que no se lleno.
const requiredNumber = (label: string) =>
  z
    .string({ required_error: `Completa el campo "${label}".` })
    .trim()
    .min(1, `Completa el campo "${label}".`)
    .pipe(z.coerce.number({ invalid_type_error: `"${label}" debe ser un numero.` }));

const optionalNumber = z
  .string()
  .optional()
  .transform((value) => (value && value.trim() !== "" ? Number(value) : 0))
  .pipe(z.number().nonnegative());

const productSchema = z.object({
  name: z
    .string({ required_error: 'Completa el campo "Nombre del producto".' })
    .trim()
    .min(2, "El nombre del producto debe tener minimo 2 caracteres."),
  description: z.string().optional().nullable(),
  category_id: z
    .string({ required_error: 'Selecciona una "Categoria".' })
    .uuid('Selecciona una "Categoria".'),
  price: requiredNumber("Precio de venta").pipe(z.number().positive("El precio de venta debe ser mayor a 0.")),
  employee_discount_percent: optionalNumber.pipe(
    z.number().max(100, "El descuento para empleados no puede superar el 100%.")
  ),
  cost: optionalNumber,
  stock: requiredNumber("Cantidad disponible").pipe(
    z.number().int("La cantidad disponible debe ser un numero entero.").nonnegative("La cantidad disponible no puede ser negativa.")
  ),
  min_stock: requiredNumber("Alerta de stock minimo").pipe(
    z.number().int("La alerta de stock minimo debe ser un numero entero.").nonnegative("La alerta de stock minimo no puede ser negativa.")
  )
});

function invalidProduct(error: z.ZodError) {
  return {
    message: "No se pudo guardar el producto.",
    fields: [...new Set(error.issues.map((issue) => issue.message))]
  };
}

router.use(requireAuth);

router.get("/", async (req, res) => {
  const search = String(req.query.search ?? "");
  const category = String(req.query.category ?? "");
  const stockMode = String(req.query.stockMode ?? "");
  const sort = String(req.query.sort ?? "");
  const params: unknown[] = [];
  const where = ["p.is_active = TRUE"];

  if (search) {
    params.push(`%${search}%`);
    where.push(`(p.name ILIKE $${params.length} OR p.sku ILIKE $${params.length})`);
  }
  if (category) {
    params.push(category);
    where.push(`p.category_id = $${params.length}`);
  }
  if (stockMode === "low") where.push("p.stock <= p.min_stock");
  if (stockMode === "out") where.push("p.stock <= 0");

  // sort=trending: primero los mas vendidos (unidades de los ultimos 30 dias,
  // luego unidades historicas) para que la venta rapida tenga a mano lo que mas sale.
  const trending = sort === "trending";
  const result = await query(
    `SELECT p.*, c.name AS category_name, c.color AS category_color
            ${trending ? ", COALESCE(t.recent_units, 0)::int AS recent_units, COALESCE(t.total_units, 0)::int AS total_units" : ""}
     FROM products p
     LEFT JOIN categories c ON c.id = p.category_id
     ${
       trending
         ? `LEFT JOIN (
              SELECT si.product_id,
                     SUM(si.quantity) FILTER (WHERE s.created_at >= NOW() - interval '30 days') AS recent_units,
                     SUM(si.quantity) AS total_units
              FROM sale_items si
              JOIN sales s ON s.id = si.sale_id
              GROUP BY si.product_id
            ) t ON t.product_id = p.id`
         : ""
     }
     WHERE ${where.join(" AND ")}
     ORDER BY ${trending ? "COALESCE(t.recent_units, 0) DESC, COALESCE(t.total_units, 0) DESC, p.name ASC" : "p.updated_at DESC"}`,
    params
  );
  return res.json(result.rows);
});

router.post(
  "/",
  requirePermission("all"),
  upload.single("image"),
  async (req, res) => {
    const parsed = productSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(invalidProduct(parsed.error));
    const imageUrl = await uploadProductImage(req.file);
    const p = parsed.data;
    const result = await query(
      `INSERT INTO products
       (name, description, category_id, price, employee_discount_percent, cost, stock, min_stock, image_url)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       RETURNING *`,
      [
        p.name,
        p.description || null,
        p.category_id,
        p.price,
        p.employee_discount_percent,
        p.cost,
        p.stock,
        p.min_stock,
        imageUrl
      ]
    );
    return res.status(201).json(result.rows[0]);
  }
);

router.put(
  "/:id",
  requirePermission("all"),
  upload.single("image"),
  async (req, res) => {
    const parsed = productSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(invalidProduct(parsed.error));
    const current = await query<{ image_url: string | null }>(
      "SELECT image_url FROM products WHERE id=$1",
      [req.params.id]
    );
    if (!current.rows[0]) return res.status(404).json({ message: "El producto no existe." });
    const imageUrl = req.file ? await uploadProductImage(req.file) : current.rows[0].image_url;
    const p = parsed.data;
    // sku, origin y abv ya no se editan: se conservan los valores que tenga el producto.
    const result = await query(
      `UPDATE products SET
       name=$1, description=$2, category_id=$3, price=$4, employee_discount_percent=$5, cost=$6,
       stock=$7, min_stock=$8, image_url=$9, updated_at=NOW()
       WHERE id=$10 RETURNING *`,
      [
        p.name,
        p.description || null,
        p.category_id,
        p.price,
        p.employee_discount_percent,
        p.cost,
        p.stock,
        p.min_stock,
        imageUrl,
        req.params.id
      ]
    );
    return res.json(result.rows[0]);
  }
);

router.delete("/:id", requirePermission("all"), async (req, res) => {
  await query("UPDATE products SET is_active = FALSE WHERE id=$1", [req.params.id]);
  return res.status(204).send();
});

export default router;
