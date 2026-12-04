# Instalar y verificar El Gato de la W

## Instrucción para el agente

> Sigue este archivo desde la raíz del proyecto. Identifica qué recursos ya existen, reutiliza los del equipo cuando correspondan, instala las dependencias, configura el despliegue, verifica OAuth y el webhook de Kick, y comprueba el relay de Jev. Ejecuta las comprobaciones que estén a tu alcance. Pide intervención solo si falta un permiso, un acceso o una decisión que el equipo deba tomar. Termina con un informe de lo que observaste en la instalación y lo que queda pendiente.

## 0. Identificar el destino y el alcance

Antes de cambiar recursos, reúne estos datos de los accesos disponibles y de la persona responsable. Si falta algo, pregunta por los datos pendientes de una sola vez y avanza con las comprobaciones locales independientes.

| Dato                 | Qué verificar                                                                                                                                                                                            |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Repositorio          | Cuenta, repositorio, rama y versión que se va a desplegar.                                                                                                                                               |
| Hosting y base       | Workspace y servicio Docker autorizados, región, PostgreSQL existente o Blueprint nuevo, y presupuesto aprobado si hacen falta recursos pagos.                                                           |
| URL del panel        | Dominio HTTPS definitivo del servicio Docker, usado por el navegador, la redirección OAuth y el webhook.                                                                                                 |
| Cuenta de Kick       | Quién administra la app de desarrollador y qué canal va a dar su consentimiento. Pueden ser cuentas distintas.                                                                                           |
| Proyecto Vercel      | Equipo, proyecto existente o nuevo, entorno **Production** y dominio estable del relay.                                                                                                                  |
| Canal y operadores   | Slug esperado en Kick, ID interno del espacio y quién tendrá rol `owner`.                                                                                                                                |
| Autorización de Kick | Referencia a la autorización previa por escrito para enviar el chat del canal a Vercel AI Gateway y TypeSafe. Si falta, continúa con la instalación y OAuth. Marca la clasificación real como pendiente. |

El despliegue incluido usa Docker para Next.js, Express y el worker. PostgreSQL en Neon guarda la cola y el estado. Una función de Vercel usa OIDC para llegar a Jev. Los callbacks de Kick apuntan al dominio del panel. El relay `/api/jev` vive en Vercel. Reutiliza recursos compatibles. Pide autorización antes de crear recursos pagos, publicar un entorno, cambiar una app compartida o iniciar la prueba real. Deja que el titular complete 2FA, el consentimiento de Kick y la confirmación de activación cuando correspondan. Introduce los secretos directamente en los gestores aprobados y deja solo referencias en el informe. Las instrucciones de apagado inicial se refieren a una instalación nueva. Si el destino ya modera otros canales, inspecciona el estado sin alterar los flags compartidos y acuerda una ventana de cambio o un entorno aparte.

## 1. Instalar y comprobar el proyecto

1. Confirma que la raíz contiene `package.json`, `package-lock.json`, `Dockerfile`, `render.yaml`, `server/` y `deploy/vercel-jev/api/jev.js`. Si llegó un ZIP, extrae esta carpeta y usa esa raíz como directorio del servicio.
2. Usa Node.js 22.15 o superior. Docker y el relay están configurados para Node 24. Ejecuta los siguientes comandos con un entorno limpio. `npm test` usa una base aislada y dobles de transporte. `TEST_DATABASE_URL`, si se usa, debe apuntar solo a la base de pruebas admitida por la suite.

   ```sh
   node --version
   npm ci
   npm run build
   npm test
   ```

3. Ejecuta `npm run dev` para revisar la consola local en `http://localhost:4317`. Comprueba Moderación, `/reglas/`, `/revision/` y `/configuracion/`. Verifica que las rutas carguen al recargar directamente. Mantén `SIM_GENERATOR=false` y `SEED_HISTORY=false` para el recorrido de instalación. Crear una regla y retirarla en una base desechable permite verificar la interfaz sin enviar chat a Kick ni a Jev.
4. Usa el archivo de bloqueo existente. La instalación de Vercel se hace más adelante. No instales una copia global de una herramienta si ya tienes una CLI o un conector autorizado que cubra la tarea.

## 2. Preparar el panel, Neon y el primer operador

