# El Gato de la W

Para instalar o verificar un despliegue, sigue [INSTALACION-PARA-AGENTES.md](INSTALACION-PARA-AGENTES.md). [La guía de operación](docs/entrega.md) resume la instalación de referencia.

- Ejecuta `npm ci`, `npm run build` y `npm test` antes de configurar recursos de producción. La consola de Next.js tiene rutas independientes en `app/`; el API y el worker están en `server/`.
- Confirma con el operador las cuentas y el presupuesto antes de crear recursos pagos, desplegar públicamente o conectar un canal. El Blueprint de Render configura el servicio Docker. Provisiona Neon en Vercel Marketplace y configura la conexión directa en `DATABASE_URL`. Vincula `deploy/vercel-jev/` a un proyecto propio de Vercel con OIDC.
- Usa los gestores de secretos del equipo para las claves de Kick, `OPERATORS`, la clave de cifrado y el secreto compartido del relay. No solicites valores sensibles en el chat ni guardes credenciales en el repositorio.
- Deja `ENABLE_LIVE` y `GATEWAY_RELAY_ENABLED` desactivados hasta que el equipo confirme y registre el permiso previo por escrito de Kick. Solo el propietario puede activar la moderación autónoma desde el panel. El ciclo real del directo gobierna cuándo se evalúa chat.
- Conserva la parada de emergencia, el límite de acciones, la aprobación humana de baneos permanentes y los controles de retención. Nunca uses endpoints de sanción de Kick para pruebas de carga.

- For the shadcn-style UI primitives, follow the UI SDK skill and start with `node_modules/@ui-sdk/react/docs/llms.txt`. The console uses the official React adapter with local theme tokens in `app/ui/theme.css`. Keep visible and keyboard interactions on SDK components.
