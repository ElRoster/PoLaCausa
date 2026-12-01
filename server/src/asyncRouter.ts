import { Router } from "express";
import type { NextFunction, Request, Response } from "express";

// Express 4 no captura los errores de los handlers async: una promesa rechazada
// (por ejemplo, un error de la base de datos) tumbaria el proceso completo.
// Este Router envuelve cada handler para mandar esos errores a `next`, donde los
// atiende el manejador de errores de index.ts con un 500.
type Handler = (req: Request, res: Response, next: NextFunction) => unknown;

function wrap(handler: unknown) {
  if (typeof handler !== "function" || handler.length === 4) return handler;
  return (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = (handler as Handler)(req, res, next);
      if (result && typeof (result as Promise<unknown>).catch === "function") {
        (result as Promise<unknown>).catch(next);
      }
    } catch (error) {
      next(error);
    }
  };
}

export function asyncRouter() {
  const router = Router();
  for (const method of ["get", "post", "put", "patch", "delete", "use"] as const) {
    const original = router[method].bind(router) as (...args: unknown[]) => unknown;
    (router as unknown as Record<string, unknown>)[method] = (...args: unknown[]) =>
      original(...args.map((arg) => (Array.isArray(arg) ? arg.map(wrap) : wrap(arg))));
  }
  return router;
}
