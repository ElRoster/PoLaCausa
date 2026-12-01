---
name: contexto
description: Mantiene el contexto de lo último que se trabajó en PoLa Causa en `.claude/ESTADO.md`. Úsala al empezar una sesión para retomar ("¿en qué íbamos?", "retoma", "contexto"), y para actualizar el estado al terminar una tarea, antes de reiniciar/cerrar, o cuando el usuario diga "guarda el contexto".
---

# Contexto de trabajo de PoLa Causa

El archivo `.claude/ESTADO.md` es la memoria de trabajo del proyecto: qué se hizo, en qué se quedó y qué sigue. Se versiona en git para que esté disponible en cualquier equipo.

## Modo 1: Retomar (inicio de sesión o "¿en qué íbamos?")
1. Lee `.claude/ESTADO.md`.
2. Contrasta con la realidad: `git log --oneline -5` y `git status --short`. Si algo del estado ya no es cierto (por ejemplo, una tarea "pendiente" que ya aparece commiteada), corrígelo.
3. Resume al usuario en 3-5 líneas: en qué se quedó, qué está bloqueado y cuál es el siguiente paso propuesto. Pregunta si seguimos por ahí.

## Modo 2: Guardar (al terminar una tarea, antes de cerrar o reiniciar, o cuando lo pidan)
Reescribe `.claude/ESTADO.md` con esta estructura (en español, conciso, fechas absolutas `AAAA-MM-DD`):

```markdown
# Estado del trabajo — PoLa Causa
_Última actualización: AAAA-MM-DD_

## En curso
- Qué se está haciendo ahora y en qué punto exacto quedó.

## Bloqueos / esperando al usuario
- Qué falta que haga el usuario (y cómo), o qué información se necesita.

## Siguientes pasos
1. Pasos concretos, en orden.

## Hecho recientemente
- AAAA-MM-DD — qué se hizo (hash del commit si aplica).
  (Máximo ~10 entradas; elimina las más viejas, git guarda el historial.)

## Decisiones y notas
- Decisiones tomadas con el usuario y datos no obvios que conviene recordar.
```

Reglas:
- **Nunca** escribas secretos (URLs de conexión con contraseña, claves de Cloudinary, `JWT_SECRET`, tokens).
- Actualiza, no dupliques: reemplaza la información vieja en lugar de acumularla.
- Lo que ya está en `CLAUDE.md` (stack, flujo de despliegue) no se repite aquí.
- Después de guardar, commitea el archivo junto con el resto de los cambios de la tarea (o solo, con el mensaje "Actualizar estado de trabajo") y haz push, según la autorización de `CLAUDE.md`.
