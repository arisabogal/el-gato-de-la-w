# El Gato de la W

Consola de moderación de Kick con reglas en lenguaje natural y Jev mediante Vercel AI Gateway. Usa los eventos oficiales de Kick para activar la moderación durante un directo y detenerla cuando acaba.

La UI usa las primitivas de [UI SDK de Vercel Labs](https://ui-sdk.dev/docs/react/components) y componentes locales con tokens de shadcn en `app/ui/`. Los paquetes beta están fijados en el archivo de dependencias.

## La consola en acción

Las capturas muestran una sesión de demostración con un canal, mensajes y métricas ficticios.

### Moderación

El feed muestra nombres de colores, respuestas en contexto y distintivos del chat. Las etiquetas distinguen las decisiones ejecutadas en KICK de las simuladas. La pestaña **Atención** reúne los casos pendientes y las gráficas de actividad quedan debajo del feed.

![Feed de moderación con nombres de colores, respuestas, distintivos y decisiones de ejemplo](docs/capturas/moderacion.jpg)

### Reglas en lenguaje natural

Escribe la regla como se la explicarías a tu equipo y elige qué hacer si se incumple.

![Lista de reglas en español con las acciones y el botón Nueva regla](docs/capturas/reglas.jpg)

### Cola de revisión

Consulta la regla aplicada y aprueba o rechaza desde la fila del mensaje. Abre el detalle para ver la confianza o verificar un resultado incierto.

![Cola de revisión con la regla aplicada y las acciones junto a cada mensaje](docs/capturas/revision.jpg)

## Abrir el proyecto

Necesitas Node.js 22.15+ y npm. Para abrir la consola local:

```sh
npm ci
npm run dev
```

Abre [El Gato de la W](http://localhost:4317). La instalación local vacía usa PostgreSQL embebido, sin credenciales ni tráfico de chat generado por defecto. Para cambiar el frontend, vuelve a ejecutar `npm run build` y recarga. Para dar acceso al equipo con WorkOS AuthKit o conectar un canal, copia `.env.example` a `.env` y sigue la [guía de instalación](docs/entrega.md).

Para revisar los estados del feed, ejecuta `npm run build` y `npm run preview:feed`. La [vista previa](http://127.0.0.1:4391/) carga 25 mensajes sintéticos reproducibles en memoria, incluidos estados de ejecución, replies, distintivos y contenido retirado por retención. Reinicia la vista previa para restablecer las decisiones.

| Página           | Ruta              | Qué hace                                                                               |
| ---------------- | ----------------- | -------------------------------------------------------------------------------------- |
| Moderación       | `/`               | Estado del directo, métricas, gráficas, feed, filtros, detalle y parada de emergencia. |
| Cola de revisión | `/revision/`      | Decisiones que necesitan criterio humano, incluidos los baneos permanentes.            |
| Reglas           | `/reglas/`        | Escribe una instrucción y elige una acción.                                            |
| Configuración    | `/configuracion/` | Conecta, verifica o revoca el acceso a Kick.                                           |

## Entregar y desplegar

- [Instalación y verificación paso a paso para agentes](INSTALACION-PARA-AGENTES.md)
- [Guía breve para el equipo](docs/entrega.md)
- [Acuerdo y manejo de datos](docs/api-and-privacy.md)
- [Arquitectura](docs/architecture.md)

La instalación de referencia usa un servicio Docker siempre activo y PostgreSQL administrado en Neon. `render.yaml` define el servicio. Provisiona Neon en Vercel Marketplace y configura su conexión directa como `DATABASE_URL` en Docker. `deploy/vercel-jev` contiene la función de Vercel que obtiene OIDC en cada ejecución para llegar a AI Gateway. Consulta la guía para configurarlos en tus propias cuentas.

## Comprobaciones

```sh
npm run build
npm test
npm run test:e2e
```

Las pruebas de integración usan firmas generadas para las verificaciones criptográficas y sustituyen las llamadas de moderación a Kick. La prueba de navegador revisa rutas y formularios de una instalación vacía. Las utilidades de carga históricas se reservan para una base aislada y están separadas de la activación de un canal real.
