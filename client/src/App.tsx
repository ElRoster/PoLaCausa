import {
  BarChart3,
  Boxes,
  Clock3,
  Edit3,
  Eye,
  EyeOff,
  FileText,
  History,
  LogOut,
  Minus,
  Moon,
  Plus,
  ReceiptText,
  Save,
  Search,
  ShieldCheck,
  Sun,
  Trash2,
  Undo2,
  Upload,
  UserPlus,
  Users,
  X
} from "lucide-react";
import { FormEvent, PointerEvent as ReactPointerEvent, useEffect, useMemo, useRef, useState } from "react";
import { API_URL, Session, api, money } from "./api";

type Category = {
  id: string;
  name: string;
  color: string;
  description?: string;
  products_count?: number;
};

type Product = {
  id: string;
  name: string;
  sku?: string | null;
  description?: string;
  category_id?: string;
  category_name?: string;
  category_color?: string;
  price: number;
  employee_discount_percent: number;
  cost: number;
  stock: number;
  min_stock: number;
  abv: number;
  recent_units?: number;
  total_units?: number;
  origin?: string;
  image_url?: string;
};

type Dashboard = {
  totals: { income: number; expenses: number; balance_adjustments: number; sales_count: number };
  topProducts: Array<{ name: string; quantity: number; total: number }>;
  lowStock: Product[];
  productivity: Array<{ id: string; name: string; sales_count: number; total: number }>;
  moneyFlow: Array<{ type: string; amount: number; label: string; created_at: string }>;
  lastClosure?: { closed_at: string; closed_by_name?: string } | null;
};

type Closure = {
  id: string;
  period_start: string | null;
  closed_at: string;
  closed_by_name?: string;
  scope: "panel" | "accounting";
  summary: Omit<Dashboard, "lastClosure"> & {
    credits?: Array<{ id: string; amount: number; status: "pending" | "paid"; created_at: string; paid_at?: string | null; payment_method?: string | null; user_name: string }>;
  };
};

type HistorySale = {
  id: string;
  created_at: string;
  total: number;
  payment_method: string;
  user_id: string | null;
  user_name: string;
  items: Array<{ product_name: string; quantity: number; unit_price: number; total: number }>;
};

type ExpenseType = {
  id: string;
  name: string;
  color: string;
  description?: string;
  expenses_count?: number;
};

type Period = "all" | "day" | "week" | "month";
type EmployeeCredit = {
  id: string;
  user_name: string;
  amount: number;
  status: "pending" | "paid";
  created_at: string;
  paid_at?: string;
};

type CashSummary = {
  period_start: string | null;
  base_amount: number;
  cash_sales: number;
  transfer_sales: number;
  credit_sales: number;
  sales_count: number;
  paid_credits: number;
  paid_credits_transfer: number;
  expenses: number;
  expenses_transfer: number;
  pending_credits: number;
  expected_cash: number;
  closing_amount?: number;
  discrepancy?: number;
  notes?: string | null;
  by_seller: Array<{ name: string; sales_count: number; cash: number; transfer: number; credit: number }>;
  expense_list: Array<{ concept: string; amount: number; payment_source: "cash" | "transfer"; created_at: string; type_name: string; user_name: string }>;
};

type CashRegisterInfo = {
  register: { id: string; base_amount: number; opened_at?: string | null } | null;
  summary: CashSummary;
  period_start: string | null;
  lastClosing: {
    closed_at: string;
    discrepancy?: number;
    closing_amount?: number;
    closed_by_name?: string;
    review_status?: "pending" | "validated";
  } | null;
};

type CashClosing = {
  id: string;
  business_date: string;
  period_start: string | null;
  closed_at: string;
  base_amount: number;
  closing_amount: number;
  expected_cash: number;
  discrepancy: number;
  closed_by_name?: string | null;
  opened_by_name?: string | null;
  summary: CashSummary | null;
  review_status: "pending" | "validated";
  validated_at?: string | null;
  validated_by_name?: string | null;
  validation_notes?: string | null;
};

type QuickPaymentMethod = "cash" | "transfer" | "credit";
type QuickSale = {
  id: string;
  items: Array<{ product: Product; quantity: number }>;
  total: number;
  method: QuickPaymentMethod;
  at: number;
  voidRequested?: boolean;
};

type MySalesSummary = {
  since: string | null;
  sales_count: number;
  total: number;
  items: Array<{ product_name: string; unit_price: number; quantity: number; total: number }>;
};

type VoidRequest = {
  id: string;
  sale_id: string | null;
  reason: string;
  status: "pending" | "approved" | "rejected";
  requested_at: string;
  reviewed_at?: string | null;
  requested_by_name: string;
  reviewed_by_name?: string | null;
  sale_snapshot: {
    created_at: string;
    total: number;
    payment_method: string;
    user_name: string;
    items: HistorySale["items"];
  };
};

type View = "dashboard" | "inventory" | "sales" | "accounting" | "users" | "shifts";
type ConfirmOptions = {
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  tone?: "default" | "danger";
};

const nav: Array<readonly [View, typeof BarChart3, string, string[]]> = [
  ["dashboard", BarChart3, "Panel", ["all"]],
  ["inventory", Boxes, "Inventario", ["all", "products:read"]],
  ["sales", ReceiptText, "Ventas", ["all", "sales:read", "sales:create"]],
  ["accounting", ShieldCheck, "Contabilidad", ["all", "accounting:limited"]],
  ["users", Users, "Usuarios", ["all"]],
  ["shifts", Clock3, "Jornadas", ["all", "shifts:manage"]]
] as const;

function canAccess(user: Session["user"], permissions: string[]) {
  return permissions.some((permission) => user.permissions.includes(permission));
}

// Los numeros se guardan como texto para distinguir "vacio" de 0 en la validacion.
type ProductForm = {
  name: string;
  category_id: string;
  price: string;
  stock: string;
  min_stock: string;
  employee_discount_percent: string;
  cost: string;
};
type ProductFormErrors = Partial<Record<keyof ProductForm, string>>;

const defaultProduct: ProductForm = {
  name: "",
  category_id: "",
  price: "",
  stock: "",
  min_stock: "",
  employee_discount_percent: "",
  cost: ""
};

function validateProduct(form: ProductForm): ProductFormErrors {
  const errors: ProductFormErrors = {};
  const isWholeNumber = (value: string) => /^\d+$/.test(value.trim());
  if (!form.name.trim()) errors.name = "Escribe el nombre del producto.";
  else if (form.name.trim().length < 2) errors.name = "El nombre debe tener minimo 2 caracteres.";
  if (!form.price.trim()) errors.price = "Ingresa el precio de venta.";
  else if (!(Number(form.price) > 0)) errors.price = "El precio de venta debe ser mayor a 0.";
  if (!form.stock.trim()) errors.stock = "Ingresa la cantidad disponible.";
  else if (!isWholeNumber(form.stock)) errors.stock = "Debe ser un numero entero de 0 en adelante.";
  if (!form.min_stock.trim()) errors.min_stock = "Ingresa la alerta de stock minimo.";
  else if (!isWholeNumber(form.min_stock)) errors.min_stock = "Debe ser un numero entero de 0 en adelante.";
  if (!form.category_id) errors.category_id = "Selecciona una categoria.";
  const discount = Number(form.employee_discount_percent || 0);
  if (!(discount >= 0 && discount <= 100)) errors.employee_discount_percent = "El descuento debe estar entre 0 y 100.";
  if (!(Number(form.cost || 0) >= 0)) errors.cost = "El costo no puede ser negativo.";
  return errors;
}

function formatDateTime(value: string | number) {
  return new Date(value).toLocaleString("es-CO", { dateStyle: "medium", timeStyle: "short" });
}

function formatTime(value: string | number) {
  return new Date(value).toLocaleTimeString("es-CO", { hour: "2-digit", minute: "2-digit" });
}

// Logo de PoLa Causa quieto (sin animaciones): se usa cuando un producto no tiene imagen.
function LogoMark() {
  return (
    <span className="logo-mark" aria-hidden="true">
      <img src="/logo.png" alt="" draggable={false} />
    </span>
  );
}

// Logo con animacion al mantener presionado: la botella se agita y, al completar
// la presion, explota en espuma y gotas de cerveza y luego se vuelve a armar.
function BrandLogo({ size = 48 }: { size?: number }) {
  const [state, setState] = useState<"idle" | "holding" | "pop">("idle");
  const timer = useRef<number>();

  useEffect(() => () => window.clearTimeout(timer.current), []);

  function startHold(event: ReactPointerEvent) {
    if (event.button !== 0) return;
    window.clearTimeout(timer.current);
    setState("holding");
    timer.current = window.setTimeout(() => setState("pop"), 650);
  }

  function endHold() {
    window.clearTimeout(timer.current);
    setState((current) => (current === "holding" ? "idle" : current));
  }

  return (
    <span
      className={`brand-logo ${state}`}
      style={{ "--logo-size": `${size}px` } as React.CSSProperties}
      onPointerDown={startHold}
      onPointerUp={endHold}
      onPointerLeave={endHold}
      onPointerCancel={endHold}
      onContextMenu={(event) => event.preventDefault()}
      role="img"
      aria-label="PoLa Causa"
    >
      <span
        className="brand-logo-disc"
        onAnimationEnd={(event) => {
          if (event.animationName === "logo-burst-reform") setState("idle");
        }}
      >
        <img src="/logo.png" alt="" draggable={false} />
      </span>
      {/* La explosion se dibuja a escala del logo (en el menu es mas pequena). */}
      {state === "pop" && <LogoBurst scale={Math.max(0.45, (size / 124) * 1.1)} startDelay={0} />}
    </span>
  );
}