1. En el workspace confirmado, identifica por separado el servicio Docker y la base Neon de este proyecto. Si hace falta una base, créala desde [Vercel Marketplace](https://vercel.com/marketplace/neon/neon) en la región más cercana al worker. El ejemplo usa Oregon (`pdx1` en Neon). Verifica el plan antes de provisionar. Elige PostgreSQL sin Neon Auth ni Neon Realtime. Si el proyecto de Vercel es únicamente el relay, su función no usa el secreto de conexión. Puedes aprovisionar la base sin vincularla al relay o vincularla solo al ambiente de trabajo aprobado. Obtén la conexión **directa** (`DATABASE_URL_UNPOOLED` en la integración, o **Direct connection** en Neon) y guárdala como `DATABASE_URL` en el servicio Docker. El Blueprint `render.yaml` crea solo el servicio y solicita esa variable. Si ya hay una base con datos, conserva su configuración hasta acordar y probar el traslado. Instala el servicio con `WORKER_MODE=combined`, salvo que ya se haya provisionado un worker separado. [Neon administrado por Vercel](https://neon.com/docs/guides/vercel-managed-integration)
2. Configura [WorkOS AuthKit para el equipo](docs/entrega.md#acceso-de-moderadores-con-workos-authkit). Reutiliza la aplicación del entorno correcto y registra el callback con el origen exacto del panel. En `OPERATORS` agrega al propietario inicial con `workosEmail` o `workosUserId` y su rol por canal. Autoriza a los moderadores desde **Configuración → Moderadores**. Usa IDs de canal con letras ASCII en minúsculas, cifras, guiones o guiones bajos. Para conservar temporalmente una clave existente, mantén el `keyHash` de ese operador. Retíralo tras verificar su acceso con WorkOS.
3. Define las variables en el servicio, no en un archivo versionado. El contenedor ya define `NODE_ENV=production` y `HOST=0.0.0.0`.

   | Variable de Docker                                   | Valor y comprobación                                                                                                                                                                                          |
   | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `DATABASE_URL`                                       | Conexión directa de Neon con TLS. Copia `DATABASE_URL_UNPOOLED` del proyecto de referencia en este secreto de Render.                                                                                         |
   | `APP_ORIGIN`                                         | Origen HTTPS exacto del panel, sin ruta ni barra final. Si falta en Render, el código toma el origen de `RENDER_EXTERNAL_URL`. Para un dominio propio, configúralo explícitamente.                            |
   | `OPERATORS`                                          | Arreglo JSON con las identidades de WorkOS y roles por canal. Incluye al propietario del espacio de prueba.                                                                                                   |
   | `WORKOS_CLIENT_ID`                                   | Client ID de la aplicación AuthKit de este entorno. Si seleccionas un cliente confidencial, guarda también `WORKOS_API_KEY` en el servidor.                                                             |
   | `CREDENTIAL_KEY`                                     | Clave estable de 32 bytes en base64. En otro host puedes generarla con `openssl rand -base64 32` dentro de un flujo privado. Conserva el valor existente y su respaldo para poder descifrar los grants OAuth. |
   | `KICK_CLIENT_ID` y `KICK_CLIENT_SECRET`              | De la app de Kick autorizada. Se incorporan en el paso 3.                                                                                                                                                     |
   | `GATEWAY_RELAY_URL`                                  | URL HTTPS del proyecto Vercel con la ruta exacta `/api/jev`. Se incorpora en el paso 4.                                                                                                                       |
   | `GATEWAY_RELAY_SECRET`                               | Mismo secreto que tendrá la función de Vercel. Se incorpora en el paso 4.                                                                                                                                     |
   | `ENABLE_LIVE`                                        | `false` durante la instalación.                                                                                                                                                                               |
   | `GATEWAY_TRANSFER_APPROVALS`                         | `{}` en una instalación nueva sin autorización. Preserva referencias válidas de otros canales si administras un entorno existente.                                                                            |
   | `SIM_GENERATOR`, `SEED_HISTORY`, `KICK_RECEIPT_TEST` | `false` en el servicio de entrega.                                                                                                                                                                            |

4. Despliega en el destino confirmado. Comprueba que el certificado TLS corresponda al dominio final y que el servicio persista tras un redeploy. Para comprobar los endpoints, configura `APP_ORIGIN` en tu terminal con la URL pública del panel, sin credenciales:

   ```sh
   for route in /healthz /readyz / /reglas/ /revision/ /configuracion/; do
     curl --fail --silent --show-error --max-time 10 \
       --output /dev/null --write-out '%{http_code} %{url_effective}\n' \
       "${APP_ORIGIN}${route}" || exit 1
   done
   ```

5. Espera `200` en todos. `/readyz` comprueba el pulso del worker y el acceso a la base, no las credenciales de Kick ni Jev. Comprueba también que `/api/session` devuelva `401` en un navegador sin sesión. Entra con el operador autorizado y verifica que aparezca el espacio correcto y que **Configuración** permita conectar Kick. Si `/readyz` devuelve `503` después del arranque, revisa `DATABASE_URL`, TLS, la migración inicial y si el worker está lanzado antes de seguir. [Blueprint de Render](https://render.com/docs/blueprint-spec)

## 3. Verificar o crear la app de Kick y actualizar las URLs

1. Abre **Configuración → Developer** en la cuenta de Kick autorizada. Busca la app existente por nombre y Client ID. Confirma con el equipo que sus credenciales pertenecen a ese registro. Que una app tenga el mismo nombre no basta. Si no existe, crea una app identificable para esta instalación cuando esté autorizado. Si Kick requiere 2FA, inicio de sesión o aceptación de términos, pide al responsable que complete ese paso y retoma el flujo. [Portal de desarrollador de Kick](https://kick.com/settings/developer) · [Ayuda de Kick Dev](https://help.kick.com/en/articles/8159966-kick-dev)
2. Revisa las URLs actuales. Si la app apunta a un localhost, túnel o dominio de otro despliegue, actualízalas a las de esta instalación. Si varios entornos usan la app, confirma quién consume el webhook antes de cambiarlo. Una app separada es preferible cuando conservar ambas instalaciones requiere dos destinos distintos. Guarda los cambios y vuelve a abrir la app para verificar los valores persistidos.

   | Campo en Kick                         | Valor exacto                     |
   | ------------------------------------- | -------------------------------- |
   | Redirect URL / OAuth callback         | `<APP_ORIGIN>/api/kick/callback` |
   | Webhook URL, con webhooks habilitados | `<APP_ORIGIN>/api/kick/webhook`  |

   Usa HTTPS, sin barras extra al final de estas rutas. La redirección del backend hacia `/configuracion/` ocurre después del OAuth. El webhook debe aceptar `POST` sin exigir una sesión del panel y debe recibir el cuerpo intacto para verificar la firma. No reutilices la URL de Vercel ni un túnel que ya cerró. [OAuth oficial](https://docs.kick.com/getting-started/generating-tokens-oauth2-flow) · [Webhooks oficiales](https://github.com/KickEngineering/KickDevDocs/blob/main/events/introduction.md)

3. Carga `KICK_CLIENT_ID` y `KICK_CLIENT_SECRET` en el entorno del servicio Docker. Usa campos distintos y el par de la app verificada. Redepliega o reinicia el servicio. Conserva un secreto válido existente. Si solo se puede obtener uno nuevo rotándolo, coordina primero el impacto sobre los grants y las demás instalaciones.
4. Entra al panel por el mismo `APP_ORIGIN`. En **Configuración**, el propietario del espacio elige **Conectar Kick** y el titular del canal confirma el OAuth. La primera solicitud usa `channel:read` y `events:subscribe`. El navegador vuelve a `/configuracion/` con **Conectado** y el canal esperado. Para permitir acciones, el titular elige **Autorizar moderación** y acepta también `moderation:chat_message:manage` y `moderation:ban`. Recarga y confirma que la conexión y sus permisos persisten. Si estaba vinculado otro canal, coordina su migración con el equipo antes de revocar o reemplazar el acceso.
5. Si el callback falla, compara el `redirect_uri` efectivo con el guardado en Kick y el `APP_ORIGIN` del proceso, carácter por carácter. Repite el flujo desde el mismo navegador y sesión si aparece `oauth_state`. Si aparece `kick_grant_incomplete` o `reconnect_with_actions`, verifica los permisos de la app y renueva la conexión desde Configuración. Evita capturar o compartir la URL de retorno con `code` o `state`.
6. Considera comprobado **OAuth y el canal**, no entrega de eventos ni moderación. Un `204` aislado en el webhook con el envío desactivado no prueba firma, suscripción ni recepción de chat. La verificación de eventos reales se realiza en el paso 5.

## 4. Verificar o crear el proyecto de Vercel y vincular Jev

1. En el equipo de Vercel confirmado, localiza el proyecto dedicado al relay. Verifica la organización propietaria, el dominio, la rama y el entorno. Si creas un proyecto conectado al repositorio, usa `deploy/vercel-jev` como **Root Directory** y **Other** como framework. Para vincular esa modalidad con CLI, ejecuta los comandos desde la raíz del repositorio y selecciona el proyecto configurado. Comprueba que `.vercel/project.json`, si existe, coincida con el equipo y el proyecto antes de desplegar. Si el equipo decide usar un proyecto independiente solo por CLI, prepara un directorio separado que contenga únicamente los archivos de `deploy/vercel-jev` y deja la raíz del proyecto de Vercel en ese directorio. [Vercel en repositorios con subdirectorios](https://vercel.com/docs/monorepos)

   ```sh
   vercel whoami
   vercel link
   vercel env ls production
   ```

2. En el proyecto, confirma OIDC en **Project Settings → Security** y la exposición de variables de sistema, que la función usa para reconocer el entorno Vercel. Configura `GATEWAY_RELAY_ENABLED=false` en **Production** mientras falte autorización. Genera un `GATEWAY_RELAY_SECRET` compartido de 64 caracteres hexadecimales, por ejemplo con `openssl rand -hex 32` dentro del gestor de secretos. Pon el mismo valor en Vercel **Production** y en Docker. No publiques valores previos de `.env`, JWT de desarrollo ni claves de AI Gateway. El relay toma el token OIDC de la solicitud de Vercel.
3. Antes de habilitar el relay, verifica en el equipo de Vercel que tenga acceso a AI Gateway y disponibilidad del modelo `typesafe-ai/jev-1.14.0`. Comprueba presupuesto, cuotas y retención para el entorno real. La lista pública de modelos solo verifica que exista el identificador. No demuestra acceso, saldo ni cuotas de esa cuenta.
4. Una vez autorizado el despliegue público, corre `vercel deploy --prod` desde la raíz que vinculaste en el punto anterior o despliega por Git a la rama configurada. Usa `vercel inspect` o el dashboard para confirmar proyecto, entorno, estado **Ready** y dominio definitivo. Si editas variables de entorno después, vuelve a desplegar para que la función reciba los valores nuevos. [Vercel CLI y vinculación](https://vercel.com/docs/cli/link) · [Variables](https://vercel.com/docs/cli/env) · [OIDC](https://vercel.com/docs/oidc) · [TypeSafe en AI Gateway](https://vercel.com/docs/ai-gateway/sdks-and-apis/typesafe)
5. Configura `GATEWAY_RELAY_URL=https://DOMINIO-DEL-PROYECTO/api/jev` en Docker y aplica los cambios. La URL requiere HTTPS y la ruta exacta `/api/jev`, sin otro sufijo, query ni fragmento. Desde una red equivalente a la del worker, comprueba que el endpoint sin credencial responda `401`. Si una pantalla de Vercel Authentication intercepta la solicitud, revisa el dominio de producción y su protección para llamadas servidor a servidor. Conserva la autenticación con el secreto del relay.
6. Ejecuta una sonda autenticada `HEAD` usando el valor del secreto inyectado por el gestor de secretos a las variables del proceso. El siguiente comando imprime solo el código HTTP y no ejecuta inferencia:

   ```sh
   node --input-type=module <<'NODE'
   const { GATEWAY_RELAY_URL: endpoint, GATEWAY_RELAY_SECRET: secret } = process.env;
   if (!endpoint || !/^[a-f0-9]{64}$/.test(secret ?? '')) {
     throw new Error('Faltan las variables del relay o el secreto tiene un formato inválido');
   }
   const response = await fetch(endpoint, {
     method: 'HEAD',
     redirect: 'error',
     headers: { authorization: `Bearer ${secret}` },
     signal: AbortSignal.timeout(8000),
   });
   console.log(`Relay HEAD ${response.status}`);
   NODE
   ```

   | Respuesta                                | Cómo interpretarla                                                                                                                                                            |
   | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `401` sin secreto                        | La función recibe la solicitud y exige autenticación.                                                                                                                         |
   | `401` con secreto                        | Revisa coincidencia, formato y versión desplegada. Distingue esta respuesta de un bloqueo de Vercel Authentication.                                                           |
   | `503` autenticado, con relay desactivado | Resultado esperado antes de autorización. Aún no demuestra OIDC.                                                                                                              |
   | `503` autenticado, con relay activado    | Comprueba que el despliegue efectivo reciba el flag, `VERCEL=1` y el encabezado OIDC.                                                                                         |
   | `204` autenticado, con relay activado    | El relay reconoce su secreto y recibe un token OIDC de ejecución con formato válido. Falta una evaluación autorizada para demostrar que AI Gateway acepta ese token y modelo. |
   | `404` o redirección                      | Comprueba el dominio, la raíz del proyecto, la protección de despliegue y `/api/jev`.                                                                                         |

## 5. Activar y probar el chat real cuando haya autorización

1. Si el equipo aún no tiene permiso escrito de Kick para compartir el chat con Vercel AI Gateway y TypeSafe, entrega la instalación con **Conectado** y el procesamiento apagado. Informa qué se verificó y qué queda pendiente. No uses un directo, un mensaje del titular ni un túnel para sortear el permiso. El OAuth autoriza el acceso de la app, y la transferencia se rige por separado. [Acuerdo de desarrolladores de Kick](https://dev.kick.com/terms-of-service)
2. Con autorización, confirma canal, procesadores y uso permitido. Guarda en Docker la referencia de esa autorización en `GATEWAY_TRANSFER_APPROVALS` por ID interno. Por ejemplo, `{"canal-prueba":"referencia-del-equipo"}`. Enciende `GATEWAY_RELAY_ENABLED=true` en Vercel y `ENABLE_LIVE=true` en Docker. Aplica los cambios a la función y a todos los procesos del servicio. Obtén `204` en la sonda autenticada antes de continuar. Revisa que la consola ya no indique autorización pendiente.
3. Crea con el equipo una regla explícita con acción **Revisar**, sin acciones destructivas para la primera prueba. En un canal con reglas previas, usa un espacio de prueba autorizado o coordina la configuración para evitar que apliquen sanciones durante la prueba. El propietario confirma **Activar moderación** desde Moderación. Antes del directo, la consola debería indicar **Esperando transmisión**. En este estado se espera la suscripción `livestream.status.updated` y que no quede activa `chat.message.sent` para ese canal.
4. Con permiso y con el titular presente, inicia un directo corto en el canal de prueba. Verifica **En directo**, que `chat.message.sent` esté activa y que Kick entregue un evento firmado. Usa un mensaje acordado de ese chat real. El titular y los moderadores pueden aparecer como exentos. Para verificar la cola de revisión, usa un participante autorizado que no sea propietario, moderador ni usuario exento. Verifica la regla, decisión, latencia, que no se ejecute ninguna sanción y los datos de uso agregados en AI Gateway. Una decisión válida confirma el flujo de Jev de punta a punta. [Eventos y payloads de Kick](https://github.com/KickEngineering/KickDevDocs/blob/main/events/event-types.md)
5. Termina el directo. Comprueba que el estado vuelva a **Esperando transmisión**, que desaparezca la suscripción del chat tras el siguiente ciclo del worker y que no se acepten mensajes nuevos para Jev. La suscripción de estado permanece para el próximo directo. Espera hasta el siguiente ciclo de reconciliación antes de diagnosticar un evento de inicio o fin ausente. Registra si hubo una solicitud que ya estaba en curso al cerrar, sin confundirla con nueva admisión fuera de directo.
6. Comprueba la **Parada de emergencia** solo en el espacio acordado. El operador puede bloquear la entrada de nuevas evaluaciones y sanciones. El propietario decide cuándo reanudar. Para detener globalmente una instalación, deja `ENABLE_LIVE=false` en todos los servicios y `GATEWAY_RELAY_ENABLED=false` en Vercel. Si cambia el dominio o se hace rollback, valida de nuevo las URLs de Kick, el servicio, el worker y el relay. Conserva los registros necesarios para la investigación y evita desconectar el canal como prueba rutinaria, porque la desconexión revoca el acceso y elimina datos asociados.

## 6. Entregar el informe

Devuelve solo identificadores y URLs autorizados, versiones y resultados observados. Usa los estados **Verificado**, **Configurado**, **Pendiente** o **Bloqueado**. Una configuración guardada todavía puede estar pendiente de una prueba real.

| Comprobación         | Evidencia sin secretos                                                                                          |
| -------------------- | --------------------------------------------------------------------------------------------------------------- |
| Código y compilación | Rama o versión, `npm ci`, `npm run build`, `npm test`.                                                          |
| Despliegue y base    | Servicio y base Neon vinculada, `/healthz` y `/readyz`, rutas al recargar y control de sesión.                  |
| App y OAuth de Kick  | App y cuenta verificadas, callback y webhook persistidos, slug correcto y estado conectado.                     |
| Vercel y Jev         | Equipo, proyecto, dominio del relay, respuesta de `HEAD`, y evaluación real solo si fue autorizada y observada. |
| Ciclo del directo    | Inicio, recepción firmada, decisión, fin y retiro de `chat.message.sent`, si se probó.                          |
| Pendientes           | Bloqueo concreto, persona que lo resuelve y siguiente acción mínima.                                            |

Incluye [la guía de operación](docs/entrega.md) y [la política de datos](docs/api-and-privacy.md) para el equipo que va a mantener la instalación.
