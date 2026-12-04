# Instalación y entrega al equipo

Si vas a delegar la instalación, comparte [INSTALACION-PARA-AGENTES.md](../INSTALACION-PARA-AGENTES.md).

El código incluye la consola, la conexión OAuth a Kick, la cola PostgreSQL, el ciclo automático de transmisiones y el adaptador Jev. El equipo aporta una aplicación de Kick, sus cuentas de infraestructura, las reglas del canal y la autorización de Kick para el tratamiento por terceros.

## 1. Crear Neon y el servicio Docker

1. Usa esta carpeta como raíz del repositorio que el equipo vinculará al despliegue. Guarda los secretos solo en los gestores de infraestructura. Usa Node 22.15+ para `npm ci`, `npm run build` y `npm test`.
2. En una terminal privada ejecuta `node scripts/operator.mjs responsable canal-prueba owner`. Guarda la clave de operador en un gestor de secretos. Copia el objeto de configuración que devuelve a la variable `OPERATORS`, dentro de un arreglo JSON. Crea claves individuales para otros miembros y usa `moderator` o `viewer` cuando corresponda. El ID `canal-prueba` es interno y puede cambiarse para otro canal.
3. Desde el equipo de Vercel autorizado, reutiliza un recurso **Neon** de este proyecto o crea uno en [Vercel Marketplace](https://vercel.com/marketplace/neon/neon). Elige una región cercana al servicio Docker. La configuración de referencia usa Oregon para el servicio y `pdx1` para Neon. La app administra su propia autenticación y el feed reactivo, así que deja Neon Auth y Neon Realtime apagados.
4. En el secreto `DATABASE_URL` del servicio Docker, usa la URL directa y cifrada de Neon. La integración de Vercel la entrega como `DATABASE_URL_UNPOOLED`. La URL que la integración llama `DATABASE_URL` usa PgBouncer. La conexión directa funciona con el pool de `pg` que la app ya mantiene. La migración se aplica al arrancar. [Integración administrada de Neon](https://neon.com/docs/guides/vercel-managed-integration) · [Conexión segura](https://neon.com/docs/connect/connect-securely)
5. Crea el servicio con el Blueprint `render.yaml`. Render solicitará `DATABASE_URL` y `OPERATORS`, y genera `CREDENTIAL_KEY` si no existe. Conserva la clave de cifrado para descifrar grants OAuth existentes. Si ya existe un servicio, configura la URL manualmente en su entorno y conserva la base anterior hasta cerrar el plan de migración. Render aporta la URL del servicio. Para un dominio propio configura `APP_ORIGIN` con su origen HTTPS exacto.
6. Comprueba `/healthz` y `/readyz`, entra con tu clave y recarga `/reglas/`, `/revision/` y `/configuracion/`. Puedes usar otro host Docker con el mismo contrato de variables. Si vas a recuperar datos existentes, revisa qué registros del canal puede almacenar Neon según los permisos de Kick, respalda el origen y valida la restauración en un entorno aislado antes de cambiar `DATABASE_URL`.

## 2. Vincular la app de Kick

Crea una app de desarrollador de Kick en una cuenta del equipo. Configura estas URLs con el mismo dominio HTTPS del panel:

| Ajuste de Kick | Valor                                  |
| -------------- | -------------------------------------- |
| OAuth redirect | `https://TU-DOMINIO/api/kick/callback` |
| Webhook        | `https://TU-DOMINIO/api/kick/webhook`  |

Guarda `KICK_CLIENT_ID` y `KICK_CLIENT_SECRET` en el servicio Docker. En **Configuración → Conectar Kick**, el titular del canal consiente `channel:read`, `events:subscribe`, `moderation:chat_message:manage` y `moderation:ban`. Los dos últimos permiten borrar mensajes y administrar sanciones. El producto no solicita permiso para publicar mensajes.

En este punto puedes comprobar la conexión OAuth. `ENABLE_LIVE` queda apagado y ninguna conversación se transfiere a Jev. El servicio utiliza el webhook firmado y el endpoint oficial de canales para detectar si Kick muestra el canal en directo una vez activada la moderación.

## 3. Crear el proyecto de Vercel para Jev

1. En tu equipo de Vercel crea un proyecto con `deploy/vercel-jev` como raíz. El framework debe ser **Other**. Si el proyecto está conectado al repositorio, usa `vercel link` desde la raíz del repositorio. Para un despliegue solo por CLI desde un directorio separado, copia allí el contenido de `deploy/vercel-jev` y configura ese directorio como raíz. Ejecuta `vercel deploy --prod` desde la raíz vinculada cuando el destino esté confirmado.
2. Habilita OIDC en **Project Settings → Security**. Genera un secreto con `openssl rand -hex 32` y guarda el mismo `GATEWAY_RELAY_SECRET` en Vercel y en el servicio Docker. En Docker agrega `GATEWAY_RELAY_URL=https://TU-PROYECTO-VERCEL/api/jev`.
3. Mantén `GATEWAY_RELAY_ENABLED` apagado hasta completar la siguiente sección. Habilita el acceso de ese equipo a Jev en AI Gateway y revisa presupuesto, cuotas y retención. La función usa el token OIDC de cada solicitud de Vercel. El worker permanece en Docker y no requiere pegar ni renovar un JWT de desarrollo.
4. Permite que el worker llegue a `/api/jev`. La ruta tiene su propio secreto. Si la protección de despliegues de Vercel intercepta esa petición, configura un dominio de producción alcanzable por el worker y conserva el secreto del relay. El `HEAD` autenticado comprueba la ruta y la presencia del OIDC antes de activar el canal, sin consumir inferencias.

El frontend Next.js se sirve junto a Express desde el contenedor. La cola y los límites compartidos viven en PostgreSQL administrado por Neon. El worker consulta la base también entre directos. Revisa el consumo de cómputo antes de elegir el plan de producción. Esta topología mantiene el webhook, SSE y el worker fuera del ciclo de ejecución de una función. No requiere Convex, Redis ni un proveedor de colas adicional.

## 4. Activar solo después de la autorización

1. Consigue el permiso previo por escrito de Kick para compartir el texto del chat y, cuando exista, su contexto de respuesta con Vercel AI Gateway y TypeSafe, para moderación del canal. Acuerda la retención y el mecanismo de supresión de datos con los proveedores. [Acuerdo de desarrolladores](https://dev.kick.com/terms-of-service)
2. En Docker registra la referencia del permiso por canal en `GATEWAY_TRANSFER_APPROVALS`, por ejemplo `{"canal-prueba":"referencia-interna-del-permiso"}`. Habilita `ENABLE_LIVE=true` en Docker y `GATEWAY_RELAY_ENABLED=true` en Vercel. Publica los cambios de entorno en ambos servicios.
3. En **Reglas** introduce las instrucciones concretas del canal. Las instalaciones nuevas empiezan sin reglas. El valor inicial es **Revisar**. El editor fija cinco minutos para silenciamientos nuevos y conserva la duración de los existentes. Las excepciones se escriben en la misma instrucción.
4. Desde **Moderación**, el propietario confirma **Activar moderación**. Si Kick está fuera de directo, el servicio espera. `livestream.status.updated` inicia y cierra cada sesión de moderación. Al conectar durante un directo o después de una interrupción, el servicio consulta el estado oficial del canal. Mientras está fuera de directo se elimina la suscripción de chat y se rechaza cualquier entrega residual. El servicio y PostgreSQL siguen disponibles para recibir la señal de arranque.
5. Para la primera validación autorizada usa un directo breve del equipo y una regla con acción **Revisar**. Comprueba recepción, clasificación y costo. Termina el directo y comprueba que la cola no acepte chat nuevo. No ejecutes pruebas de carga contra endpoints de moderación.

La **parada de emergencia** bloquea nuevas evaluaciones y sanciones del canal. Un baneo permanente requiere decisión humana. La interfaz oculta el presupuesto, las cuotas y la retención. Esos límites se mantienen en el servidor y los puede supervisar el equipo desde su infraestructura y los registros agregados. La ruta autenticada `POST /api/ch/:id/privacy` conserva la supresión y exclusión por usuario para el propietario del canal. Recibe `subject` (ID verificado de Kick, como texto) y `optout` (booleano) mediante una sesión de operador y la protección habitual de origen.

## Qué falta verificar en las cuentas del equipo

- Dominio, OAuth y recepción de los eventos de inicio y fin en el despliegue de destino.
- OIDC de producción y acceso del equipo a Jev. El `HEAD` no prueba calidad, permisos de modelo ni facturación.
- Latencia, precisión con las reglas reales del canal, límites efectivos y presupuesto durante un directo autorizado antes de habilitar acciones automáticas más allá de la cola de revisión.
- Si se cambia la topología, afinidad de región, conexión TLS, respaldos, alarmas y recuperación de PostgreSQL.
