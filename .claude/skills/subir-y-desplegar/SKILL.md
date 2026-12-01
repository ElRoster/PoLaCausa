---
name: subir-y-desplegar
description: Cierra un cambio de PoLa Causa - verifica el build, hace commit y push a GitHub (main), lo que despliega en Render y aplica schema.sql sobre Neon, y comprueba que el deploy quedó sano. Úsala cuando el usuario diga "sube los cambios", "despliega", "súbelo a git" o al terminar un cambio listo para producción.
---

# Subir y desplegar PoLa Causa

Autorización permanente del dueño (ver `CLAUDE.md`): commit + push a `main`, deploy en Render y cambios en Neon/Cloudinary. Sigue estos pasos en orden y detente si alguno falla.

## 1. Revisar qué se va a subir
- `git status` y `git diff`: confirma que solo van los cambios de esta tarea.
- Verifica que no se cuelan secretos: nada de `.env`, `DATABASE_URL`, `JWT_SECRET` ni `CLOUDINARY_*` con valores reales.

## 2. Verificar que compila
- Desde la raíz: `npm run build` (compila client y server). Si falla, arréglalo antes de seguir.

## 3. Cambios de base de datos (si se tocó `server/src/db/schema.sql`)
- El SQL debe ser idempotente: `IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, `DROP CONSTRAINT IF EXISTS` antes de `ADD CONSTRAINT`, etc. El server lo re-ejecuta en cada arranque.
- Pruébalo dos veces seguidas contra la base local (`npm run db:migrate` con Docker arriba) para confirmar que se puede re-ejecutar.
- Si el cambio es destructivo (`DROP`, `TRUNCATE`, borrado/actualización masiva, cambio de tipo con pérdida): **pide confirmación al usuario** y crea antes un branch de respaldo en Neon.

## 4. Commit y push
- Si estás en `main`, commitea directamente (es el flujo del proyecto). Mensaje en español, en imperativo y descriptivo (por ejemplo "Agregar índice a ventas por fecha").
- `git push origin main`.

## 5. Verificar el deploy en Render
- El push a `main` dispara el auto-deploy en Render.
- Comprueba que el deploy terminó: `GET <URL del API en Render>/api/health` debe responder `{"ok":true}`. Si existe `RENDER_API_KEY` en el entorno, consulta también el estado del deploy por la API de Render.
- Si el deploy falla, revisa los logs de Render, arréglalo y repite desde el paso 2.

## 6. Informar
Resume al usuario: commit (hash y mensaje), si hubo cambios en la base, estado del deploy y cualquier cosa que haya quedado pendiente.
