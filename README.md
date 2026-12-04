# El Gato de la W

Consola de moderación de Kick con reglas en lenguaje natural y Jev mediante Vercel AI Gateway. Usa los eventos oficiales de Kick para activar la moderación durante un directo y detenerla cuando acaba.

La UI usa las primitivas de [UI SDK de Vercel Labs](https://ui-sdk.dev/docs/react/components) y componentes locales con tokens de shadcn en `app/ui/`. Los paquetes beta están fijados en el archivo de dependencias.

## La consola en acción

Las capturas muestran una sesión de demostración con un canal, mensajes y métricas ficticios.

### Moderación

El feed muestra las respuestas en contexto, los distintivos del chat y el resultado de cada decisión. Las gráficas resumen la actividad y las infracciones de la sesión.

![Feed de moderación con respuestas, distintivos, resultados y gráficas de actividad](docs/capturas/moderacion.jpg)

### Reglas en lenguaje natural

Escribe la regla como se la explicarías a tu equipo y elige qué hacer si se incumple.

![Editor de una regla en español con el menú de acciones abierto](docs/capturas/reglas.jpg)

### Cola de revisión

Abre una decisión para consultar el mensaje, la regla aplicada y la confianza antes de aprobarla o rechazarla.

![Detalle de una propuesta de baneo pendiente de aprobación](docs/capturas/revision.jpg)

## Abrir el proyecto

Necesitas Node.js 22.15+ y npm. Para abrir la consola local:

```sh
npm ci
npm run dev
```

Abre [El Gato de la W](http://localhost:4317). La instalación local vacía usa PostgreSQL embebido, sin credenciales ni tráfico de chat generado por defecto. Para cambiar el frontend, vuelve a ejecutar `npm run build` y recarga. Para dar acceso al equipo con WorkOS AuthKit o conectar un canal, copia `.env.example` a `.env` y sigue la [guía de instalación](docs/entrega.md).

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
