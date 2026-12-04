# Instalación y entrega al equipo

Si vas a delegar la instalación, comparte [INSTALACION-PARA-AGENTES.md](../INSTALACION-PARA-AGENTES.md).

El código incluye la consola, la conexión OAuth a Kick, la cola PostgreSQL, el ciclo automático de transmisiones y el adaptador Jev. El equipo aporta una aplicación de Kick, sus cuentas de infraestructura, las reglas del canal y la autorización de Kick para el tratamiento por terceros.

## 1. Crear Neon y el servicio Docker

1. Usa esta carpeta como raíz del repositorio que el equipo vinculará al despliegue. Guarda los secretos solo en los gestores de infraestructura. Usa Node 22.15+ para `npm ci`, `npm run build` y `npm test`.
2. Configura [el acceso del equipo con WorkOS AuthKit](#acceso-de-moderadores-con-workos-authkit). Asigna a cada persona los roles por canal en `OPERATORS`. El ID `canal-prueba` es interno y puede cambiarse para otro canal.
3. Desde el equipo de Vercel autorizado, reutiliza un recurso **Neon** de este proyecto o crea uno en [Vercel Marketplace](https://vercel.com/marketplace/neon/neon). Elige una región cercana al servicio Docker. La configuración de referencia usa Oregon para el servicio y `pdx1` para Neon. La app administra su propia autenticación y el feed reactivo, así que deja Neon Auth y Neon Realtime apagados.
4. En el secreto `DATABASE_URL` del servicio Docker, usa la URL directa y cifrada de Neon. La integración de Vercel la entrega como `DATABASE_URL_UNPOOLED`. La URL que la integración llama `DATABASE_URL` usa PgBouncer. La conexión directa funciona con el pool de `pg` que la app ya mantiene. La migración se aplica al arrancar. [Integración administrada de Neon](https://neon.com/docs/guides/vercel-managed-integration) · [Conexión segura](https://neon.com/docs/connect/connect-securely)
5. Crea el servicio con el Blueprint `render.yaml`. Render solicitará `DATABASE_URL` y `OPERATORS`, y genera `CREDENTIAL_KEY` si no existe. Conserva la clave de cifrado para descifrar grants OAuth existentes. Si ya existe un servicio, configura la URL manualmente en su entorno y conserva la base anterior hasta cerrar el plan de migración. Render aporta la URL del servicio. Para un dominio propio configura `APP_ORIGIN` con su origen HTTPS exacto.
6. Comprueba `/healthz` y `/readyz`, entra con WorkOS y recarga `/reglas/`, `/revision/` y `/configuracion/`. Puedes usar otro host Docker con el mismo contrato de variables. Si vas a recuperar datos existentes, revisa qué registros del canal puede almacenar Neon según los permisos de Kick, respalda el origen y valida la restauración en un entorno aislado antes de cambiar `DATABASE_URL`.

### Acceso de moderadores con WorkOS AuthKit

1. Usa un proyecto de WorkOS dedicado a El Gato de la W. Configura Staging para desarrollo y la aplicación de producción solo cuando tengas el dominio autorizado. Registra el callback `<APP_ORIGIN>/api/auth/workos/callback`, la URL de cierre de sesión `<APP_ORIGIN>/` y la URL de inicio `<APP_ORIGIN>/api/auth/workos/login`. Copia el Client ID al servidor como `WORKOS_CLIENT_ID`. El flujo usa PKCE. Si eliges un cliente confidencial, guarda `WORKOS_API_KEY` como secreto del servidor. Si configuraste un emisor distinto del predeterminado, copia el campo `issuer` de la configuración OpenID de WorkOS en `WORKOS_ISSUER`. [Configuración de AuthKit](https://workos.com/docs/authkit/applications) · [Claves y PKCE](https://workos.com/docs/sdks/node)
2. Configura al propietario inicial en `OPERATORS`. El panel exige que WorkOS haya verificado el correo. Cuando conozcas el ID de usuario de WorkOS del propietario, puedes agregar `workosUserId` a la entrada para exigir que coincidan correo e ID, o usar solo ese ID.

   ```json
   [
     {"name":"Responsable","workosEmail":"owner@example.com","channels":{"canal-prueba":"owner"}}
   ]
   ```

3. Como propietario, elige el canal y abre **Configuración → Moderadores**. Autoriza el correo con el que esa persona entra en WorkOS. Si AuthKit requiere invitación para crear una cuenta, envíala desde la aplicación AuthKit del entorno. El acceso se vincula al ID verificado de WorkOS en el primer inicio de sesión. Si la persona cambia de cuenta, revoca el correo y vuelve a autorizarlo para vincular el ID nuevo.
4. Verifica que el moderador pueda entrar a los canales asignados y a la cola de revisión. Los cambios de reglas, del equipo y de la conexión a Kick requieren el rol de propietario. Revoca accesos gestionados en **Configuración → Moderadores**. Una revocación también se aplica a sesiones activas. Si el panel marca un acceso como gestionado desde el servidor, modifícalo en `OPERATORS` y aplica la configuración. Las sesiones del panel duran como máximo ocho horas.
5. Las claves de operador existentes siguen funcionando mientras su entrada tenga `keyHash`. Puedes migrar al propietario primero, comprobar que entra con WorkOS y retirar luego los hashes para dejar un solo método de acceso. La instalación local vacía conserva el acceso de demostración sin WorkOS.

## 2. Vincular la app de Kick

Crea una app de desarrollador de Kick en una cuenta del equipo. Configura estas URLs con el mismo dominio HTTPS del panel:

| Ajuste de Kick | Valor                                  |
| -------------- | -------------------------------------- |
| OAuth redirect | `https://TU-DOMINIO/api/kick/callback` |
| Webhook        | `https://TU-DOMINIO/api/kick/webhook`  |

Guarda `KICK_CLIENT_ID` y `KICK_CLIENT_SECRET` en el servicio Docker. En **Configuración → Conectar Kick**, el titular del canal autoriza `channel:read` y `events:subscribe`. Confirma que el panel muestre el canal esperado. Para permitir acciones, el propietario vuelve a Configuración y elige **Autorizar moderación**. Esta segunda autorización agrega `moderation:chat_message:manage` y `moderation:ban`. La activación de la moderación automática se confirma por separado.

Kick identifica el canal de la cuenta que autoriza la conexión. La API pública no expone un listado oficial de los canales que una cuenta modera. Los distintivos de chat pueden mostrarse en el feed, mientras que el acceso al panel se asigna por canal a las identidades de WorkOS. [Canales de Kick](https://docs.kick.com/apis/channels) · [API pública de Kick](https://api.kick.com/swagger/index.html)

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