export function App() {
  const [session, setSession] = useState<Session | null>(() => {
    const raw = localStorage.getItem("pola-session");
    return raw ? JSON.parse(raw) : null;
  });
  const [theme, setTheme] = useState(() => localStorage.getItem("pola-theme") ?? "dark");
  const [view, setView] = useState<View>("dashboard");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [workNotice, setWorkNotice] = useState<"start" | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<
    (ConfirmOptions & { resolve: (confirmed: boolean) => void }) | null
  >(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("pola-theme", theme);
  }, [theme]);

  useEffect(() => {
    if (!error) return;
    const timer = window.setTimeout(() => setError(""), 5000);
    return () => window.clearTimeout(timer);
  }, [error]);

  useEffect(() => {
    if (!success) return;
    const timer = window.setTimeout(() => setSuccess(""), 9000);
    return () => window.clearTimeout(timer);
  }, [success]);

  function saveSession(next: Session | null) {
    setSession(next);
    if (next) localStorage.setItem("pola-session", JSON.stringify(next));
    else localStorage.removeItem("pola-session");
  }

  const isEmployee = session ? !session.user.permissions.includes("all") : false;

  useEffect(() => {
    if (!session || !isEmployee) return;
    let cancelled = false;
    api("/shifts/active", {}, session.token)
      .then((active) => {
        if (!cancelled && !active) setWorkNotice("start");
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [session?.token]);

  function confirmAction(options: ConfirmOptions) {
    return new Promise<boolean>((resolve) => {
      setConfirmDialog({ ...options, resolve });
    });
  }

  function closeConfirm(confirmed: boolean) {
    confirmDialog?.resolve(confirmed);
    setConfirmDialog(null);
  }

  // Ventas tocadas y aun sin cobrar (Efectivo/Transferencia) en la vista de Ventas.
  // Mientras existan no se puede cambiar de modulo ni cerrar sesion.
  const [salesPending, setSalesPending] = useState(0);

  function blockedByPendingSales() {
    if (view !== "sales" || salesPending === 0) return false;
    setError(
      `Tienes ${salesPending} ${salesPending === 1 ? "venta" : "ventas"} por cobrar. Toca Efectivo o Transferencia en cada una, o quitala con la X, antes de salir de Ventas.`
    );
    return true;
  }

  function navigate(next: View) {
    if (next !== view && blockedByPendingSales()) return;
    setView(next);
  }

  async function requestLogout() {
    if (!session) return;
    if (blockedByPendingSales()) return;
    if (isEmployee) {
      try {
        const active = await api("/shifts/active", {}, session.token);
        if (active) {
          const shouldEnd = await confirmAction({
            title: "Jornada activa",
            message: "Tienes una jornada activa. ¿Planeas terminarla antes de cerrar sesion?",
            confirmText: "Si, terminar jornada",
            cancelText: "No, cerrar sesion"
          });
          if (shouldEnd) {
            setView("shifts");
            return;
          }
          saveSession(null);
          return;
        }
      } catch {
        setError("No se pudo validar la jornada antes de cerrar sesion.");
        return;
      }
    }
    saveSession(null);
  }

  function goToShiftFromNotice() {
    if (blockedByPendingSales()) return;
    setWorkNotice(null);
    setView("shifts");
  }

  if (!session) return <Login onLogin={saveSession} theme={theme} setTheme={setTheme} />;

  const visibleNav = nav.filter(([, , , permissions]) => canAccess(session.user, permissions));
  const activeView = visibleNav.some(([id]) => id === view) ? view : visibleNav[0]?.[0] ?? "sales";

  if (activeView !== view) {
    window.setTimeout(() => setView(activeView), 0);
  }

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <BrandLogo size={52} />
          <div>
            <strong>PoLa Causa</strong>
            <small>Ventas, inventario y caja</small>
          </div>
        </div>
        <nav>
          {visibleNav.map(([id, Icon, label]) => (
            <button
              className={activeView === id ? "active" : ""}
              key={id}
              onClick={() => navigate(id)}
              title={label}
            >
              <Icon size={19} />
              <span>{label}</span>
            </button>
          ))}
        </nav>
      </aside>

      <main>
        <header className="topbar">
          <div>
            <p className="eyebrow">Todo sea po&apos;la causa</p>
            <h1>{visibleNav.find(([id]) => id === activeView)?.[2] ?? "Panel"}</h1>
          </div>
          <div className="top-actions">
            <button className="icon-button" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
              {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <div className="user-pill">
              <span>{session.user.name}</span>
              <small>{session.user.role}</small>
            </div>
            <button className="icon-button" onClick={requestLogout}>
              <LogOut size={18} />
            </button>
          </div>
        </header>

        {error && (
          <NoticeModal kind="error" title="No se pudo completar la accion" message={error} onClose={() => setError("")} />
        )}
        {success && (
          <NoticeModal kind="success" title="Accion completada" message={success} onClose={() => setSuccess("")} />
        )}
        {loading && <Loader />}

        <section className="workspace">
          {activeView === "dashboard" && (
            <DashboardView token={session.token} currentUser={session.user} confirm={confirmAction} setError={setError} setSuccess={setSuccess} setLoading={setLoading} />
          )}
          {activeView === "inventory" && (
            <Inventory token={session.token} currentUser={session.user} confirm={confirmAction} setError={setError} setSuccess={setSuccess} setLoading={setLoading} />
          )}
          {activeView === "sales" && (
            <Sales token={session.token} currentUser={session.user} confirm={confirmAction} setError={setError} setSuccess={setSuccess} setLoading={setLoading} onPendingChange={setSalesPending} />
          )}
          {activeView === "accounting" && (
            <Accounting token={session.token} currentUser={session.user} confirm={confirmAction} setError={setError} setSuccess={setSuccess} setLoading={setLoading} />
          )}
          {activeView === "users" && (
            <UsersView token={session.token} currentUser={session.user} confirm={confirmAction} setError={setError} setSuccess={setSuccess} setLoading={setLoading} />
          )}
          {activeView === "shifts" && (
            <Shifts token={session.token} currentUser={session.user} confirm={confirmAction} setError={setError} setSuccess={setSuccess} setLoading={setLoading} />
          )}
        </section>
      </main>
      {confirmDialog && (
        <ConfirmModal
          options={confirmDialog}
          onCancel={() => closeConfirm(false)}
          onConfirm={() => closeConfirm(true)}
        />
      )}
      {workNotice && (
        <WorkNoticeModal
          type={workNotice}
          onConfirm={goToShiftFromNotice}
        />
      )}
    </div>
  );
}

// Numeros pseudoaleatorios fijos (no cambian entre renders).
function seeded(index: number, n: number) {
  const x = Math.sin(index * 12.9898 + n * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

// Nubes de humo del login.
const SMOKE_PUFFS = Array.from({ length: 16 }, (_, index) => ({
  x: Math.round(seeded(index, 1) * 100),
  size: Math.round(160 + seeded(index, 2) * 240),
  duration: +(9 + seeded(index, 3) * 9).toFixed(1),
  delay: -+(seeded(index, 4) * 16).toFixed(1),
  drift: Math.round((seeded(index, 5) - 0.5) * 260),
  opacity: +(0.35 + seeded(index, 6) * 0.4).toFixed(2)
}));

// Explosion del logo (estilo papa bomba): destello, bola de fuego, onda
// expansiva, chispas y fragmentos que salen disparados y humo que queda flotando.
type BurstKind = "spark" | "debris" | "smoke";
const BURST_PARTICLES = Array.from({ length: 38 }, (_, index) => {
  const seed = (n: number) => seeded(index, n);
  const kind: BurstKind = index % 3 === 0 ? "smoke" : index % 3 === 1 ? "spark" : "debris";
  const angle = (index / 38) * Math.PI * 2 + (seed(1) - 0.5) * 0.6;
  // Las chispas llegan mas lejos; el humo se queda cerca y crece.
  const distance = kind === "spark" ? 170 + seed(2) * 240 : kind === "debris" ? 120 + seed(2) * 200 : 50 + seed(2) * 110;
  return {
    kind,
    tx: Math.cos(angle) * distance,
    ty: Math.sin(angle) * distance * 0.85 - (kind === "smoke" ? 60 * seed(3) : 30 * seed(3)),
    size: kind === "smoke" ? 46 + seed(4) * 60 : kind === "spark" ? 3 + seed(4) * 4 : 5 + seed(4) * 9,
    delay: seed(5) * (kind === "smoke" ? 160 : 70),
    duration: kind === "smoke" ? 1300 + seed(6) * 700 : 550 + seed(6) * 450,
    spin: (seed(7) - 0.5) * 720,
    angle: (angle * 180) / Math.PI
  };
});

// scale: tamano relativo al logo del login (124px). startDelay: espera antes del
// estallido (en el login hay una anticipacion de 250ms; al mantener presionado ya
// hubo agitacion, asi que estalla de inmediato).
function LogoBurst({ scale = 1, startDelay = 250 }: { scale?: number; startDelay?: number }) {
  const sizeScale = Math.max(scale, 0.55);
  return (
    <div
      className="logo-burst"
      aria-hidden="true"
      style={{ "--bs": scale, "--burst-delay": `${startDelay}ms` } as React.CSSProperties}
    >
      <span className="burst-flash" />
      <span className="burst-fireball" />
      <span className="burst-ring" />
      <span className="burst-ring second" />
      {BURST_PARTICLES.map((particle, index) => (
        <i
          key={index}
          className={`burst-${particle.kind}`}
          style={
            {
              "--tx": `${(particle.tx * scale).toFixed(1)}px`,
              "--ty": `${(particle.ty * scale).toFixed(1)}px`,
              "--size": `${(particle.size * sizeScale).toFixed(1)}px`,
              "--delay": `${Math.round(startDelay + particle.delay)}ms`,
              "--dur": `${Math.round(particle.duration)}ms`,
              "--spin": `${Math.round(particle.spin)}deg`,
              "--angle": `${Math.round(particle.angle)}deg`
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
}

function Login({
  onLogin,
  theme,
  setTheme
}: {
  onLogin: (session: Session) => void;
  theme: string;
  setTheme: (theme: string) => void;
}) {
  // Sin credenciales precargadas: antes el formulario traia el usuario y la
  // contrasena del administrador escritos, tambien en produccion.
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [poured, setPoured] = useState(false);
  const [shaking, setShaking] = useState(false);
  const [exploding, setExploding] = useState(false);
  const sceneRef = useRef<HTMLDivElement>(null);

  // La cerveza sube al cargar (un frame despues, para que se vea la animacion).
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => setPoured(true));
    return () => window.cancelAnimationFrame(frame);
  }, []);

  // Nivel de la cerveza (% de la pantalla): sube con cada campo completo y
  // llena la pantalla mientras se valida el acceso.
  const level = loading ? 115 : !poured ? 0 : 24 + (email.trim() ? 9 : 0) + (password ? 9 : 0);

  // Inclinacion 3D del logo siguiendo el puntero.
  function tilt(event: ReactPointerEvent<HTMLDivElement>) {
    const scene = sceneRef.current;
    if (!scene || event.pointerType === "touch") return;
    const x = event.clientX / window.innerWidth - 0.5;
    const y = event.clientY / window.innerHeight - 0.5;
    // Inclinacion suave (max. 8 grados) para que el logo no se vea descentrado.
    scene.style.setProperty("--ry", `${(x * 16).toFixed(2)}deg`);
    scene.style.setProperty("--rx", `${(-y * 16).toFixed(2)}deg`);
  }

  function shakeLogo() {
    setShaking(false);
    window.requestAnimationFrame(() => setShaking(true));
    window.setTimeout(() => setShaking(false), 650);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!email.trim() || !password) {
      setError("Escribe tu usuario y tu contrasena.");
      shakeLogo();
      return;
    }
    setLoading(true);
    setError("");
    try {
      const session = await api<Session>("/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: email.trim(), password })
      });
      // Acceso correcto: el logo explota en espuma mientras la cerveza llena la
      // pantalla, y luego se entra. Con "reducir movimiento" se entra de una vez.
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (!reduceMotion) {
        setExploding(true);
        await new Promise((resolve) => window.setTimeout(resolve, 1250));
      }
      onLogin(session);
    } catch (err) {
      setError((err as Error).message);
      shakeLogo();
      setLoading(false);
    }
  }

  const title = "PoLa Causa";

  return (
    <div
      className={`login-scene ${loading ? "pouring" : ""} ${exploding ? "exploding" : ""}`}
      ref={sceneRef}
      onPointerMove={tilt}
      style={{ "--level": `${level}vh` } as React.CSSProperties}
    >
      {/* Humo: un banco denso abajo (sube con --level) y nubes que brotan,
          crecen, se desplazan y se disipan, como el humo de un gas lacrimogeno. */}
      <div className="login-smoke" aria-hidden="true">
        <div className="smoke-bank" />
        {SMOKE_PUFFS.map((puff, index) => (
          <i
            key={index}
            style={
              {
                "--x": `${puff.x}%`,
                "--s": `${puff.size}px`,
                "--d": `${puff.duration}s`,
                "--delay": `${puff.delay}s`,
                "--drift": `${puff.drift}px`,
                "--o": puff.opacity
              } as React.CSSProperties
            }
          />
        ))}
      </div>

      <button className="theme-float" onClick={() => setTheme(theme === "dark" ? "light" : "dark")} aria-label="Cambiar tema">
        {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
      </button>

      <form className="login-panel" onSubmit={submit} noValidate>
        <div className={`login-hero ${shaking ? "shaking" : ""}`}>
          <span className="login-halo" aria-hidden="true" />
          <span className="login-splash" aria-hidden="true" />
          <div className="login-tilt">
            <div className="login-drop">
              <BrandLogo size={124} />
            </div>
          </div>
          {exploding && <LogoBurst />}
        </div>
        <div className="login-title">
          <h1 aria-label={title}>
            {title.split("").map((letter, index) => (
              <span key={index} style={{ "--i": index } as React.CSSProperties} aria-hidden="true">
                {letter === " " ? " " : letter}
              </span>
            ))}
          </h1>
          <small>Control total de barra, caja e inventario</small>
        </div>
        <label>
          Usuario de acceso
          <input
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            autoComplete="username"
            placeholder="tu@correo.com"
            autoFocus
          />
        </label>
        <label>
          Contrasena
          <PasswordInput value={password} onChange={setPassword} />
        </label>
        {error && <p className="form-error">{error}</p>}
        <button className="primary login-submit" disabled={loading}>
          {loading ? "Abriendo paso..." : "Entrar"}
        </button>
      </form>
    </div>
  );
}

function DashboardView(props: ViewProps) {
  const [data, setData] = useState<Dashboard | null>(null);
  const [period, setPeriod] = useState<Period>("all");

  async function refresh() {
    await loadData(`/accounting/dashboard?period=${period}&scope=panel`, props, setData);
  }

  useEffect(() => {
    refresh();
  }, [period]);

  async function saveRecords() {
    const confirmed = await props.confirm({
      title: "Guardar registros",
      message:
        "Se guardara un resumen con todos los datos del panel hasta este momento y el panel quedara en cero. Podras consultarlo en Contabilidad → Resumenes.",
      confirmText: "Guardar y limpiar",
      cancelText: "Cancelar"
    });
    if (!confirmed) return;
    const ok = await mutate(props, "/accounting/closures", { method: "POST", body: JSON.stringify({ scope: "panel" }) }, refresh);
    if (ok) props.setSuccess("Registros guardados. El panel se limpio y el resumen quedo en Contabilidad → Resumenes.");
  }

  async function deleteProductivity(item: Dashboard["productivity"][number]) {
    const confirmed = await props.confirm({
      title: "Eliminar productividad",
      message: `Quitar del panel la productividad de "${item.name}". Las ventas y la contabilidad no se borraran.`,
      confirmText: "Eliminar",
      cancelText: "Cancelar",
      tone: "danger"
    });
    if (!confirmed) return;
    const ok = await mutate(props, `/accounting/productivity/${item.id}`, { method: "DELETE" }, refresh);
    if (ok) props.setSuccess("Dato de productividad eliminado del panel.");
  }

  if (!data) return <Empty title="Preparando indicadores" />;
  const net = data.totals.income - data.totals.expenses + data.totals.balance_adjustments;

  return (
    <div className="grid-stack">
      <div className="dashboard-head">
        <PeriodFilter value={period} onChange={setPeriod} />
        <div className="closure-box">
          <small>
            {data.lastClosure
              ? `Ultimo cierre de registros: ${formatDateTime(data.lastClosure.closed_at)}${data.lastClosure.closed_by_name ? ` · ${data.lastClosure.closed_by_name}` : ""}`
              : "Aun no se han guardado registros"}
          </small>
          <button className="primary" onClick={saveRecords}>
            <Save size={16} /> Guardar registros
          </button>
        </div>
      </div>
      <div className="metric-grid">
        <Metric label="Ingresos" value={money.format(data.totals.income)} />
        <Metric label="Egresos" value={money.format(data.totals.expenses)} />
        <Metric label="Descuadres" value={money.format(data.totals.balance_adjustments)} />
        <Metric label="Caja neta" value={money.format(net)} tone="gold" />
      </div>
      <div className="two-col">
        <Panel title="Productos estrella">
          <TopProductsPie items={data.topProducts} />
        </Panel>
        <Panel title="Productividad">
          <div className="productivity-list">
            {data.productivity.length === 0 && <Empty title="Sin datos de productividad" compact />}
            {data.productivity.map((item) => (
              <div className="action-row" key={item.id}>
                <div>
                  <strong>{item.name}</strong>
                  <small>{item.sales_count} ventas · {money.format(item.total)}</small>
                </div>
                <button className="icon-button danger-action" onClick={() => deleteProductivity(item)} title="Eliminar del panel">
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
          </div>
        </Panel>
      </div>
      <div className="two-col">
        <Panel title="Alertas de inventario">
          <StockAlerts products={data.lowStock} />
        </Panel>
        <Panel title="Movimiento contable">
          <div className="scroll-list">
            {data.moneyFlow.map((flow, index) => (
              <Row key={`${flow.created_at}-${index}`} left={`${flow.type} · ${flow.label}`} right={money.format(flow.amount)} />
            ))}
          </div>
        </Panel>
      </div>
    </div>
  );
}

// Nivel de alerta de inventario segun las unidades frente al stock minimo:
// rojo = agotado o la mitad del minimo o menos; naranja = bajo o en el minimo;
// verde = aun por encima del minimo pero cerca (hasta 1,5 veces).
type StockLevel = "critical" | "low" | "watch";

function stockLevel(stock: number, minStock: number): StockLevel {
  if (stock <= 0 || (minStock > 0 && stock <= minStock * 0.5)) return "critical";
  if (stock <= minStock) return "low";
  return "watch";
}

const stockLevelLabel: Record<StockLevel, string> = {
  critical: "Critico",
  low: "Bajo",
  watch: "Por vigilar"
};

function StockAlerts({ products }: { products: Product[] }) {
  if (products.length === 0) return <Empty title="Sin productos criticos" compact />;
  return (
    <div className="stock-alerts">
      {products.map((product) => {
        const stock = Number(product.stock);
        const min = Number(product.min_stock);
        const level = stockLevel(stock, min);
        // La barra compara las unidades con 1,5 veces el minimo (el tope de "por vigilar").
        const fill = Math.max(4, Math.min(100, (stock / Math.max(min * 1.5, 1)) * 100));
        return (
          <div className={`stock-alert ${level}`} key={product.id}>
            <span className="stock-icon" aria-hidden="true">{level === "critical" ? "!" : level === "low" ? "▼" : "•"}</span>
            <div className="stock-info">
              <strong>{product.name}</strong>
              <div className="stock-bar" aria-hidden="true">
                <i style={{ width: `${stock <= 0 ? 0 : fill}%` }} />
                {min > 0 && <b style={{ left: `${Math.min(100, (min / (min * 1.5)) * 100)}%` }} />}
              </div>
            </div>
            <div className="stock-figures">
              <span className="stock-badge">{stock <= 0 ? "Agotado" : stockLevelLabel[level]}</span>
              <small>{stock} de {min} min.</small>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// Paleta categorica validada (validate_palette.js del skill de dataviz): pasa
// separacion para daltonismo y vision normal en ambos temas. Los valores viven en
// styles.css (--pie-1..6, con su version para el tema claro). Orden fijo.
const PIE_SLOTS = 6;
const pieColor = (index: number) => `var(--pie-${(index % PIE_SLOTS) + 1})`;

function TopProductsPie({ items }: { items: Dashboard["topProducts"] }) {
  const [active, setActive] = useState<number | null>(null);
  const totalUnits = items.reduce((sum, item) => sum + item.quantity, 0);

  if (!items.length || totalUnits === 0) return <Empty title="Sin ventas registradas" compact />;

  // Donut en SVG: cada segmento es un arco del mismo circulo (stroke-dasharray),
  // separado del siguiente por 2px para que los colores no se fundan.
  const radius = 46;
  const circumference = 2 * Math.PI * radius;
  const gap = items.length > 1 ? 1.6 : 0;
  let cursor = 0;
  const segments = items.map((item, index) => {
    const length = (item.quantity / totalUnits) * circumference;
    const segment = { index, length, offset: cursor };
    cursor += length;
    return segment;
  });

  const focus = items[active ?? 0];
  const focusPercent = Math.round((focus.quantity / totalUnits) * 100);

  return (
    <div className="donut-panel" onMouseLeave={() => setActive(null)}>
      <div className="donut">
        <svg viewBox="0 0 120 120" role="img" aria-label="Participacion de los productos mas vendidos por unidades">
          <circle cx="60" cy="60" r={radius} className="donut-track" />
          {segments.map((segment) => (
            <circle
              key={segment.index}
              cx="60"
              cy="60"
              r={radius}
              className={`donut-segment ${active !== null && active !== segment.index ? "dimmed" : ""}`}
              style={{ stroke: pieColor(segment.index) }}
              strokeDasharray={`${Math.max(segment.length - gap, 0.1)} ${circumference}`}
              strokeDashoffset={-segment.offset}
              onMouseEnter={() => setActive(segment.index)}
              onClick={() => setActive(segment.index)}
            >
              <title>{`${items[segment.index].name}: ${Math.round((items[segment.index].quantity / totalUnits) * 100)}% · ${items[segment.index].quantity} uds`}</title>
            </circle>
          ))}
        </svg>
        <div className="donut-center" aria-live="polite">
          <strong>{focusPercent}%</strong>
          <small>{active === null ? "mas vendido" : `${focus.quantity} uds`}</small>
        </div>
      </div>
      <ul className="donut-legend">
        {items.map((item, index) => {
          const percent = Math.round((item.quantity / totalUnits) * 100);
          return (
            <li
              key={item.name}
              className={active === index ? "active" : active !== null ? "dimmed" : ""}
              onMouseEnter={() => setActive(index)}
              onClick={() => setActive(index)}
            >
              <span className="donut-dot" style={{ background: pieColor(index) }} />
              <span className="donut-name" title={item.name}>{item.name}</span>
              <span className="donut-percent">{percent}%</span>
              <span className="donut-meta">
                {item.quantity} uds · {money.format(item.total)}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

type ViewProps = {
  token: string;
  currentUser: Session["user"];
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  setError: (error: string) => void;
  setSuccess: (message: string) => void;
  setLoading: (loading: boolean) => void;
};

function explainRequired(label: string) {
  return `No se pudo guardar: completa el campo "${label}".`;
}

function numberInputValue(value: number) {
  return value === 0 ? "" : String(value);
}

function readNumberInput(value: string) {
  return value === "" ? 0 : Number(value);
}

function paymentLabel(method: string) {
  if (method === "cash") return "Efectivo";
  if (method === "transfer") return "Transferencia";
  if (method === "flexible") return "Flexible";
  if (method === "credit") return "Credito empleado";
  return method;
}

function productImageSrc(imageUrl?: string) {
  if (!imageUrl) return "";
  return imageUrl.startsWith("http") ? imageUrl : `${API_URL}${imageUrl}`;
}

function PeriodFilter({ value, onChange }: { value: Period; onChange: (period: Period) => void }) {
  return (
    <div className="period-filter">
      <button className={value === "all" ? "active" : ""} onClick={() => onChange("all")}>Todo</button>
      <button className={value === "day" ? "active" : ""} onClick={() => onChange("day")}>Dia</button>
      <button className={value === "week" ? "active" : ""} onClick={() => onChange("week")}>Semana</button>
      <button className={value === "month" ? "active" : ""} onClick={() => onChange("month")}>Mes</button>
    </div>
  );
}

async function loadData<T>(path: string, props: ViewProps, setter: (data: T) => void) {
  props.setLoading(true);
  props.setError("");
  try {
    setter(await api<T>(path, {}, props.token));
  } catch (err) {
    props.setError((err as Error).message);
  } finally {
    props.setLoading(false);
  }
}

function Inventory(props: ViewProps) {
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [stockMode, setStockMode] = useState("");
  const [form, setForm] = useState<ProductForm>(defaultProduct);
  const [formTouched, setFormTouched] = useState(false);
  const [image, setImage] = useState<File | null>(null);
  const [categoryForm, setCategoryForm] = useState({ name: "", color: "#f59e0b" });
  const [modal, setModal] = useState<"product" | "category" | null>(null);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const canManageProducts = props.currentUser.permissions.includes("all");

  async function refresh() {
    const qs = new URLSearchParams({ search, category, stockMode });
    await Promise.all([
      loadData(`/products?${qs.toString()}`, props, setProducts),
      loadData("/categories", props, setCategories)
    ]);
  }

  useEffect(() => {
    refresh();
  }, [search, category, stockMode]);

  const formErrors = useMemo(() => (formTouched ? validateProduct(form) : {}), [form, formTouched]);

  function updateForm(field: keyof ProductForm, value: string) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  async function submitProduct(event: FormEvent) {
    event.preventDefault();
    setFormTouched(true);
    if (Object.keys(validateProduct(form)).length > 0) return;
    const body = new FormData();
    Object.entries(form).forEach(([key, value]) => body.append(key, value.trim()));
    if (image) body.append("image", image);
    const ok = await mutate(
      props,
      editingProduct ? `/products/${editingProduct.id}` : "/products",
      { method: editingProduct ? "PUT" : "POST", body },
      refresh
    );
    if (ok) {
      props.setSuccess(editingProduct ? `Producto "${form.name.trim()}" actualizado.` : `Producto "${form.name.trim()}" creado.`);
      setForm(defaultProduct);
      setFormTouched(false);
      setImage(null);
      setEditingProduct(null);
      setModal(null);
    }
  }

  async function submitCategory(event: FormEvent) {
    event.preventDefault();
    if (!categoryForm.name.trim()) return props.setError(explainRequired("Nombre de la categoria"));
    const ok = await mutate(
      props,
      "/categories",
      { method: "POST", body: JSON.stringify(categoryForm) },
      refresh
    );
    if (ok) {
      setCategoryForm({ name: "", color: "#f59e0b" });
      setModal(null);
    }
  }

  function closeModal() {
    setModal(null);
    setEditingProduct(null);
    setForm(defaultProduct);
    setFormTouched(false);
    setImage(null);
    setCategoryForm({ name: "", color: "#f59e0b" });
  }

  function openProductModal(product?: Product) {
    if (product) {
      const optional = (value: number | undefined) => (Number(value ?? 0) === 0 ? "" : String(Number(value)));
      setEditingProduct(product);
      setForm({
        name: product.name,
        category_id: product.category_id ?? "",
        price: String(Number(product.price)),
        stock: String(Number(product.stock)),
        min_stock: String(Number(product.min_stock)),
        employee_discount_percent: optional(product.employee_discount_percent),
        cost: optional(product.cost)
      });
    } else {
      setEditingProduct(null);
      setForm(defaultProduct);
    }
    setFormTouched(false);
    setImage(null);
    setModal("product");
  }

  async function deleteCategory(cat: Category) {
    const productsCount = cat.products_count ?? 0;
    const message =
      productsCount > 0
        ? `La categoria "${cat.name}" tiene ${productsCount} producto(s). Si la eliminas, esos productos quedaran sin categoria.`
        : `Eliminar la categoria "${cat.name}".`;
    const confirmed = await props.confirm({
      title: "Eliminar categoria",
      message,
      confirmText: "Eliminar",
      cancelText: "Cancelar",
      tone: "danger"
    });
    if (!confirmed) return;
    await mutate(props, `/categories/${cat.id}`, { method: "DELETE" }, refresh);
    if (category === cat.id) setCategory("");
  }

  async function deleteProduct(product: Product) {
    const confirmed = await props.confirm({
      title: "Eliminar producto",
      message: `Eliminar "${product.name}" del inventario. No aparecera en ventas ni en el stock activo.`,
      confirmText: "Eliminar",
      cancelText: "Cancelar",
      tone: "danger"
    });
    if (!confirmed) return;
    const ok = await mutate(props, `/products/${product.id}`, { method: "DELETE" }, refresh);
    if (ok) props.setSuccess(`Producto "${product.name}" eliminado del inventario.`);
  }

  return (
    <div className="grid-stack">
      <div className="toolbelt">
        <label className="searchbox">
          <Search size={18} />
          <input placeholder="Buscar por nombre" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        <select value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">Todas las categorias</option>
          {categories.map((cat) => (
            <option key={cat.id} value={cat.id}>{cat.name}</option>
          ))}
        </select>
        <select value={stockMode} onChange={(e) => setStockMode(e.target.value)}>
          <option value="">Todo el stock</option>
          <option value="low">Stock bajo</option>
          <option value="out">Agotados</option>
        </select>
      </div>
      <Panel title="Acciones de inventario">
        <div className="inventory-actions">
          <button className="primary" onClick={() => openProductModal()}><Plus size={16} /> Nuevo producto</button>
          <button className="secondary" onClick={() => setModal("category")}><Plus size={16} /> Nueva categoria</button>
        </div>
        <div className="chip-list">
          {categories.map((cat) => (
            <button
              className="chip removable"
              key={cat.id}
              onClick={() => deleteCategory(cat)}
              style={{ "--tag": cat.color } as React.CSSProperties}
              title={`Eliminar ${cat.name}`}
            >
              <span>{cat.name} · {cat.products_count ?? 0}</span>
              <Trash2 size={14} />
            </button>
          ))}
        </div>
      </Panel>
      <div className="inventory-grid">
        {products.map((product) => (
          <article className="product-card" key={product.id}>
            <div className="product-image">
              {product.image_url ? <img src={productImageSrc(product.image_url)} alt={product.name} /> : <LogoMark />}
            </div>
            <div className="product-body">
              <span className="tag" style={{ "--tag": product.category_color ?? "#f59e0b" } as React.CSSProperties}>
                {product.category_name ?? "Sin categoria"}
              </span>
              <h3>{product.name}</h3>
              <p>Alerta de stock en {product.min_stock} uds</p>
              <div className="product-stats">
                <strong>{money.format(Number(product.price))}</strong>
                <span className={product.stock <= product.min_stock ? "danger" : ""}>{product.stock} uds</span>
              </div>
              {canManageProducts && (
                <div className="product-card-actions">
                  <button className="secondary product-edit" onClick={() => openProductModal(product)}><Edit3 size={16} /> Editar</button>
                  <button className="secondary danger-action product-edit" onClick={() => deleteProduct(product)}><Trash2 size={16} /> Eliminar</button>
                </div>
              )}
            </div>
          </article>
        ))}
      </div>
      {modal === "product" && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-panel">
            <div className="modal-head">
              <h2>{editingProduct ? "Editar producto" : "Nuevo producto"}</h2>
              <button className="icon-button" onClick={closeModal}>
                <X size={18} />
              </button>
            </div>
            <form className="dense-form" onSubmit={submitProduct} noValidate>
            <p className="form-hint">Los campos con <b>*</b> son obligatorios.</p>
            <label className={`field ${formErrors.name ? "invalid" : ""}`}>
              <span>Nombre del producto *</span>
              <input placeholder="Ej: Pilsen lata 330 ml" value={form.name} onChange={(e) => updateForm("name", e.target.value)} aria-invalid={!!formErrors.name} />
              {formErrors.name && <em className="field-error">{formErrors.name}</em>}
            </label>
            <label className={`field ${formErrors.category_id ? "invalid" : ""}`}>
              <span>Categoria *</span>
              <select value={form.category_id} onChange={(e) => updateForm("category_id", e.target.value)} aria-invalid={!!formErrors.category_id}>
                <option value="">Selecciona una categoria</option>
                {categories.map((cat) => <option key={cat.id} value={cat.id}>{cat.name}</option>)}
              </select>
              {formErrors.category_id ? (
                <em className="field-error">
                  {formErrors.category_id}
                  {categories.length === 0 ? " Primero crea una con \"Nueva categoria\"." : ""}
                </em>
              ) : null}
            </label>
            <label className={`field ${formErrors.price ? "invalid" : ""}`}>
              <span>Precio de venta *</span>
              <input type="number" min="0" step="100" placeholder="Ej: 6000" value={form.price} onChange={(e) => updateForm("price", e.target.value)} aria-invalid={!!formErrors.price} />
              {formErrors.price ? <em className="field-error">{formErrors.price}</em> : <small>Valor que paga el cliente.</small>}
            </label>
            <label className={`field ${formErrors.stock ? "invalid" : ""}`}>
              <span>Cantidad disponible *</span>
              <input type="number" min="0" step="1" placeholder="Ej: 24" value={form.stock} onChange={(e) => updateForm("stock", e.target.value)} aria-invalid={!!formErrors.stock} />
              {formErrors.stock && <em className="field-error">{formErrors.stock}</em>}
            </label>
            <label className={`field ${formErrors.min_stock ? "invalid" : ""}`}>
              <span>Alerta de stock minimo *</span>
              <input type="number" min="0" step="1" placeholder="Ej: 6" value={form.min_stock} onChange={(e) => updateForm("min_stock", e.target.value)} aria-invalid={!!formErrors.min_stock} />
              {formErrors.min_stock ? <em className="field-error">{formErrors.min_stock}</em> : <small>El panel avisa cuando llegue a este nivel.</small>}
            </label>
            <label className={`field ${formErrors.employee_discount_percent ? "invalid" : ""}`}>
              <span>Descuento para consumo empleado (%)</span>
              <input type="number" min="0" max="100" step="1" placeholder="Opcional. Ej: 15" value={form.employee_discount_percent} onChange={(e) => updateForm("employee_discount_percent", e.target.value)} />
              {formErrors.employee_discount_percent ? <em className="field-error">{formErrors.employee_discount_percent}</em> : <small>Se aplica cuando el empleado cobra como credito.</small>}
            </label>
            <label className={`field ${formErrors.cost ? "invalid" : ""}`}>
              <span>Costo de compra</span>
              <input type="number" min="0" step="100" placeholder="Opcional. Ej: 3500" value={form.cost} onChange={(e) => updateForm("cost", e.target.value)} />
              {formErrors.cost ? <em className="field-error">{formErrors.cost}</em> : <small>Sirve para calcular utilidad.</small>}
            </label>
            <label className="upload-button">
              <Upload size={16} />
              <span>{image ? image.name : "Imagen del producto"}</span>
              <input type="file" accept="image/*" onChange={(e) => setImage(e.target.files?.[0] ?? null)} />
            </label>
              <div className="modal-actions">
                <button type="button" className="secondary" onClick={closeModal}>Cancelar</button>
                <button className="primary"><Plus size={16} /> {editingProduct ? "Guardar producto" : "Crear producto"}</button>
              </div>
            </form>
          </div>
        </div>
      )}
      {modal === "category" && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-panel compact-modal">
            <div className="modal-head">
              <h2>Nueva categoria</h2>
              <button className="icon-button" onClick={closeModal}>
                <X size={18} />
              </button>
            </div>
            <form className="dense-form" onSubmit={submitCategory}>
            <label className="field">
              <span>Nombre de la categoria</span>
              <input placeholder="Ej: Nacionales, importadas, snacks" value={categoryForm.name} onChange={(e) => setCategoryForm({ ...categoryForm, name: e.target.value })} />
            </label>
            <label className="field color-field">
              <span>Color de etiqueta</span>
              <input type="color" value={categoryForm.color} onChange={(e) => setCategoryForm({ ...categoryForm, color: e.target.value })} />
            </label>
              <div className="modal-actions">
                <button type="button" className="secondary" onClick={closeModal}>Cancelar</button>
                <button className="primary"><Plus size={16} /> Crear categoria</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

async function mutate(props: ViewProps, path: string, options: RequestInit, after?: () => void | Promise<void>) {
  props.setLoading(true);
  props.setError("");
  props.setSuccess("");
  try {
    await api(path, options, props.token);
    await after?.();
    return true;
  } catch (err) {
    props.setError((err as Error).message);
    return false;
  } finally {
    props.setLoading(false);
  }
}

function saleLabel(sale: QuickSale) {
  return sale.items.map((item) => `${item.quantity} × ${item.product.name}`).join(", ");
}

// Precio por unidad segun la forma de pago (igual que el servidor: el credito de
// empleado aplica su descuento y se redondea a pesos enteros).
function priceFor(product: Product, method: QuickPaymentMethod) {
  return method === "credit"
    ? Math.round(Number(product.price) * (1 - Number(product.employee_discount_percent ?? 0) / 100))
    : Number(product.price);
}

// Una linea de "Ventas recientes": primero queda por cobrar (solo en pantalla) y
// se registra cuando el vendedor toca Efectivo o Transferencia.
type RecentLine =
  | { key: number; status: "pending"; product: Product; at: number }
  | { key: number; status: "paying"; product: Product; at: number }
  | { key: number; status: "paid"; product: Product; at: number; sale: QuickSale };

// Venta rapida en dos toques: tocar el producto lo pone en "Ventas recientes" y
// tocar Efectivo o Transferencia registra la venta (1 unidad = 1 venta, para poder
// anular una sola si hubo un error). Los productos se ordenan por tendencia.
function Sales(props: ViewProps & { onPendingChange: (count: number) => void }) {
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [lines, setLines] = useState<RecentLine[]>([]);
  const [taps, setTaps] = useState<Record<string, number>>({});
  const [voidTarget, setVoidTarget] = useState<QuickSale | null>(null);
  const [mySummary, setMySummary] = useState<MySalesSummary | null>(null);
  const nextKey = useRef(1);
  const isAdmin = props.currentUser.permissions.includes("all");
  const isEmployee = !isAdmin;

  // No se reordena mientras haya ventas por cobrar, para que nada se mueva bajo el dedo.
  const busy = useRef(false);
  busy.current = lines.some((line) => line.status !== "paid");
  const reorderTimer = useRef<number>();

  async function refreshMySummary() {
    try {
      setMySummary(await api<MySalesSummary>("/sales/mine/summary", {}, props.token));
    } catch {
      // El resumen es informativo; si falla se mantiene el anterior.
    }
  }

  async function refreshTrending() {
    refreshMySummary();
    if (busy.current) return;
    try {
      const fresh = await api<Product[]>("/products?sort=trending", {}, props.token);
      if (!busy.current) setProducts(fresh);
    } catch {
      // Si falla, se conserva el orden actual.
    }
  }

  function scheduleReorder(delay = 2000) {
    window.clearTimeout(reorderTimer.current);
    reorderTimer.current = window.setTimeout(refreshTrending, delay);
  }

  useEffect(() => {
    Promise.all([
      loadData("/products?sort=trending", props, setProducts),
      loadData("/categories", props, setCategories)
    ]);
    refreshMySummary();
    const interval = window.setInterval(() => scheduleReorder(0), 60_000);
    return () => {
      window.clearInterval(interval);
      window.clearTimeout(reorderTimer.current);
    };
  }, []);

  // Posicion de tendencia (1, 2, 3) de los productos con ventas recientes.
  const trendRank = useMemo(() => {
    const ranks: Record<string, number> = {};
    products
      .filter((product) => Number(product.recent_units ?? 0) > 0)
      .slice(0, 3)
      .forEach((product, index) => {
        ranks[product.id] = index + 1;
      });
    return ranks;
  }, [products]);

  const filteredProducts = useMemo(() => {
    const term = search.trim().toLowerCase();
    return products.filter((product) => {
      const matchesSearch = !term || product.name.toLowerCase().includes(term);
      const matchesCategory = !category || product.category_id === category;
      return matchesSearch && matchesCategory;
    });
  }, [products, search, category]);

  const pendingCount = useMemo(() => {
    const counts: Record<string, number> = {};
    lines.forEach((line) => {
      if (line.status !== "paid") counts[line.product.id] = (counts[line.product.id] ?? 0) + 1;
    });
    return counts;
  }, [lines]);
  const pendingLines = lines.filter((line) => line.status !== "paid").length;

  // Avisa al shell cuantas ventas faltan por cobrar (bloquea salir de Ventas) y,
  // si se intenta recargar o cerrar la pestana, el navegador pide confirmacion.
  useEffect(() => {
    props.onPendingChange(pendingLines);
    if (pendingLines === 0) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pendingLines]);

  useEffect(() => () => props.onPendingChange(0), []);
  const paidTotal = lines.reduce((sum, line) => sum + (line.status === "paid" ? line.sale.total : 0), 0);

  function adjustStock(productId: string, delta: number) {
    setProducts((list) => list.map((p) => (p.id === productId ? { ...p, stock: Number(p.stock) + delta } : p)));
  }

  // Toque 1: el producto queda en "Ventas recientes" por cobrar (aparta la unidad en pantalla).
  function addLine(product: Product) {
    if (Number(product.stock) <= 0) return;
    window.clearTimeout(reorderTimer.current);
    adjustStock(product.id, -1);
    const line: RecentLine = { key: nextKey.current++, status: "pending", product, at: Date.now() };
    setLines((current) => [line, ...current].slice(0, 80));
    setTaps((current) => ({ ...current, [product.id]: (current[product.id] ?? 0) + 1 }));
  }

  // Quitar una linea que aun no se cobro: no hay venta registrada, no requiere validacion.
  function discardLine(key: number) {
    const line = lines.find((item) => item.key === key);
    if (!line || line.status !== "pending") return;
    adjustStock(line.product.id, 1);
    setLines((current) => current.filter((item) => item.key !== key));
    scheduleReorder();
  }

  // Toque 2: Efectivo / Transferencia / Credito registra la venta de esa unidad.
  async function payLine(key: number, method: QuickPaymentMethod) {
    const line = lines.find((item) => item.key === key);
    if (!line || line.status !== "pending") return;
    setLines((current) => current.map((item) => (item.key === key ? { ...item, status: "paying" } : item)) as RecentLine[]);
    try {
      const result = await api<{ sales: Array<{ id: string; product_id: string; total: number }> }>(
        "/sales/units",
        { method: "POST", body: JSON.stringify({ payment_method: method, items: [{ product_id: line.product.id, quantity: 1 }] }) },
        props.token
      );
      const sale: QuickSale = {
        id: result.sales[0].id,
        items: [{ product: line.product, quantity: 1 }],
        total: Number(result.sales[0].total),
        method,
        at: Date.now()
      };
      setLines((current) =>
        current.map((item) => (item.key === key ? { key, status: "paid", product: line.product, at: item.at, sale } : item))
      );
      refreshMySummary();
    } catch (err) {
      setLines((current) => current.map((item) => (item.key === key ? { ...item, status: "pending" } : item)) as RecentLine[]);
      props.setError(`No se registro la venta de "${line.product.name}": ${(err as Error).message}`);
    } finally {
      scheduleReorder();
    }
  }

  // Venta ya registrada: el admin la anula directo; el vendedor pide anularla con motivo.
  async function undo(sale: QuickSale) {
    if (!isAdmin) {
      setVoidTarget(sale);
      return;
    }
    const confirmed = await props.confirm({
      title: "Anular venta",
      message: `Anular la venta "${saleLabel(sale)}" por ${money.format(sale.total)}. El stock vuelve al inventario y queda registrada en Contabilidad → Anulaciones.`,
      confirmText: "Anular",
      cancelText: "Cancelar",
      tone: "danger"
    });
    if (!confirmed) return;
    try {
      await api(`/sales/${sale.id}`, { method: "DELETE" }, props.token);
      setLines((current) => current.filter((line) => !(line.status === "paid" && line.sale.id === sale.id)));
      sale.items.forEach((item) => adjustStock(item.product.id, item.quantity));
      scheduleReorder();
      props.setSuccess("Venta anulada. El stock se devolvio al inventario.");
    } catch (err) {
      props.setError((err as Error).message);
    }
  }

  async function requestVoid(reason: string) {
    if (!voidTarget) return false;
    try {
      await api(`/sales/${voidTarget.id}/void-requests`, { method: "POST", body: JSON.stringify({ reason }) }, props.token);
      setLines((current) =>
        current.map((line) =>
          line.status === "paid" && line.sale.id === voidTarget.id ? { ...line, sale: { ...line.sale, voidRequested: true } } : line
        )
      );
      props.setSuccess("Solicitud de anulacion enviada. Un administrador debe validarla.");
      setVoidTarget(null);
      return true;
    } catch (err) {
      props.setError((err as Error).message);
      return false;
    }
  }

  return (
    <div className="two-col wide-left">
      <Panel title="Venta rapida">
        <p className="quick-hint">Toca un producto y luego elige Efectivo o Transferencia en "Ventas recientes".</p>
        <div className="toolbelt sales-toolbelt">
          <label className="searchbox">
            <Search size={18} />
            <input placeholder="Buscar producto" value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">Todas las categorias</option>
            {categories.map((cat) => (
              <option key={cat.id} value={cat.id}>{cat.name}</option>
            ))}
          </select>
        </div>
        <div className="sale-products">
          {filteredProducts.map((product) => (
            <button
              key={product.id}
              onClick={() => addLine(product)}
              disabled={Number(product.stock) <= 0}
              title={`Vender 1 ${product.name}`}
            >
              <ProductThumb product={product} />
              {trendRank[product.id] && (
                <i className={`trend-badge rank-${trendRank[product.id]}`} title={`${product.recent_units} vendidas en los ultimos 30 dias`}>
                  #{trendRank[product.id]} · {product.recent_units} vendidas
                </i>
              )}
              <span>{product.name}</span>
              <small>{money.format(Number(product.price))} · {Number(product.stock) <= 0 ? "Agotado" : `${product.stock} uds`}</small>
              {!!pendingCount[product.id] && <strong className="pending-text">{pendingCount[product.id]} por cobrar</strong>}
              {!!taps[product.id] && (
                <em className="sale-pop" key={taps[product.id]} aria-hidden="true">+1</em>
              )}
            </button>
          ))}
          {filteredProducts.length === 0 && <p className="empty-state">No hay productos que coincidan con el filtro.</p>}
        </div>
      </Panel>
      <Panel title="Ventas recientes">
        <div className="checkout">
          <div>
            <small>
              {pendingLines > 0 ? `${pendingLines} por cobrar · ` : ""}
              {lines.length - pendingLines} cobradas en esta sesion
            </small>
            <strong>{money.format(paidTotal)}</strong>
          </div>
        </div>
        <div className="scroll-list recent-sales">
          {lines.length === 0 && <p className="empty-state">Toca un producto para venderlo.</p>}
          {lines.map((line) => (
            <div className={`recent-line ${line.status}`} key={line.key}>
              <ProductThumb product={line.product} />
              <div className="recent-info">
                <strong>1 × {line.product.name}</strong>
                <small>
                  {formatTime(line.at)}
                  {line.status === "paid"
                    ? ` · ${paymentLabel(line.sale.method)}${line.sale.voidRequested ? " · Anulacion pendiente" : ""}`
                    : " · Por cobrar"}
                </small>
              </div>
              <b>{money.format(line.status === "paid" ? line.sale.total : Number(line.product.price))}</b>
              {line.status === "paid" ? (
                line.sale.voidRequested ? (
                  <span className="status" title="Esperando validacion del administrador">Pendiente</span>
                ) : (
                  <button
                    className="icon-button danger-action"
                    onClick={() => undo(line.sale)}
                    title={isAdmin ? "Anular esta venta" : "Solicitar anulacion de esta venta"}
                  >
                    <Undo2 size={16} />
                  </button>
                )
              ) : (
                <button className="icon-button danger-action" onClick={() => discardLine(line.key)} disabled={line.status === "paying"} title="Quitar (aun no se ha cobrado)">
                  <X size={16} />
                </button>
              )}
              {line.status !== "paid" && (
                <div className="line-pay">
                  <button className="pay-cash" onClick={() => payLine(line.key, "cash")} disabled={line.status === "paying"}>
                    Efectivo
                  </button>
                  <button className="pay-transfer" onClick={() => payLine(line.key, "transfer")} disabled={line.status === "paying"}>
                    Transferencia
                  </button>
                  {isEmployee && (
                    <button className="pay-credit" onClick={() => payLine(line.key, "credit")} disabled={line.status === "paying"}>
                      Credito
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="my-summary">
          <div className="my-summary-head">
            <h3>Resumen de mis ventas</h3>
            <small>{mySummary?.since ? `Turno desde ${formatDateTime(mySummary.since)}` : "Turno actual"}</small>
          </div>
          {!mySummary || mySummary.items.length === 0 ? (
            <p className="empty-state">Aun no tienes ventas en este turno.</p>
          ) : (
            <table className="summary-table">
              <thead>
                <tr>
                  <th>Producto</th>
                  <th>Cant.</th>
                  <th>Precio unit.</th>
                  <th>Total</th>
                </tr>
              </thead>
              <tbody>
                {mySummary.items.map((item) => (
                  <tr key={`${item.product_name}-${item.unit_price}`}>
                    <td>{item.product_name}</td>
                    <td>{item.quantity}</td>
                    <td>{money.format(item.unit_price)}</td>
                    <td>{money.format(item.total)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td>Total · {mySummary.sales_count} ventas</td>
                  <td>{mySummary.items.reduce((sum, item) => sum + item.quantity, 0)}</td>
                  <td />
                  <td>{money.format(mySummary.total)}</td>
                </tr>
              </tfoot>
            </table>
          )}
        </div>
      </Panel>
      {voidTarget && (
        <VoidRequestModal sale={voidTarget} onCancel={() => setVoidTarget(null)} onSubmit={requestVoid} />
      )}
    </div>
  );
}

function VoidRequestModal({
  sale,
  onCancel,
  onSubmit
}: {
  sale: QuickSale;
  onCancel: () => void;
  onSubmit: (reason: string) => Promise<boolean>;
}) {
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [sending, setSending] = useState(false);
  const error = !reason.trim()
    ? "Escribe el motivo de la anulacion."
    : reason.trim().length < 5
      ? "El motivo debe tener minimo 5 caracteres."
      : "";

  async function submit(event: FormEvent) {
    event.preventDefault();
    setTouched(true);
    if (error) return;
    setSending(true);
    await onSubmit(reason.trim());
    setSending(false);
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="confirm-panel">
        <div className="modal-head">
          <h2>Solicitar anulacion</h2>
          <button className="icon-button" onClick={onCancel}><X size={18} /></button>
        </div>
        <form className="grid-stack" onSubmit={submit} noValidate>
          <p className="void-sale-info">
            <strong>{saleLabel(sale)}</strong> · {money.format(sale.total)} · {formatTime(sale.at)} · {paymentLabel(sale.method)}
          </p>
          <label className={`field ${touched && error ? "invalid" : ""}`}>
            <span>Motivo de la anulacion *</span>
            <textarea
              rows={3}
              maxLength={500}
              placeholder="Ej: toque el producto por error, el cliente no se lo llevo"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              aria-invalid={touched && !!error}
              autoFocus
            />
            {touched && error ? (
              <em className="field-error">{error}</em>
            ) : (
              <small>Un administrador debe validar la anulacion. Mientras tanto la venta sigue registrada.</small>
            )}
          </label>
          <div className="confirm-actions">
            <button type="button" className="secondary" onClick={onCancel}>Cancelar</button>
            <button className="primary" disabled={sending}>{sending ? "Enviando..." : "Enviar solicitud"}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

function ProductThumb({ product }: { product: Product }) {
  return (
    <div className="sale-product-thumb">
      {product.image_url ? <img src={productImageSrc(product.image_url)} alt={product.name} /> : <LogoMark />}
    </div>
  );
}

function AccountingGeneral(props: ViewProps) {
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [expenseTypes, setExpenseTypes] = useState<ExpenseType[]>([]);
  const [credits, setCredits] = useState<EmployeeCredit[]>([]);
  const [cashRegister, setCashRegister] = useState<CashRegisterInfo | null>(null);
  const [period, setPeriod] = useState<Period>("all");
  const [expense, setExpense] = useState<{ concept: string; amount: number; type_id: string; payment_source: "" | "cash" | "transfer" }>({
    concept: "",
    amount: 0,
    type_id: "",
    payment_source: ""
  });
  const [typeForm, setTypeForm] = useState({ name: "", color: "#38bdf8" });
  const [cashModal, setCashModal] = useState<"base" | "close" | null>(null);
  const [cashAmount, setCashAmount] = useState("");
  const [cashNotes, setCashNotes] = useState("");
  const [creditToPay, setCreditToPay] = useState<EmployeeCredit | null>(null);
  const [creditMethod, setCreditMethod] = useState<"cash" | "transfer">("cash");
  const isAdmin = props.currentUser.permissions.includes("all");

  async function refresh() {
    props.setLoading(true);
    props.setError("");
    try {
      const [dashboardData, typesData, creditsData, cashData] = await Promise.all([
        api<Dashboard>(`/accounting/dashboard?period=${period}&scope=accounting`, {}, props.token),
        api<ExpenseType[]>("/accounting/expense-types", {}, props.token),
        api<EmployeeCredit[]>(`/accounting/employee-credits?period=${period}&scope=accounting`, {}, props.token),
        api<CashRegisterInfo>("/accounting/cash-register/today", {}, props.token)
      ]);
      setDashboard(dashboardData);
      setExpenseTypes(typesData);
      setCredits(creditsData);
      setCashRegister(cashData);
      setExpense((current) => ({ ...current, type_id: current.type_id || typesData[0]?.id || "" }));
    } catch (err) {
      props.setError((err as Error).message);
    } finally {
      props.setLoading(false);
    }
  }

  useEffect(() => {
    refresh();
  }, [period]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!expense.concept.trim()) return props.setError(explainRequired("Concepto del egreso"));
    if (expense.amount <= 0) return props.setError("No se pudo guardar el egreso: el valor debe ser mayor a 0.");
    if (!expense.type_id) return props.setError("No se pudo guardar el egreso: selecciona un tipo de egreso.");
    if (!expense.payment_source) {
      return props.setError("No se pudo guardar el egreso: indica si se pago con efectivo de la caja o por transferencia.");
    }
    const ok = await mutate(
      props,
      "/accounting/expenses",
      { method: "POST", body: JSON.stringify(expense) },
      refresh
    );
    if (ok) {
      props.setSuccess(
        expense.payment_source === "cash"
          ? `Egreso guardado. Se descontaron ${money.format(expense.amount)} del efectivo esperado en caja.`
          : "Egreso guardado como pago por transferencia (no afecta el efectivo de caja)."
      );
      setExpense({ concept: "", amount: 0, type_id: expenseTypes[0]?.id ?? "", payment_source: "" });
    }
  }

  async function submitType(event: FormEvent) {
    event.preventDefault();
    if (!typeForm.name.trim()) return props.setError(explainRequired("Nombre del tipo de egreso"));
    const ok = await mutate(
      props,
      "/accounting/expense-types",
      { method: "POST", body: JSON.stringify(typeForm) },
      refresh
    );
    if (ok) setTypeForm({ name: "", color: "#38bdf8" });
  }

  async function deleteType(type: ExpenseType) {
    const count = type.expenses_count ?? 0;
    const message =
      count > 0
        ? `El tipo "${type.name}" tiene ${count} egreso(s). Si lo eliminas, esos egresos quedaran sin tipo dinamico.`
        : `Eliminar el tipo de egreso "${type.name}".`;
    const confirmed = await props.confirm({
      title: "Eliminar tipo de egreso",
      message,
      confirmText: "Eliminar",
      cancelText: "Cancelar",
      tone: "danger"
    });
    if (!confirmed) return;
    await mutate(props, `/accounting/expense-types/${type.id}`, { method: "DELETE" }, refresh);
    if (expense.type_id === type.id) setExpense((current) => ({ ...current, type_id: "" }));
  }

  // "Guardar registros" de Contabilidad: igual que el del Panel pero con su propio
  // historial. Limpia el libro de caja y los totales; la caja del turno y los
  // creditos pendientes siguen visibles.
  async function saveRecords() {
    const confirmed = await props.confirm({
      title: "Guardar registros de contabilidad",
      message:
        "Se guardara un resumen con el libro de caja, los totales y los creditos hasta este momento, y la contabilidad quedara en cero. La caja del turno y los creditos pendientes no se borran. Podras consultarlo en Contabilidad → Resumenes.",
      confirmText: "Guardar y limpiar",
      cancelText: "Cancelar"
    });
    if (!confirmed) return;
    const ok = await mutate(
      props,
      "/accounting/closures",
      { method: "POST", body: JSON.stringify({ scope: "accounting" }) },
      refresh
    );
    if (ok) props.setSuccess("Registros de contabilidad guardados. El resumen quedo en Contabilidad → Resumenes.");
  }

  function payCredit(credit: EmployeeCredit) {
    setCreditMethod("cash");
    setCreditToPay(credit);
  }

  async function submitCreditPayment(event: FormEvent) {
    event.preventDefault();
    if (!creditToPay) return;
    const ok = await mutate(
      props,
      `/accounting/employee-credits/${creditToPay.id}/pay`,
      { method: "POST", body: JSON.stringify({ payment_method: creditMethod }) },
      refresh
    );
    if (ok) {
      props.setSuccess(
        `Credito de ${creditToPay.user_name} marcado como pagado (${creditMethod === "cash" ? "efectivo: entra a la caja" : "transferencia"}).`
      );
      setCreditToPay(null);
    }
  }

  function openCashModal(next: "base" | "close") {
    setCashModal(next);
    setCashNotes("");
    // El cierre arranca vacio a proposito: se debe digitar lo que se conto.
    setCashAmount(next === "base" && cashRegister?.register ? String(Number(cashRegister.register.base_amount)) : "");
  }

  async function submitCash(event: FormEvent) {
    event.preventDefault();
    if (!cashModal) return;
    if (cashAmount.trim() === "" || !(Number(cashAmount) >= 0)) {
      return props.setError(cashModal === "base" ? "Ingresa el valor de la base de caja." : "Ingresa el efectivo que contaste en la caja.");
    }
    const path = cashModal === "base" ? "/accounting/cash-register/base" : "/accounting/cash-register/close";
    const body =
      cashModal === "base"
        ? { base_amount: Number(cashAmount) }
        : { closing_amount: Number(cashAmount), notes: cashNotes.trim() || null };
    let result: { summary?: { discrepancy?: number; expected_cash?: number }; review_status?: string } | null = null;
    props.setLoading(true);
    try {
      result = await api(path, { method: "POST", body: JSON.stringify(body) }, props.token);
      setCashModal(null);
      await refresh();
    } catch (err) {
      props.setError((err as Error).message);
      return;
    } finally {
      props.setLoading(false);
    }
    if (cashModal === "close" && result?.review_status === "pending") {
      const discrepancy = Number(result?.summary?.discrepancy ?? 0);
      props.setSuccess(
        `Caja cerrada${discrepancy === 0 ? " y cuadrada" : ` con ${discrepancy < 0 ? "faltante" : "sobrante"} de ${money.format(Math.abs(discrepancy))}`}. El cierre quedo pendiente de validacion por un administrador.`
      );
    } else if (cashModal === "close") {
      const discrepancy = Number(result?.summary?.discrepancy ?? 0);
      props.setSuccess(
        discrepancy === 0
          ? "Caja cerrada y cuadrada. El cierre quedo guardado en Contabilidad → Cierres de caja."
          : `Caja cerrada con ${discrepancy < 0 ? "faltante" : "sobrante"} de ${money.format(Math.abs(discrepancy))}. Quedo registrado en Contabilidad → Cierres de caja.`
      );
    } else {
      props.setSuccess(`Base de caja guardada: ${money.format(Number(cashAmount))}.`);
    }
  }

  const summary = cashRegister?.summary;

  return (
    <div className="accounting-layout">
      <div className="accounting-filter dashboard-head">
        <PeriodFilter value={period} onChange={setPeriod} />
        <div className="closure-box">
          <small>
            {dashboard?.lastClosure
              ? `Ultimo cierre de registros: ${formatDateTime(dashboard.lastClosure.closed_at)}${dashboard.lastClosure.closed_by_name ? ` · ${dashboard.lastClosure.closed_by_name}` : ""}`
              : "Aun no se han guardado registros de contabilidad"}
          </small>
          {isAdmin && (
            <button className="primary" onClick={saveRecords}>
              <Save size={16} /> Guardar registros
            </button>
          )}
        </div>
      </div>
      <Panel title="Caja del turno">
        <p className="cash-period">
          {cashRegister?.period_start
            ? `Turno en curso desde el ultimo cierre: ${formatDateTime(cashRegister.period_start)}`
            : "Turno en curso: aun no se ha hecho ningun cierre de caja."}
          {cashRegister?.lastClosing && (
            <>
              {" "}· Ultimo cierre {cashRegister.lastClosing.closed_by_name ? `por ${cashRegister.lastClosing.closed_by_name}` : ""}
              {cashRegister.lastClosing.review_status === "pending" ? " (pendiente de validar)" : ""}
              {isAdmin && Number(cashRegister.lastClosing.discrepancy) !== 0
                ? ` con ${Number(cashRegister.lastClosing.discrepancy) < 0 ? "faltante" : "sobrante"} de ${money.format(Math.abs(Number(cashRegister.lastClosing.discrepancy)))}`
                : ""}
            </>
          )}
        </p>
        <div className="cash-register-grid">
          <Metric label="Base del turno" value={money.format(Number(summary?.base_amount ?? 0))} />
          <Metric
            label={isAdmin ? "Efectivo esperado" : "Efectivo que debe haber en caja"}
            value={money.format(Number(summary?.expected_cash ?? 0))}
            tone="gold"
          />
          <Metric label="Transferencias" value={money.format(Number(summary?.transfer_sales ?? 0) + Number(summary?.paid_credits_transfer ?? 0))} />
          {isAdmin ? (
            <Metric label="Creditos pendientes" value={money.format(Number(summary?.pending_credits ?? 0))} />
          ) : (
            <Metric label="Ventas del turno" value={String(summary?.sales_count ?? 0)} />
          )}
        </div>
        <div className="cash-breakdown">
          <span>Ventas en efectivo: {money.format(Number(summary?.cash_sales ?? 0))}</span>
          <span>Creditos pagados en efectivo: {money.format(Number(summary?.paid_credits ?? 0))}</span>
          <span>Egresos pagados con caja: −{money.format(Number(summary?.expenses ?? 0))}</span>
          <span>Ventas a credito (no entran a caja): {money.format(Number(summary?.credit_sales ?? 0))}</span>
        </div>
        <div className="section-actions">
          {isAdmin && <button className="secondary" onClick={() => openCashModal("base")}>Base de caja</button>}
          <button className="primary" onClick={() => openCashModal("close")}>Cierre de caja</button>
        </div>
      </Panel>
      <Panel title="Registrar egreso">
        <form className="dense-form" onSubmit={submit}>
          <label className="field">
            <span>Concepto del egreso</span>
            <input placeholder="Ej: compra a proveedor" value={expense.concept} onChange={(e) => setExpense({ ...expense, concept: e.target.value })} />
          </label>
          <label className="field">
            <span>Valor del egreso</span>
            <input type="number" min="0" step="100" placeholder="Ej: 25000" value={numberInputValue(expense.amount)} onChange={(e) => setExpense({ ...expense, amount: readNumberInput(e.target.value) })} />
          </label>
          <label className="field">
            <span>Tipo de egreso</span>
            <select value={expense.type_id} onChange={(e) => setExpense({ ...expense, type_id: e.target.value })}>
              <option value="">Selecciona un tipo</option>
              {expenseTypes.map((type) => (
                <option key={type.id} value={type.id}>{type.name}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>¿Con que se pago?</span>
            <select
              value={expense.payment_source}
              onChange={(e) => setExpense({ ...expense, payment_source: e.target.value as "" | "cash" | "transfer" })}
            >
              <option value="">Selecciona</option>
              <option value="cash">Efectivo de la caja</option>
              <option value="transfer">Transferencia / cuenta bancaria</option>
            </select>
            <small>Solo lo pagado con efectivo de la caja se descuenta del efectivo esperado.</small>
          </label>
          <button className="primary">Guardar egreso</button>
        </form>
      </Panel>
      <Panel title="Tipos de egreso">
        <form className="dense-form" onSubmit={submitType}>
          <label className="field">
            <span>Nombre del tipo</span>
            <input placeholder="Ej: Servicios, renta, proveedores" value={typeForm.name} onChange={(e) => setTypeForm({ ...typeForm, name: e.target.value })} />
          </label>
          <label className="field color-field">
            <span>Color de etiqueta</span>
            <input type="color" value={typeForm.color} onChange={(e) => setTypeForm({ ...typeForm, color: e.target.value })} />
          </label>
          <button className="primary"><Plus size={16} /> Crear tipo</button>
        </form>
        <div className="chip-list">
          {expenseTypes.map((type) => (
            <button
              className="chip removable"
              key={type.id}
              onClick={() => deleteType(type)}
              style={{ "--tag": type.color } as React.CSSProperties}
              title={`Eliminar ${type.name}`}
            >
              <span>{type.name} · {type.expenses_count ?? 0}</span>
              <Trash2 size={14} />
            </button>
          ))}
        </div>
      </Panel>
      <div className="accounting-books">
        <Panel title="Libro de caja">
          <div className="scroll-list cashbook-list">
            {dashboard?.moneyFlow.map((flow, index) => (
              <Row key={index} left={`${flow.type} · ${flow.label}`} right={money.format(flow.amount)} />
            ))}
          </div>
        </Panel>
        <Panel title={isAdmin ? "Creditos de empleados" : "Mis creditos"}>
          {!isAdmin && (
            <p className="cash-period">
              Debes en total: <strong>{money.format(Number(summary?.pending_credits ?? 0))}</strong>
            </p>
          )}
          <div className="scroll-list cashbook-list">
            {credits.length === 0 && <Empty title="Sin creditos en este periodo" compact />}
            {credits.map((credit) => (
              <div className="credit-row" key={credit.id}>
                <div>
                  <strong>{credit.user_name}</strong>
                  <small>
                    {new Date(credit.created_at).toLocaleDateString()} · {credit.status === "paid" ? "Pagado" : "Pendiente"}
                  </small>
                </div>
                <strong>{money.format(Number(credit.amount))}</strong>
                {credit.status === "pending" && isAdmin ? (
                  <button className="primary" onClick={() => payCredit(credit)}>Paz y salvo</button>
                ) : credit.status === "pending" ? (
                  <span className="status">Pendiente</span>
                ) : (
                  <span className="status active-status">Pagado</span>
                )}
              </div>
            ))}
          </div>
        </Panel>
      </div>
      {cashModal && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="confirm-panel">
            <div className="modal-head">
              <h2>{cashModal === "base" ? "Base de caja" : "Cierre de caja"}</h2>
              <button className="icon-button" onClick={() => setCashModal(null)}><X size={18} /></button>
            </div>
            <form className="grid-stack" onSubmit={submitCash} noValidate>
              <label className="field">
                <span>{cashModal === "base" ? "Base con la que arranca el turno" : "Efectivo contado en la caja *"}</span>
                <input
                  type="number"
                  min="0"
                  step="100"
                  placeholder={cashModal === "base" ? "Ej: 100000" : "Cuenta billetes y monedas"}
                  value={cashAmount}
                  onChange={(e) => setCashAmount(e.target.value)}
                  autoFocus
                />
                {cashModal === "close" && (
                  <small>
                    Debe haber en caja: {money.format(Number(summary?.expected_cash ?? 0))}. Digita lo que contaste, incluida la base.
                  </small>
                )}
              </label>
              {cashModal === "close" && (
                <label className="field">
                  <span>Observaciones</span>
                  <textarea rows={2} maxLength={500} placeholder="Opcional. Ej: se pago hielo en efectivo" value={cashNotes} onChange={(e) => setCashNotes(e.target.value)} />
                  <small>El cierre no se puede editar despues. Todo lo que pase luego entra al siguiente turno.</small>
                </label>
              )}
              <div className="confirm-actions">
                <button type="button" className="secondary" onClick={() => setCashModal(null)}>Cancelar</button>
                <button className="primary">{cashModal === "base" ? "Guardar base" : "Cerrar caja"}</button>
              </div>
            </form>
          </div>
        </div>
      )}
      {creditToPay && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="confirm-panel">
            <div className="modal-head">
              <h2>Paz y salvo</h2>
              <button className="icon-button" onClick={() => setCreditToPay(null)}><X size={18} /></button>
            </div>
            <form className="grid-stack" onSubmit={submitCreditPayment}>
              <p className="void-sale-info">
                Credito de <strong>{creditToPay.user_name}</strong> por <strong>{money.format(Number(creditToPay.amount))}</strong>
              </p>
              <label className="field">
                <span>¿Como pago el empleado?</span>
                <select value={creditMethod} onChange={(e) => setCreditMethod(e.target.value as "cash" | "transfer")}>
                  <option value="cash">Efectivo (entra a la caja)</option>
                  <option value="transfer">Transferencia</option>
                </select>
              </label>
              <div className="confirm-actions">
                <button type="button" className="secondary" onClick={() => setCreditToPay(null)}>Cancelar</button>
                <button className="primary">Marcar pagado</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

type AccountingTab = "general" | "closings" | "history" | "summaries" | "voids";

function CashClosings(props: ViewProps & { onChange: () => void }) {
  const [closings, setClosings] = useState<CashClosing[]>([]);
  const [toValidate, setToValidate] = useState<CashClosing | null>(null);
  const [notes, setNotes] = useState("");

  async function refresh() {
    await loadData("/accounting/cash-register/closings", props, setClosings);
    props.onChange();
  }

  useEffect(() => {
    refresh();
  }, []);

  async function validate(event: FormEvent) {
    event.preventDefault();
    if (!toValidate) return;
    const ok = await mutate(
      props,
      `/accounting/cash-register/closings/${toValidate.id}/validate`,
      { method: "POST", body: JSON.stringify({ notes: notes.trim() || null }) },
      refresh
    );
    if (ok) {
      props.setSuccess("Cierre validado. Quedo guardado en el historial de cierres.");
      setToValidate(null);
    }
  }

  if (closings.length === 0) return <Empty title="Aun no hay cierres de caja." />;

  const pending = closings.filter((closing) => closing.review_status === "pending");
  const validated = closings.filter((closing) => closing.review_status === "validated");
  const totalDiscrepancy = validated.reduce((sum, closing) => sum + Number(closing.discrepancy ?? 0), 0);

  return (
    <div className="grid-stack">
      <div className="metric-grid">
        <Metric label="Pendientes de validar" value={String(pending.length)} tone={pending.length ? "gold" : ""} />
        <Metric label="Cierres validados" value={String(validated.length)} />
        <Metric label="Validados con descuadre" value={String(validated.filter((c) => Number(c.discrepancy) !== 0).length)} />
        <Metric label="Descuadre acumulado" value={money.format(totalDiscrepancy)} tone={totalDiscrepancy < 0 ? "danger-metric" : ""} />
      </div>
      <Panel title={`Cierres por validar (${pending.length})`}>
        {pending.length === 0 && <Empty title="No hay cierres pendientes de validacion" compact />}
        <div className="grid-stack">
          {pending.map((closing) => (
            <ClosingCard
              key={closing.id}
              closing={closing}
              open
              actions={
                <div className="section-actions">
                  <button
                    className="primary"
                    onClick={() => {
                      setNotes("");
                      setToValidate(closing);
                    }}
                  >
                    Validar cierre
                  </button>
                </div>
              }
            />
          ))}
        </div>
      </Panel>
      <Panel title="Historial de cierres validados">
        {validated.length === 0 && <Empty title="Aun no hay cierres validados" compact />}
        <div className="grid-stack">
          {validated.map((closing) => (
            <ClosingCard key={closing.id} closing={closing} />
          ))}
        </div>
      </Panel>
      {toValidate && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="confirm-panel">
            <div className="modal-head">
              <h2>Validar cierre de caja</h2>
              <button className="icon-button" onClick={() => setToValidate(null)}><X size={18} /></button>
            </div>
            <form className="grid-stack" onSubmit={validate}>
              <p className="void-sale-info">
                Cierre del <strong>{formatDateTime(toValidate.closed_at)}</strong>
                {toValidate.closed_by_name ? ` por ${toValidate.closed_by_name}` : ""} · Contado{" "}
                <strong>{money.format(Number(toValidate.closing_amount ?? 0))}</strong> · Descuadre{" "}
                <strong>{money.format(Number(toValidate.discrepancy ?? 0))}</strong>
              </p>
              <label className="field">
                <span>Observaciones de la validacion</span>
                <textarea
                  rows={3}
                  maxLength={500}
                  placeholder="Opcional. Ej: faltante descontado al empleado, recontado y correcto"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
                <small>Una vez validado, el cierre pasa al historial y no se puede modificar.</small>
              </label>
              <div className="confirm-actions">
                <button type="button" className="secondary" onClick={() => setToValidate(null)}>Cancelar</button>
                <button className="primary">Validar</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function ClosingCard({ closing, open, actions }: { closing: CashClosing; open?: boolean; actions?: React.ReactNode }) {
  const s = closing.summary;
  const discrepancy = Number(closing.discrepancy ?? 0);
  return (
          <details className={`panel summary-card ${closing.review_status === "pending" ? "void-pending" : ""}`} open={open}>
            <summary>
              <div>
                <strong>Cierre del {formatDateTime(closing.closed_at)}</strong>
                <small>
                  {closing.period_start ? `Turno desde ${formatDateTime(closing.period_start)}` : "Desde el inicio de los registros"}
                  {closing.closed_by_name ? ` · Cerro ${closing.closed_by_name}` : ""}
                </small>
              </div>
              <div className="summary-figures">
                <span className={discrepancy === 0 ? "ok-text" : discrepancy < 0 ? "danger-text" : "warn-text"}>
                  {discrepancy === 0 ? "Cuadrada" : `${discrepancy < 0 ? "Faltante" : "Sobrante"} ${money.format(Math.abs(discrepancy))}`}
                </span>
                <strong>{money.format(Number(closing.closing_amount ?? 0))}</strong>
              </div>
            </summary>
            <div className="grid-stack summary-body">
              <div className="metric-grid">
                <Metric label="Base" value={money.format(Number(closing.base_amount ?? 0))} />
                <Metric label="Efectivo esperado" value={money.format(Number(closing.expected_cash ?? 0))} />
                <Metric label="Efectivo contado" value={money.format(Number(closing.closing_amount ?? 0))} tone="gold" />
                <Metric label="Descuadre" value={money.format(discrepancy)} tone={discrepancy === 0 ? "" : "danger-metric"} />
              </div>
              {!s && <p className="empty-state">Cierre hecho con la version anterior del sistema: no tiene detalle.</p>}
              {s && (
                <>
                  <div className="two-col">
                    <div>
                      <h3>Como se calculo el efectivo esperado</h3>
                      <Row left="Base del turno" right={money.format(s.base_amount)} />
                      <Row left="+ Ventas en efectivo" right={money.format(s.cash_sales)} />
                      <Row left="+ Creditos pagados en efectivo" right={money.format(s.paid_credits)} />
                      <Row left="− Egresos pagados con caja" right={money.format(s.expenses)} />
                      <Row left="= Efectivo esperado" right={money.format(s.expected_cash)} />
                    </div>
                    <div>
                      <h3>Fuera de la caja</h3>
                      <Row left="Ventas por transferencia" right={money.format(s.transfer_sales)} />
                      <Row left="Creditos pagados por transferencia" right={money.format(s.paid_credits_transfer)} />
                      <Row left="Ventas a credito de empleados" right={money.format(s.credit_sales)} />
                      <Row left="Egresos por transferencia" right={money.format(s.expenses_transfer)} />
                      <Row left="Ventas del turno" right={String(s.sales_count)} />
                    </div>
                  </div>
                  <div className="two-col">
                    <div>
                      <h3>Ventas por usuario</h3>
                      {s.by_seller.length === 0 && <Empty title="Sin ventas" compact />}
                      {s.by_seller.map((seller) => (
                        <Row
                          key={seller.name}
                          left={`${seller.name} · ${seller.sales_count} ventas`}
                          right={`Ef. ${money.format(seller.cash)} · Tr. ${money.format(seller.transfer)}${seller.credit ? ` · Cr. ${money.format(seller.credit)}` : ""}`}
                        />
                      ))}
                    </div>
                    <div>
                      <h3>Egresos del turno</h3>
                      {s.expense_list.length === 0 && <Empty title="Sin egresos" compact />}
                      {s.expense_list.map((item, index) => (
                        <Row
                          key={index}
                          left={`${formatTime(item.created_at)} · ${item.concept} · ${item.user_name} · ${item.payment_source === "cash" ? "caja" : "transferencia"}`}
                          right={money.format(item.amount)}
                        />
                      ))}
                    </div>
                  </div>
                  {s.notes && <p className="void-reason"><b>Observaciones de quien cerro:</b> {s.notes}</p>}
                </>
              )}
              {closing.review_status === "validated" ? (
                <p className="void-outcome">
                  <span className="status active-status">Validado</span>
                  <small>
                    {closing.validated_by_name ? `por ${closing.validated_by_name}` : ""}
                    {closing.validated_at ? ` · ${formatDateTime(closing.validated_at)}` : ""}
                  </small>
                </p>
              ) : (
                <p className="void-outcome">
                  <span className="status">Pendiente de validar</span>
                </p>
              )}
              {closing.validation_notes && (
                <p className="void-reason"><b>Observaciones de la validacion:</b> {closing.validation_notes}</p>
              )}
              {actions}
            </div>
          </details>
  );
}

function Accounting(props: ViewProps) {
  const [tab, setTab] = useState<AccountingTab>("general");
  const [pendingVoids, setPendingVoids] = useState(0);
  const isAdmin = props.currentUser.permissions.includes("all");

  const [pendingClosings, setPendingClosings] = useState(0);

  async function refreshPendingVoids() {
    if (!isAdmin) return;
    try {
      const pending = await api<VoidRequest[]>("/sales/void-requests?status=pending", {}, props.token);
      setPendingVoids(pending.length);
    } catch {
      // El contador es informativo; si falla no bloquea la vista.
    }
  }

  async function refreshPendingClosings() {
    if (!isAdmin) return;
    try {
      const closings = await api<CashClosing[]>("/accounting/cash-register/closings", {}, props.token);
      setPendingClosings(closings.filter((closing) => closing.review_status === "pending").length);
    } catch {
      // Informativo.
    }
  }

  useEffect(() => {
    refreshPendingVoids();
    refreshPendingClosings();
  }, []);

  return (
    <div className="grid-stack">
      {isAdmin && (
        <div className="tab-bar" role="tablist">
          <button role="tab" aria-selected={tab === "general"} className={tab === "general" ? "active" : ""} onClick={() => setTab("general")}>
            <ShieldCheck size={16} /> General
          </button>
          <button role="tab" aria-selected={tab === "closings"} className={tab === "closings" ? "active" : ""} onClick={() => setTab("closings")}>
            <ReceiptText size={16} /> Cierres de caja
            {pendingClosings > 0 && <span className="tab-badge" aria-label={`${pendingClosings} por validar`}>{pendingClosings}</span>}
          </button>
          <button role="tab" aria-selected={tab === "history"} className={tab === "history" ? "active" : ""} onClick={() => setTab("history")}>
            <History size={16} /> Historial de ventas
          </button>
          <button role="tab" aria-selected={tab === "summaries"} className={tab === "summaries" ? "active" : ""} onClick={() => setTab("summaries")}>
            <FileText size={16} /> Resumenes
          </button>
          <button role="tab" aria-selected={tab === "voids"} className={tab === "voids" ? "active" : ""} onClick={() => setTab("voids")}>
            <Undo2 size={16} /> Anulaciones
            {pendingVoids > 0 && <span className="tab-badge" aria-label={`${pendingVoids} pendientes`}>{pendingVoids}</span>}
          </button>
        </div>
      )}
      {(tab === "general" || !isAdmin) && <AccountingGeneral {...props} />}
      {isAdmin && tab === "closings" && <CashClosings {...props} onChange={refreshPendingClosings} />}
      {isAdmin && tab === "history" && <SalesHistory {...props} />}
      {isAdmin && tab === "summaries" && <Summaries {...props} />}
      {isAdmin && tab === "voids" && <VoidRequests {...props} onChange={refreshPendingVoids} />}
    </div>
  );
}

function SalesHistory(props: ViewProps) {
  const [users, setUsers] = useState<Array<{ id: string; name: string }>>([]);
  const [userId, setUserId] = useState("");
  const [period, setPeriod] = useState<Period>("day");
  const [sales, setSales] = useState<HistorySale[]>([]);

  useEffect(() => {
    loadData("/users", props, setUsers);
  }, []);

  useEffect(() => {
    const qs = new URLSearchParams({ period, user_id: userId });
    loadData(`/accounting/sales-history?${qs.toString()}`, props, setSales);
  }, [period, userId]);

  const totalSold = sales.reduce((sum, sale) => sum + Number(sale.total), 0);
  const units = sales.reduce((sum, sale) => sum + sale.items.reduce((acc, item) => acc + item.quantity, 0), 0);

  const byUser = useMemo(() => {
    const map = new Map<string, { name: string; count: number; total: number }>();
    sales.forEach((sale) => {
      const key = sale.user_id ?? "none";
      const entry = map.get(key) ?? { name: sale.user_name, count: 0, total: 0 };
      entry.count += 1;
      entry.total += Number(sale.total);
      map.set(key, entry);
    });
    return [...map.values()].sort((a, b) => b.total - a.total);
  }, [sales]);

  return (
    <div className="grid-stack">
      <div className="history-filters">
        <PeriodFilter value={period} onChange={setPeriod} />
        <select value={userId} onChange={(e) => setUserId(e.target.value)} aria-label="Usuario">
          <option value="">Todos los usuarios</option>
          {users.map((user) => (
            <option key={user.id} value={user.id}>{user.name}</option>
          ))}
        </select>
      </div>
      <div className="metric-grid">
        <Metric label="Ventas" value={String(sales.length)} />
        <Metric label="Unidades" value={String(units)} />
        <Metric label="Total vendido" value={money.format(totalSold)} tone="gold" />
        <Metric label="Promedio por venta" value={money.format(sales.length ? totalSold / sales.length : 0)} />
      </div>
      {!userId && byUser.length > 1 && (
        <Panel title="Ventas por usuario">
          {byUser.map((entry) => (
            <Row key={entry.name} left={`${entry.name} · ${entry.count} ventas`} right={money.format(entry.total)} />
          ))}
        </Panel>
      )}
      <Panel title={userId ? `Historial de ${users.find((u) => u.id === userId)?.name ?? "usuario"}` : "Historial de ventas"}>
        {sales.length === 0 && <Empty title="Sin ventas en este periodo" compact />}
        <div className="history-list">
          {sales.map((sale) => (
            <article className="history-sale" key={sale.id}>
              <header>
                <div>
                  <strong>{formatDateTime(sale.created_at)}</strong>
                  <small>{sale.user_name} · {paymentLabel(sale.payment_method)}</small>
                </div>
                <strong>{money.format(Number(sale.total))}</strong>
              </header>
              <ul>
                {sale.items.map((item, index) => (
                  <li key={index}>
                    <span>{item.quantity} × {item.product_name}</span>
                    <small>{money.format(item.unit_price)} c/u</small>
                    <b>{money.format(item.total)}</b>
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
        {sales.length >= 300 && <p className="empty-state">Se muestran las 300 ventas mas recientes. Usa el filtro de periodo para acotar.</p>}
      </Panel>
    </div>
  );
}

function VoidRequests(props: ViewProps & { onChange: () => void }) {
  const [requests, setRequests] = useState<VoidRequest[]>([]);

  async function refresh() {
    await loadData("/sales/void-requests", props, setRequests);
    props.onChange();
  }

  useEffect(() => {
    refresh();
  }, []);

  async function resolve(request: VoidRequest, approve: boolean) {
    const snapshot = request.sale_snapshot;
    const confirmed = await props.confirm({
      title: approve ? "Validar anulacion" : "Rechazar solicitud",
      message: approve
        ? `Se anulara la venta de ${snapshot.user_name} por ${money.format(snapshot.total)} y el stock volvera al inventario.`
        : `La venta de ${snapshot.user_name} por ${money.format(snapshot.total)} seguira registrada.`,
      confirmText: approve ? "Validar" : "Rechazar",
      cancelText: "Cancelar",
      tone: approve ? "danger" : "default"
    });
    if (!confirmed) return;
    const ok = await mutate(props, `/sales/void-requests/${request.id}/${approve ? "approve" : "reject"}`, { method: "POST" }, refresh);
    if (ok) props.setSuccess(approve ? "Anulacion validada. La venta se anulo y el stock se devolvio." : "Solicitud rechazada. La venta sigue registrada.");
  }

  const pending = requests.filter((request) => request.status === "pending");
  const resolved = requests.filter((request) => request.status !== "pending");

  return (
    <div className="grid-stack">
      <Panel title={`Solicitudes pendientes (${pending.length})`}>
        {pending.length === 0 && <Empty title="No hay anulaciones por validar" compact />}
        <div className="history-list">
          {pending.map((request) => (
            <article className="history-sale void-pending" key={request.id}>
              <VoidSaleDetail request={request} />
              <div className="section-actions">
                <button className="secondary" onClick={() => resolve(request, false)}>Rechazar</button>
                <button className="primary" onClick={() => resolve(request, true)}>Validar</button>
              </div>
            </article>
          ))}
        </div>
      </Panel>
      <Panel title="Registro de anulaciones">
        {resolved.length === 0 && <Empty title="Aun no hay anulaciones registradas" compact />}
        <div className="history-list">
          {resolved.map((request) => (
            <article className="history-sale" key={request.id}>
              <VoidSaleDetail request={request} />
              <p className="void-outcome">
                <span className={`status ${request.status === "approved" ? "active-status" : ""}`}>
                  {request.status === "approved" ? "Anulada" : "Rechazada"}
                </span>
                <small>
                  {request.reviewed_by_name ? `por ${request.reviewed_by_name}` : ""}
                  {request.reviewed_at ? ` · ${formatDateTime(request.reviewed_at)}` : ""}
                </small>
              </p>
            </article>
          ))}
        </div>
      </Panel>
    </div>
  );
}

function VoidSaleDetail({ request }: { request: VoidRequest }) {
  const snapshot = request.sale_snapshot;
  return (
    <>
      <header>
        <div>
          <strong>Venta del {formatDateTime(snapshot.created_at)}</strong>
          <small>{snapshot.user_name} · {paymentLabel(snapshot.payment_method)}</small>
        </div>
        <strong>{money.format(Number(snapshot.total))}</strong>
      </header>
      <ul>
        {snapshot.items.map((item, index) => (
          <li key={index}>
            <span>{item.quantity} × {item.product_name}</span>
            <small>{money.format(item.unit_price)} c/u</small>
            <b>{money.format(item.total)}</b>
          </li>
        ))}
      </ul>
      <p className="void-reason">
        <b>Motivo:</b> {request.reason}
        <small>Solicitado por {request.requested_by_name} · {formatDateTime(request.requested_at)}</small>
      </p>
    </>
  );
}

function Summaries(props: ViewProps) {
  const [closures, setClosures] = useState<Closure[]>([]);
  const [scopeFilter, setScopeFilter] = useState<"all" | "panel" | "accounting">("all");

  useEffect(() => {
    loadData("/accounting/closures", props, setClosures);
  }, []);

  if (closures.length === 0) {
    return <Empty title='Aun no hay resumenes. Se crean con el boton "Guardar registros" del Panel o de Contabilidad.' />;
  }

  const visible = closures.filter((closure) => scopeFilter === "all" || (closure.scope ?? "panel") === scopeFilter);

  return (
    <div className="grid-stack">
      <div className="period-filter">
        <button className={scopeFilter === "all" ? "active" : ""} onClick={() => setScopeFilter("all")}>Todos</button>
        <button className={scopeFilter === "panel" ? "active" : ""} onClick={() => setScopeFilter("panel")}>Panel</button>
        <button className={scopeFilter === "accounting" ? "active" : ""} onClick={() => setScopeFilter("accounting")}>Contabilidad</button>
      </div>
      {visible.length === 0 && <Empty title="No hay resumenes de esta vista." compact />}
      {visible.map((closure) => {
        const totals = closure.summary.totals;
        const net = totals.income - totals.expenses + totals.balance_adjustments;
        const isAccounting = closure.scope === "accounting";
        return (
          <details className="panel summary-card" key={closure.id}>
            <summary>
              <div>
                <strong>
                  <span className={`scope-tag ${isAccounting ? "accounting" : ""}`}>{isAccounting ? "Contabilidad" : "Panel"}</span>
                  Cierre del {formatDateTime(closure.closed_at)}
                </strong>
                <small>
                  {closure.period_start ? `Desde ${formatDateTime(closure.period_start)}` : "Desde el inicio de los registros"}
                  {closure.closed_by_name ? ` · Guardado por ${closure.closed_by_name}` : ""}
                </small>
              </div>
              <div className="summary-figures">
                <span>{totals.sales_count} ventas</span>
                <strong>{money.format(net)}</strong>
              </div>
            </summary>
            <div className="grid-stack summary-body">
              <div className="metric-grid">
                <Metric label="Ingresos" value={money.format(totals.income)} />
                <Metric label="Egresos" value={money.format(totals.expenses)} />
                <Metric label="Descuadres" value={money.format(totals.balance_adjustments)} />
                <Metric label="Caja neta" value={money.format(net)} tone="gold" />
              </div>
              <div className="two-col">
                <div>
                  <h3>Productos estrella</h3>
                  {closure.summary.topProducts.length === 0 && <Empty title="Sin ventas" compact />}
                  {closure.summary.topProducts.map((item) => (
                    <Row key={item.name} left={`${item.name} · ${item.quantity} uds`} right={money.format(item.total)} />
                  ))}
                </div>
                <div>
                  <h3>Productividad</h3>
                  {closure.summary.productivity.length === 0 && <Empty title="Sin datos" compact />}
                  {closure.summary.productivity.map((item) => (
                    <Row key={item.id} left={`${item.name} · ${item.sales_count} ventas`} right={money.format(item.total)} />
                  ))}
                </div>
              </div>
              <div className="two-col">
                <div>
                  <h3>Alertas de inventario al cierre</h3>
                  <StockAlerts products={closure.summary.lowStock} />
                </div>
                <div>
                  <h3>Movimiento contable</h3>
                  <div className="scroll-list">
                    {closure.summary.moneyFlow.length === 0 && <Empty title="Sin movimientos" compact />}
                    {closure.summary.moneyFlow.map((flow, index) => (
                      <Row
                        key={`${flow.created_at}-${index}`}
                        left={`${formatTime(flow.created_at)} · ${flow.type} · ${flow.label}`}
                        right={money.format(flow.amount)}
                      />
                    ))}
                  </div>
                </div>
              </div>
              {closure.summary.credits && (
                <div>
                  <h3>Creditos de empleados al cierre</h3>
                  {closure.summary.credits.length === 0 && <Empty title="Sin creditos" compact />}
                  {closure.summary.credits.map((credit) => (
                    <Row
                      key={credit.id}
                      left={`${credit.user_name} · ${credit.status === "pending" ? "Pendiente" : `Pagado${credit.payment_method === "transfer" ? " (transferencia)" : " (efectivo)"}`}`}
                      right={money.format(Number(credit.amount))}
                    />
                  ))}
                </div>
              )}
            </div>
          </details>
        );
      })}
    </div>
  );
}

function UsersView(props: ViewProps) {
  type UserRecord = {
    id: string;
    name: string;
    email: string;
    role_id: string;
    role: string;
    employee_credit: number;
    hourly_rate: number;
    is_active: boolean;
    created_at: string;
  };
  type UserForm = {
    name: string;
    email: string;
    password: string;
    confirmPassword: string;
    role_id: string;
    employee_credit: number;
    hourly_rate: number;
    is_active: boolean;
  };

  const emptyForm: UserForm = {
    name: "",
    email: "",
    password: "",
    confirmPassword: "",
    role_id: "",
    employee_credit: 0,
    hourly_rate: 0,
    is_active: true
  };

  const [users, setUsers] = useState<UserRecord[]>([]);
  const [roles, setRoles] = useState<any[]>([]);
  const [form, setForm] = useState<UserForm>(emptyForm);
  const [modal, setModal] = useState<"create" | "edit" | "detail" | null>(null);
  const [selected, setSelected] = useState<UserRecord | null>(null);
  const isAdmin = props.currentUser.permissions.includes("all") || props.currentUser.role === "Administrador";

  async function refresh() {
    const rolesData = await api<any[]>("/users/roles", {}, props.token);
    setRoles(rolesData);
    setForm((current) => ({ ...current, role_id: current.role_id || rolesData[0]?.id || "" }));
    setUsers(await api<UserRecord[]>("/users", {}, props.token));
  }

  useEffect(() => {
    props.setLoading(true);
    refresh().catch((err) => props.setError(err.message)).finally(() => props.setLoading(false));
  }, []);

  function openCreate() {
    setSelected(null);
    setForm({ ...emptyForm, role_id: roles[0]?.id ?? "" });
    setModal("create");
  }

  function openDetail(user: UserRecord) {
    setSelected(user);
    setModal("detail");
  }

  function openEdit(user: UserRecord) {
    setSelected(user);
    setForm({
      name: user.name,
      email: user.email,
      password: "",
      confirmPassword: "",
      role_id: user.role_id,
      employee_credit: Number(user.employee_credit),
      hourly_rate: Number(user.hourly_rate),
      is_active: user.is_active
    });
    setModal("edit");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!form.name.trim()) return props.setError(explainRequired("Nombre"));
    if (!form.email.trim()) return props.setError(explainRequired("Usuario de acceso"));
    if (modal === "create" && form.password.length < 8) return props.setError("No se pudo crear el usuario: el password debe tener minimo 8 caracteres.");
    if (modal === "edit" && form.password && form.password.length < 8) return props.setError("No se pudo editar el usuario: el nuevo password debe tener minimo 8 caracteres.");
    if (form.password && form.password !== form.confirmPassword) return props.setError("No se pudo guardar el usuario: las contraseñas no coinciden.");
    if (!form.role_id) return props.setError("No se pudo guardar el usuario: selecciona un rol.");

    const payload =
      modal === "create"
        ? {
            name: form.name,
            email: form.email,
            password: form.password,
            role_id: form.role_id,
            employee_credit: 0,
            hourly_rate: form.hourly_rate,
            is_active: form.is_active
          }
        : {
            name: form.name,
            email: form.email,
            role_id: form.role_id,
            employee_credit: 0,
            hourly_rate: form.hourly_rate,
            is_active: form.is_active
          };
    const path = modal === "edit" && selected ? `/users/${selected.id}` : "/users";
    const method = modal === "edit" ? "PUT" : "POST";
    props.setLoading(true);
    props.setError("");
    props.setSuccess("");
    try {
      await api(
        path,
        { method, body: JSON.stringify(payload) },
        props.token
      );
      if (modal === "edit" && selected && form.password) {
        await api(
          `/users/${selected.id}/password`,
          { method: "PATCH", body: JSON.stringify({ password: form.password }) },
          props.token
        );
      }
      await refresh();
      props.setSuccess(
        modal === "create"
          ? "Usuario creado correctamente."
          : form.password
            ? "Usuario y contraseña actualizados correctamente."
            : "Usuario actualizado correctamente."
      );
      setModal(null);
      setSelected(null);
      setForm({ ...emptyForm, role_id: roles[0]?.id ?? "" });
    } catch (err) {
      props.setError((err as Error).message);
    } finally {
      props.setLoading(false);
    }
  }

  async function deleteUser(user: UserRecord) {
    if (user.id === props.currentUser.id) {
      props.setError("No puedes eliminar tu propio usuario mientras tienes la sesion activa.");
      return;
    }
    const confirmed = await props.confirm({
      title: "Eliminar usuario",
      message: `Eliminar el usuario "${user.name}". Su acceso quedara desactivado.`,
      confirmText: "Eliminar",
      cancelText: "Cancelar",
      tone: "danger"
    });
    if (!confirmed) return;
    await mutate(props, `/users/${user.id}`, { method: "DELETE" }, refresh);
  }

  if (!isAdmin) {
    return <Empty title="Solo el rol Administrador puede administrar usuarios." />;
  }

  return (
    <div className="grid-stack">
      <div className="section-actions">
        <button className="primary" onClick={openCreate}>
          <UserPlus size={17} />
          Nuevo usuario
        </button>
      </div>
      <Panel title="Equipo">
        <div className="user-table">
          <div className="user-row user-head">
            <span>Usuario</span>
            <span>Rol</span>
            <span>Hora</span>
            <span>Estado</span>
            <span>Acciones</span>
          </div>
          {users.map((user) => (
            <div className="user-row" key={user.id}>
              <div>
                <strong>{user.name}</strong>
                <small>{user.email}</small>
              </div>
              <span>{user.role}</span>
              <strong>{money.format(Number(user.hourly_rate))}</strong>
              <span className={user.is_active ? "status active-status" : "status"}>{user.is_active ? "Activo" : "Inactivo"}</span>
              <div className="quick-actions">
                <button className="icon-button" title="Ver detalles" onClick={() => openDetail(user)}><Eye size={17} /></button>
                <button className="icon-button" title="Editar usuario" onClick={() => openEdit(user)}><Edit3 size={17} /></button>
                <button className="icon-button danger-action" title="Eliminar usuario" onClick={() => deleteUser(user)}><Trash2 size={17} /></button>
              </div>
            </div>
          ))}
        </div>
      </Panel>

      {modal && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-panel">
            <div className="modal-head">
              <h2>{modal === "create" ? "Crear usuario" : modal === "edit" ? "Editar usuario" : "Detalle del usuario"}</h2>
              <button className="icon-button" onClick={() => setModal(null)}><X size={18} /></button>
            </div>
            {modal === "detail" && selected ? (
              <div className="detail-grid">
                <Row left="Nombre" right={selected.name} />
                <Row left="Usuario de acceso" right={selected.email} />
                <Row left="Rol" right={selected.role} />
                <Row left="Precio por hora" right={money.format(Number(selected.hourly_rate))} />
                <Row left="Estado" right={selected.is_active ? "Activo" : "Inactivo"} />
                <Row left="Creado" right={new Date(selected.created_at).toLocaleDateString()} />
                <div className="modal-actions">
                  <button className="primary" onClick={() => openEdit(selected)}><Edit3 size={16} /> Editar</button>
                </div>
              </div>
            ) : (
              <form className="dense-form" onSubmit={submit}>
                <label className="field">
                  <span>Nombre del usuario</span>
                  <input placeholder="Ej: Laura Gomez" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                </label>
                <label className="field">
                  <span>Usuario de acceso</span>
                  <input placeholder="Ej: laura.turno" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
                </label>
                <label className="field">
                  <span>{modal === "edit" ? "Nuevo password opcional" : "Password inicial"}</span>
                  <PasswordInput
                    placeholder="Minimo 8 caracteres"
                    value={form.password}
                    onChange={(password) => setForm({ ...form, password })}
                  />
                </label>
                <label className="field">
                  <span>{modal === "edit" ? "Confirmar nuevo password" : "Confirmar password"}</span>
                  <PasswordInput
                    placeholder={modal === "edit" ? "Repite solo si cambias password" : "Repite la contraseña"}
                    value={form.confirmPassword}
                    onChange={(confirmPassword) => setForm({ ...form, confirmPassword })}
                  />
                </label>
                <label className="field">
                  <span>Rol del usuario</span>
                  <select value={form.role_id} onChange={(e) => setForm({ ...form, role_id: e.target.value })}>
                    <option value="">Selecciona un rol</option>
                    {roles.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}
                  </select>
                </label>
                <label className="field">
                  <span>Precio por hora trabajada</span>
                  <input type="number" min="0" step="100" placeholder="Ej: 8000" value={numberInputValue(form.hourly_rate)} onChange={(e) => setForm({ ...form, hourly_rate: readNumberInput(e.target.value) })} />
                  <small>Se copia a cada jornada cuando el empleado marca inicio.</small>
                </label>
                <label className="field toggle-field">
                  <span>Usuario activo</span>
                  <input type="checkbox" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} />
                </label>
                <div className="modal-actions">
                  <button type="button" className="secondary" onClick={() => setModal(null)}>Cancelar</button>
                  <button className="primary">{modal === "edit" ? "Guardar cambios" : "Crear usuario"}</button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Shifts(props: ViewProps) {
  const [active, setActive] = useState<any | null>(null);
  const [shifts, setShifts] = useState<any[]>([]);
  const [payroll, setPayroll] = useState<any[]>([]);
  const [payments, setPayments] = useState<any[]>([]);
  const isAdmin = props.currentUser.permissions.includes("all");

  async function refresh() {
    const [activeData, shiftsData] = await Promise.all([
      api("/shifts/active", {}, props.token),
      api<any[]>("/shifts", {}, props.token)
    ]);
    setActive(activeData);
    setShifts(shiftsData);
    if (isAdmin) {
      const [payrollData, paymentsData] = await Promise.all([
        api<any[]>("/shifts/payroll/summary", {}, props.token),
        api<any[]>("/shifts/payroll/payments", {}, props.token)
      ]);
      setPayroll(payrollData);
      setPayments(paymentsData);
    }
  }

  useEffect(() => {
    props.setLoading(true);
    refresh().catch((err) => props.setError(err.message)).finally(() => props.setLoading(false));
  }, []);

  async function payEmployee(item: any) {
    const confirmed = await props.confirm({
      title: "Pagar horas",
      message: `Pagar ${Number(item.hours).toFixed(2)} horas a ${item.user_name} por ${money.format(Number(item.amount))}. El historial pendiente quedara en paz y salvo.`,
      confirmText: "Pagar",
      cancelText: "Cancelar"
    });
    if (!confirmed) return;
    await mutate(props, `/shifts/payroll/${item.user_id}/pay`, { method: "POST" }, refresh);
  }

  return (
    <div className="grid-stack">
      <div className="two-col">
      <Panel title="Control de jornada">
        <div className="shift-control">
          <Clock3 size={42} />
          <strong>{active ? "Jornada activa" : "Sin jornada activa"}</strong>
          <small>{active ? `${new Date(active.started_at).toLocaleString()} · ${money.format(Number(active.hourly_rate ?? 0))}/h` : "Marca inicio para contar horas"}</small>
          <button className="primary" onClick={() => mutate(props, active ? "/shifts/end" : "/shifts/start", { method: "POST" }, refresh)}>
            {active ? "Finalizar jornada" : "Iniciar jornada"}
          </button>
        </div>
      </Panel>
      <Panel title="Historial de horas">
        <div className="scroll-list compact-list">
          {shifts.length === 0 && <Empty title="Sin horas pendientes" compact />}
          {shifts.map((shift) => (
            <Row
              key={shift.id}
              left={`${shift.user_name} · ${new Date(shift.started_at).toLocaleDateString()}`}
              right={`${Number(shift.hours ?? 0).toFixed(2)} h · ${money.format(Number(shift.earned ?? 0))}`}
            />
          ))}
        </div>
      </Panel>
      </div>
      {isAdmin && (
        <div className="two-col">
          <Panel title="Horas por trabajador">
            <div className="scroll-list compact-list">
              {payroll.length === 0 && <Empty title="Sin horas pendientes por pagar" compact />}
              {payroll.map((item) => (
                <div className="credit-row" key={item.user_id}>
                  <div>
                    <strong>{item.user_name}</strong>
                    <small>{Number(item.hours).toFixed(2)} h · {item.shifts_count} jornada(s)</small>
                  </div>
                  <strong>{money.format(Number(item.amount))}</strong>
                  <button className="primary" onClick={() => payEmployee(item)}>Pagar</button>
                </div>
              ))}
            </div>
          </Panel>
          <Panel title="Paz y salvo de horas">
            <div className="scroll-list compact-list">
              {payments.length === 0 && <Empty title="Sin pagos registrados" compact />}
              {payments.map((payment) => (
                <Row
                  key={payment.id}
                  left={`${payment.user_name} · ${new Date(payment.paid_at).toLocaleString()}`}
                  right={`${Number(payment.hours).toFixed(2)} h · ${money.format(Number(payment.amount))}`}
                />
              ))}
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}

function Loader() {
  return (
    <div className="loader">
      <span />
      <p>Cargando...</p>
    </div>
  );
}

function PasswordInput({
  value,
  onChange,
  placeholder
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="password-control">
      <input
        type={visible ? "text" : "password"}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        autoComplete="current-password"
      />
      <button
        type="button"
        className="password-toggle"
        onClick={() => setVisible(!visible)}
        title={visible ? "Ocultar contraseña" : "Mostrar contraseña"}
      >
        {visible ? <EyeOff size={18} /> : <Eye size={18} />}
      </button>
    </div>
  );
}

function ConfirmModal({
  options,
  onCancel,
  onConfirm
}: {
  options: ConfirmOptions;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="confirm-panel">
        <div className="modal-head">
          <h2>{options.title}</h2>
          <button className="icon-button" onClick={onCancel}>
            <X size={18} />
          </button>
        </div>
        <p>{options.message}</p>
        <div className="confirm-actions">
          <button className="secondary" onClick={onCancel}>
            {options.cancelText ?? "Cancelar"}
          </button>
          <button className={options.tone === "danger" ? "primary danger-confirm" : "primary"} onClick={onConfirm}>
            {options.confirmText ?? "Confirmar"}
          </button>
        </div>
      </div>
    </div>
  );
}

function WorkNoticeModal({
  type,
  onConfirm,
  onClose
}: {
  type: "start";
  onConfirm: () => void;
  onClose?: () => void;
}) {
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="confirm-panel">
        <div className="modal-head">
          <h2>Inicia tu jornada</h2>
          {onClose && (
            <button className="icon-button" onClick={onClose}>
              <X size={18} />
            </button>
          )}
        </div>
        <p>Antes de trabajar en ventas debes marcar el inicio de tu jornada laboral.</p>
        <div className="confirm-actions">
          <button className="primary" onClick={onConfirm}>
            Ir a jornadas
          </button>
        </div>
      </div>
    </div>
  );
}

function NoticeModal({
  kind,
  title,
  message,
  onClose
}: {
  kind: "success" | "error";
  title: string;
  message: string;
  onClose: () => void;
}) {
  const link = message.match(/https?:\/\/\S+/)?.[0];
  const cleanMessage = link ? message.replace(link, "").trim() : message;

  async function copyLink() {
    if (!link) return;
    await navigator.clipboard.writeText(link);
  }

  return (
    <div className="modal-backdrop notice-backdrop" role="dialog" aria-modal="true">
      <div className={`notice-panel ${kind}`}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-button" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        <p>{cleanMessage}</p>
        {link && (
          <div className="invite-link-box">
            <input value={link} readOnly />
            <button className="secondary" onClick={copyLink}>Copiar link</button>
          </div>
        )}
        <div className="confirm-actions">
          <button className="primary" onClick={onClose}>Entendido</button>
        </div>
      </div>
    </div>
  );
}

function Metric({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className={`metric ${tone ?? ""}`}>
      <small>{label}</small>
      <strong>{value}</strong>
    </div>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="panel">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

function Row({ left, right }: { left: string; right: string }) {
  return (
    <div className="row">
      <span>{left}</span>
      <strong>{right}</strong>
    </div>
  );
}

function Empty({ title, compact }: { title: string; compact?: boolean }) {
  return <div className={compact ? "empty compact" : "empty"}>{title}</div>;
}
