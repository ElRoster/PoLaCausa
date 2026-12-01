CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE TABLE IF NOT EXISTS roles (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT UNIQUE NOT NULL,
  permissions TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

UPDATE roles
SET permissions = array_append(permissions, 'accounting:limited')
WHERE name = 'Vendedor' AND NOT permissions @> ARRAY['accounting:limited'];

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT,
  role_id UUID REFERENCES roles(id),
  employee_credit NUMERIC(12,2) NOT NULL DEFAULT 0,
  hourly_rate NUMERIC(12,2) NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;
ALTER TABLE IF EXISTS users ADD COLUMN IF NOT EXISTS hourly_rate NUMERIC(12,2) NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS user_invites (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT UNIQUE NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_invites_user ON user_invites(user_id);
CREATE INDEX IF NOT EXISTS idx_user_invites_token ON user_invites(token_hash);

CREATE TABLE IF NOT EXISTS categories (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT UNIQUE NOT NULL,
  color TEXT NOT NULL DEFAULT '#f59e0b',
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS products (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL,
  sku TEXT UNIQUE NOT NULL,
  description TEXT,
  category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
  price NUMERIC(12,2) NOT NULL CHECK (price >= 0),
  employee_discount_percent NUMERIC(5,2) NOT NULL DEFAULT 0,
  cost NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (cost >= 0),
  stock INTEGER NOT NULL DEFAULT 0,
  min_stock INTEGER NOT NULL DEFAULT 0,
  abv NUMERIC(5,2) DEFAULT 0,
  origin TEXT,
  image_url TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE IF EXISTS products ADD COLUMN IF NOT EXISTS employee_discount_percent NUMERIC(5,2) NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS sales (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID REFERENCES users(id),
  customer_name TEXT,
  subtotal NUMERIC(12,2) NOT NULL DEFAULT 0,
  discount NUMERIC(12,2) NOT NULL DEFAULT 0,
  adjustment NUMERIC(12,2) NOT NULL DEFAULT 0,
  total NUMERIC(12,2) NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'cash',
  cash_received NUMERIC(12,2),
  transfer_received NUMERIC(12,2),
  change_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE IF EXISTS sales
  ADD COLUMN IF NOT EXISTS cash_received NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS transfer_received NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS change_amount NUMERIC(12,2) NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS sale_items (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  sale_id UUID NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  product_id UUID REFERENCES products(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price NUMERIC(12,2) NOT NULL,
  unit_cost NUMERIC(12,2) NOT NULL DEFAULT 0,
  total NUMERIC(12,2) NOT NULL
);

CREATE TABLE IF NOT EXISTS employee_credits (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  sale_id UUID NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id),
  amount NUMERIC(12,2) NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid')),
  paid_at TIMESTAMPTZ,
  paid_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_employee_credits_status ON employee_credits(status);
CREATE INDEX IF NOT EXISTS idx_employee_credits_created_at ON employee_credits(created_at);

CREATE TABLE IF NOT EXISTS cash_registers (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  business_date DATE UNIQUE NOT NULL DEFAULT CURRENT_DATE,
  base_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  closing_amount NUMERIC(12,2),
  expected_cash NUMERIC(12,2),
  discrepancy NUMERIC(12,2),
  closed_at TIMESTAMPTZ,
  user_id UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cash_registers_date ON cash_registers(business_date);

CREATE TABLE IF NOT EXISTS expenses (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  concept TEXT NOT NULL,
  amount NUMERIC(12,2) NOT NULL CHECK (amount >= 0),
  category TEXT NOT NULL DEFAULT 'general',
  user_id UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS expense_types (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT UNIQUE NOT NULL,
  color TEXT NOT NULL DEFAULT '#38bdf8',
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE expenses ADD COLUMN IF NOT EXISTS type_id UUID REFERENCES expense_types(id) ON DELETE SET NULL;

INSERT INTO expense_types (name, color)
VALUES
  ('Operacion', '#38bdf8'),
  ('Proveedores', '#f59e0b'),
  ('Nomina', '#22c55e'),
  ('Ajuste', '#ef4444')
ON CONFLICT (name) DO NOTHING;

UPDATE expenses e
SET type_id = et.id
FROM expense_types et
WHERE e.type_id IS NULL AND LOWER(e.category) = LOWER(et.name);

CREATE TABLE IF NOT EXISTS cash_adjustments (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  type TEXT NOT NULL CHECK (type IN ('surplus', 'shortage', 'correction')),
  amount NUMERIC(12,2) NOT NULL,
  reason TEXT NOT NULL,
  user_id UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS shifts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES users(id),
  hourly_rate NUMERIC(12,2) NOT NULL DEFAULT 0,
  payment_id UUID,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ,
  notes TEXT
);

ALTER TABLE IF EXISTS shifts ADD COLUMN IF NOT EXISTS hourly_rate NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE IF EXISTS shifts ADD COLUMN IF NOT EXISTS payment_id UUID;

CREATE TABLE IF NOT EXISTS shift_payments (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES users(id),
  paid_by UUID REFERENCES users(id),
  hours NUMERIC(12,4) NOT NULL DEFAULT 0,
  amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  shifts_count INTEGER NOT NULL DEFAULT 0,
  paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE IF EXISTS shifts
  DROP CONSTRAINT IF EXISTS shifts_payment_id_fkey,
  ADD CONSTRAINT shifts_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES shift_payments(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_shifts_payment ON shifts(payment_id);
CREATE INDEX IF NOT EXISTS idx_shift_payments_user ON shift_payments(user_id);

CREATE TABLE IF NOT EXISTS dashboard_productivity_hidden (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  hidden_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);
CREATE INDEX IF NOT EXISTS idx_sales_created_at ON sales(created_at);
CREATE INDEX IF NOT EXISTS idx_expenses_created_at ON expenses(created_at);
CREATE INDEX IF NOT EXISTS idx_expenses_type ON expenses(type_id);
CREATE INDEX IF NOT EXISTS idx_shifts_user ON shifts(user_id);

-- El SKU y el origen dejaron de ser obligatorios en el formulario de productos.
ALTER TABLE products ALTER COLUMN sku DROP NOT NULL;

-- Cierres del panel ("Guardar registros"): foto de los indicadores hasta ese momento.
CREATE TABLE IF NOT EXISTS dashboard_closures (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  period_start TIMESTAMPTZ,
  closed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_by UUID REFERENCES users(id),
  summary JSONB NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_dashboard_closures_closed_at ON dashboard_closures(closed_at);
-- "Guardar registros" existe en el Panel y en Contabilidad, cada uno con su historial.
ALTER TABLE IF EXISTS dashboard_closures
  ADD COLUMN IF NOT EXISTS scope TEXT NOT NULL DEFAULT 'panel' CHECK (scope IN ('panel', 'accounting'));
CREATE INDEX IF NOT EXISTS idx_dashboard_closures_scope ON dashboard_closures(scope, closed_at);
CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items(sale_id);
CREATE INDEX IF NOT EXISTS idx_sale_items_product ON sale_items(product_id);
CREATE INDEX IF NOT EXISTS idx_sales_user ON sales(user_id);

-- Anulacion de ventas con trazabilidad: el vendedor solicita con un motivo y el
-- administrador valida o rechaza. La foto de la venta se conserva aunque la venta
-- se elimine al aprobarse.
CREATE TABLE IF NOT EXISTS sale_void_requests (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  sale_id UUID REFERENCES sales(id) ON DELETE SET NULL,
  sale_snapshot JSONB NOT NULL,
  reason TEXT NOT NULL,
  requested_by UUID REFERENCES users(id),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by UUID REFERENCES users(id),
  reviewed_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_sale_void_requests_pending ON sale_void_requests(sale_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_sale_void_requests_status ON sale_void_requests(status, requested_at);

-- Caja por turnos: cada cierre cubre todo lo ocurrido desde el cierre anterior.
-- (Antes era una fila por CURRENT_DATE, que en UTC cambia de dia a las 7pm de Colombia.)
ALTER TABLE cash_registers DROP CONSTRAINT IF EXISTS cash_registers_business_date_key;
ALTER TABLE IF EXISTS cash_registers
  ADD COLUMN IF NOT EXISTS opened_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS opened_by UUID REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS closed_by UUID REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS period_start TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS summary JSONB;
CREATE INDEX IF NOT EXISTS idx_cash_registers_closed_at ON cash_registers(closed_at);

-- De donde sale el dinero de un egreso y como se pago un credito: solo lo que es
-- efectivo entra en el calculo del efectivo esperado en caja.
ALTER TABLE IF EXISTS expenses
  ADD COLUMN IF NOT EXISTS payment_source TEXT NOT NULL DEFAULT 'cash' CHECK (payment_source IN ('cash', 'transfer'));
ALTER TABLE IF EXISTS employee_credits
  ADD COLUMN IF NOT EXISTS payment_method TEXT CHECK (payment_method IN ('cash', 'transfer'));
CREATE INDEX IF NOT EXISTS idx_employee_credits_paid_at ON employee_credits(paid_at);

-- Validacion de cierres de caja por un administrador.
ALTER TABLE IF EXISTS cash_registers
  ADD COLUMN IF NOT EXISTS review_status TEXT CHECK (review_status IN ('pending', 'validated')),
  ADD COLUMN IF NOT EXISTS validated_by UUID REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS validated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS validation_notes TEXT;
