# BodeGasosur — Versionado y despliegue

Cómo se numeran las versiones del sistema, qué significa cada número y cómo llega el
código a manos de Gasosur. Aplica desde `v0.1.0` en adelante.

## 1. Una versión es un estado del código, no un estado del servidor

El sistema se versiona desde ahora, aunque viva en `localhost` y falten fases por
construir. El despliegue *consume* una versión; no la crea.

El valor está en poder decir «las existencias dejaron de cuadrar entre la 0.4 y la 0.5» y
tener el diff exacto, en vez de recorrer el historial a ciegas. Esa capacidad se necesita
más durante el desarrollo que después.

## 2. Un solo número para todo el sistema

No hay versión de frontend y versión de backend por separado. Next.js compila las
pantallas, las acciones de servidor y las reglas de inventario en un **solo despliegue**,
que sale de un solo repositorio. El desfase entre las capas es imposible por construcción,
y un tag describe el sistema entero.

Es una consecuencia del stack elegido ([01-arquitectura.md](01-arquitectura.md) §4.2) y
conviene no perderla inventando versiones paralelas.

## 3. Qué significa cada número

Versionado semántico, definido para una aplicación interna y no para una librería:

| | Cuándo sube | Ejemplo |
|---|---|---|
| **MAYOR** | Cambia la forma de trabajar de Compras, o hay una migración de datos irreversible | Rehacer la captura de salidas como asistente de tres pasos |
| **MENOR** | Se completa una fase, o llega una capacidad nueva visible para quien captura | Fase 5, entradas con moneda y capas de costo |
| **PARCHE** | Correcciones, sin capacidad nueva | El kardex ordenaba mal los movimientos del mismo día |

La regla mira **la capacidad que gana el usuario**, no cuánto código costó. Agregar una
tabla al panel del Superadmin es una entrada en `definiciones.ts`
([01-arquitectura.md](01-arquitectura.md) §4.4) y aun así es MENOR. Mover un botón de
lugar no es MAYOR aunque toque muchas pantallas.

Los cambios que solo tocan la interfaz se numeran con la misma regla. La fase 9 —tablero,
estados vacíos, responsivo en celular, confirmaciones— no toca el modelo de datos y es una
MENOR completa, porque cambia lo que Compras puede hacer.

## 4. La línea del tiempo

```text
v0.1.0        fases 0 y 1 — cimientos, modelo de datos y catálogos
v0.2.0        fase 2 — cimientos corregidos
v0.3.0        fase 3 — usuarios y permisos
  …           una MENOR por fase
v0.8.0        fase 8 — reportes
v1.0.0-rc.1   se le presenta a Gasosur para aprobación
v1.0.0-rc.2   correcciones de esa revisión
v1.0.0        aprobado y desplegado en el destino elegido
```

El orden de las fases está en [entregables por fase](entregables-fases/README.md).

**Las `rc` no son adorno.** Entre «lo terminé» y «Gasosur lo aprobó» va a haber al menos
una ronda de observaciones, y hace falta poder decir *«eso quedó corregido en la rc.2»* con
precisión.

**`v1.0.0` no significa «sin defectos», significa «hay datos reales de Gasosur aquí
dentro».** Ese es el corte que cambia las reglas.

## 5. Las reglas

**Mientras el sistema esté en `0.x`, romper está permitido.** Es lo que declara el cero. La
fase 2 migra todas las llaves primarias a UUIDv7 y eso está bien ahora; después de
`v1.0.0` sería una MAYOR con plan de migración.

**A partir de `v1.0.0`, migraciones expansivas.** Nunca eliminar una columna en un solo
paso: agregar la nueva como opcional, rellenar, dejar de escribir en la vieja, y quitarla
una versión después. Suena excesivo hasta el primer despliegue que falla a la mitad con
Compras capturando.

**Cada versión anota su migración.** En el CHANGELOG, junto a la versión, la última
migración de Prisma que incluye. Es lo que permite responder «¿a qué estado de base
corresponde lo que está corriendo?» sin adivinar.

**Los parches posteriores a `v1.0.0` salen de `production`, no de `main`.** Una rama
`hotfix/...` sale de lo que corre, se etiqueta `v1.0.1`, se despliega y vuelve a `main`
(§7). Así una corrección urgente no arrastra lo que esté a medias en `main`.

**El CHANGELOG se escribe para Compras, no para el desarrollador.** Diana y Oscar son
quienes lo van a leer: «ahora puedes capturar en cajas o en piezas», no «refactorizado el
servicio de movimientos».

## 6. El ritual, que son cuatro pasos

Al publicar una versión, sea el cierre de una fase, una `rc` o un ajuste:

1. **`release/vX.Y.Z`** sale de `main`, sube `version` en `package.json` y agrega la entrada
   en [`CHANGELOG.md`](../CHANGELOG.md), con la línea «Etiqueta `vX.Y.Z`, sobre el commit
   que la publica en `production`». Entra a `main` por PR, con *squash*.
2. **Un PR de `main` a `production`**, mezclado con *Create a merge commit* (§7).
3. **La etiqueta va en ese commit de mezcla**, que es lo que corre y lo que muestra la barra
   lateral (§9):

   ```bash
   git fetch origin
   git tag -a v1.0.0 -m "Versión 1.0.0" origin/production
   git push origin v1.0.0
   ```

4. **Desplegar `production`**: primero `bodegasosur-ops`, después la aplicación (§8).

Los títulos de commit siguen [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/),
con la descripción en español, y el cuerpo es prosa que describe decisiones.

## 7. Ramas: mezclar y desplegar son dos actos distintos

Si producción se despliega con cada push a `main`, trabajar con ramas no lo evita: cambia
*cuándo* llega el código a `main`, pero el merge sigue siendo el despliegue.

La separación se consigue con **una rama `production`**, que es de donde Sevalla despliega
la aplicación y `bodegasosur-ops`. Nació el 2026-12-15 en `v0.9.1` (`e5eead3`):

| Rama | Qué guarda | Cómo entra el código |
|---|---|---|
| `feat/...`, `fix/...`, `docs/...` | Una tarea en curso | Commits directos |
| `main` | Lo terminado y revisado que aún no llega a producción | PR con *squash* |
| `release/vX.Y.Z` | La preparación de una versión (§6) | Sale de `main` y vuelve por PR |
| `production` | **Lo que corre en Sevalla** | PR desde `main` o `hotfix/...`, con commit de mezcla |
| `hotfix/...` | Una corrección urgente de lo que ya corre | Sale de `production` |

Empujar a una rama no despliega nada: Sevalla tiene `auto_deploy` apagado y no hay preview
apps (§8). Producción ocurre por un acto deliberado -mezclar `main` en `production` y
desplegar- que además queda registrado en el historial.

Aquí sí aparece una rama larga, y la justifica **desacoplar «ya lo mezclé» de «Gasosur ya
lo está usando»**, no mantener versiones viejas en paralelo, que no es un caso de este
proyecto. No hay una rama `development` aparte: ese papel es el de `main`.

**A `production` se entra con commit de mezcla, nunca con *squash* ni *rebase*.** El
*squash* crearía en cada publicación un commit que `main` no tiene, y el siguiente PR
volvería a listar lo ya publicado y a repetir sus conflictos; *Rebase and merge* también
crea commits nuevos. Con el commit de mezcla, cada PR de `main` a `production` lleva solo
lo nuevo.

**Un parche urgente**, después de `v1.0.0`:

1. `hotfix/<descripcion>` sale de `production`, sin lo que esté a medias en `main`.
2. Se corrige y se sube la versión de parche en `package.json` y en el CHANGELOG.
3. PR a `production`, etiqueta `v1.0.1` en su commit de mezcla y despliegue, como en §6.
4. PR de la misma rama a `main`, con *squash*, para que la siguiente versión no lo pierda.

Si `main` vuelve a cambiar esas líneas antes de la siguiente versión, el PR de `main` a
`production` marca conflicto. Se resuelve en una rama aparte, que sale de `main`, mezcla
`production` y deja lo de `main`; el PR a `production` sale de esa rama.

**Las reglas viven en dos rulesets de GitHub:**

| Acción | `main` | `production` |
|---|---|---|
| Borrar la rama o forzar el push | Prohibido | Prohibido |
| Quién la actualiza | El administrador, y solo mezclando un PR | Igual |
| Método de mezcla | Solo *squash* | Solo commit de mezcla |
| Revisión | Una aprobación de code owner | No obligatorio si ya está en `main`, y los parches no esperan |
| Conversaciones resueltas | Obligatorias | Obligatorias |
| Historial lineal | Obligatorio | No, porque prohíbe los commits de mezcla |

## 8. Despliegue: Sevalla + Supabase

**Decisión (2026-10-10):** la aplicación en **Sevalla** y la base en **Supabase**, en proveedores separados. Cierra el hallazgo **D1** de la [auditoría](cimientos-word/04-auditoria-arquitectura.docx): un contenedor con `node server.js` en lugar de funciones serverless. **Sevalla se confirmó el 2026-11-19**, con dominio propio. Si alguna vez hiciera falta cambiar, el plan B es Render en Virginia con la misma base.

Mientras dure el desarrollo el sistema sigue siendo local ([01-arquitectura.md](01-arquitectura.md) §5). Producción con datos reales llega en `v1.0.0`.

| Pieza | Elección |
|---|---|
| Aplicación | Sevalla Application Hosting, **Ashburn** (`us-ashburn-1`, en OCI), con el [`Dockerfile`](../Dockerfile): tamaño S1, una instancia y sin autoescalado (ver «Tamaño e instancias») |
| Dominio | **`bode.gasosurnet.com`**: un `CNAME` a `to.sevalla.app` en el DNS de Cloudflare de `gasosurnet.com`, sin proxy |
| Base | Supabase Pro, **`us-east-1`** (Virginia del Norte) |
| Conexión de la aplicación | **Directa** (`db.<proyecto>.supabase.co`), con el complemento IPv4. Supavisor en modo sesión (5432) solo como alternativa; nunca el modo transacción (6543) |
| Conexión del dueño | **Directa**, desde `bodegasosur-ops` (migraciones y respaldos) o desde una terminal |
| Respaldos | **Backblaze B2**, US East: un `pg_dump` cifrado cada 3 horas, desde `bodegasosur-ops` |
| Monitoreo de los cron | **Healthchecks.io**, plan gratuito: avisa por correo si una corrida no llega |

**La base va donde está la aplicación.** Abrir el tablero suma doce consultas (cinco de sus tarjetas y siete de los contadores de la barra lateral) y confirmar un movimiento encadena varias con candados puestos: dentro de Ashburn cada ida y vuelta cuesta 1–2 ms; contra Ohio, 10–15 ms, y los candados duran lo mismo de más.

**Separadas, porque el libro contable no debe depender del hosting de la aplicación.** La
aplicación se puede cambiar de proveedor sin tocar la base; los proyectos que lean `catalogo_gasosur` se conectan a la base y no a Sevalla; y la credencial del dueño nunca
está en el contenedor de la aplicación.

### La zona horaria con un pooler

Supavisor **solo reenvía `search_path`** a PostgreSQL y descarta el resto de las `options` de arranque, incluido el `-c TimeZone=UTC` del que dependen `src/lib/db.ts` y `prisma/comun.ts` (§4.5 de [01](01-arquitectura.md)). A través del pooler, cada instante quedaría corrido seis horas sin un solo error.

Por eso el usuario de ejecución lleva **`timezone = 'UTC'` en su rol**, junto con
`idle_in_transaction_session_timeout = '30s'` para que una conexión cortada a media
transacción no deje candados puestos. Los fija `npm run db:usuario-app`, y
`prisma/sql/privilegios.test.ts` lo vigila conectándose sin `options`. El dueño no lleva UTC
en su rol —la base enseña la hora de México—, así que los scripts que escriben como él
**se niegan a pasar por Supavisor** y exigen la conexión directa.

### Supabase, el día que se crea el proyecto

- **Complemento IPv4** (*Add-ons → Dedicated IPv4 address*). Sin él, la conexión directa
  solo existe por IPv6, y ni Sevalla ni muchas redes domésticas lo tienen.
- **Sin permisos por omisión para los roles de Supabase.** En `public`, todo lo que crea
  `postgres` nace con todos los permisos para `anon`, `authenticated` y `service_role`. Se
  quitan **antes** de la primera migración, como `postgres`:

  ```sql
  ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated, service_role;
  ```

- **Data API apagada antes de la primera migración** (*Integrations → Data API*). El esquema
  no define políticas RLS; con la API encendida, la llave pública podría leer costos y
  proveedores sin pasar por la aplicación.
- **Sin la integración con GitHub.** Aplica migraciones desde `supabase/migrations` en cada
  push: sería un segundo camino para cambiar el esquema de producción.
- **Plan Pro antes de producción.** El gratuito pausa el proyecto por inactividad y no
  respalda.
- **TLS verificado.** El CA de Supabase va en [`certificates/`](../certificates/README.md)
  y las dos URL terminan en `?sslmode=verify-full&sslrootcert=<ruta al CA>`. El motor de
  migraciones de Prisma ignora `verify-full` sin avisar y llama `sslcert` al CA;
  `prisma.config.ts` traduce la URL para él, así que se escribe una sola vez.
- **Enforce SSL** encendido (*Database → Settings → SSL Configuration*): la base rechaza
  cualquier conexión sin TLS. Al encenderlo, Supabase cierra al momento las conexiones sin
  TLS y deja intactas las que ya lo usan; no reinicia la base. Después se vuelve a correr
  `revisar-conexion.mjs` y se revisan los resultados.
- **Network Restrictions**: la IP de salida de Sevalla en Ashburn, `129.80.131.65/32`, y,
  mientras dure la operación, la de quien migra. Esa IP la comparten todos los clientes de
  Sevalla en Ashburn y Sevalla no ofrece una dedicada ([06](06-soporte-sevalla.md) §3): la
  lista reduce quién puede intentar conectarse, pero la defensa es la credencial.
- **Una contraseña distinta para cada usuario**, larga, aleatoria y ASCII imprimible. La del
  dueño se cambia en *Project Settings → Database*. La de la aplicación se cambia en
  `DATABASE_URL` y se aplica con `DOTENV_CONFIG_PATH=.env.supabase npm run db:usuario-app`,
  desde una terminal sin las variables del `.env` local; después va la misma URL en
  Sevalla. Supabase escribe cada DDL en su bitácora (`log_statement = ddl`), así que el
  script manda el verificador SCRAM, nunca la contraseña.
- **La versión de PostgreSQL.** Supabase está en 17 y `docker-compose.yml` en 16. La suite
  pasa en 17, también con un dueño sin superusuario como el de Supabase, salvo las doce
  pruebas que fabrican inventario dañado con `session_replication_role`, que exige
  superusuario (verificado el 2026-10-12). Alinear el `docker-compose.yml` obliga a recrear
  el volumen local de cada desarrollador; queda pendiente.
- **Después del bootstrap**, `anon` y `authenticated` no deben tener privilegios en
  `public` ni en `catalogo_gasosur`:

  ```sql
  SELECT grantee, table_schema, count(*) FROM information_schema.role_table_grants
   WHERE grantee IN ('anon', 'authenticated') AND table_schema IN ('public', 'catalogo_gasosur')
   GROUP BY 1, 2;   -- vacío
  ```

  Tampoco deben ejecutar funciones de `public`, y cada función fija su `search_path`
  (migración `20261021120000_funciones_endurecidas`; el asesor de seguridad de Supabase
  deja de marcar `function_search_path_mutable`). Una función nueva se declara con
  `SET search_path = pg_catalog, public, pg_temp` y, si la aplicación la llama, con su
  `GRANT EXECUTE` a `bodegasosur_ejecucion`:

  ```sql
  SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND has_function_privilege('anon', p.oid, 'EXECUTE');   -- 0
  ```

### Sevalla

- **Build con el `Dockerfile`, no con Nixpacks**, que toma Node 18 por omisión. La imagen
  es `output: "standalone"`, corre con Node 24 como usuario sin privilegios y no lleva
  migraciones ni la credencial del dueño.
- **Variables.** Al construir: las `NEXT_PUBLIC_*`, que quedan incrustadas en el navegador.
  En ejecución: `DATABASE_URL`, `CLERK_SECRET_KEY`, `CLERK_WEBHOOK_SIGNING_SECRET`,
  `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `URL_APLICACION` y, para la alerta diaria,
  `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`, `CORREO_REMITENTE`, `CRON_SECRET` y
  `LATIDO_ALERTA_URL`.
  `URL_APLICACION` es además el único origen cuyas sesiones de Clerk se aceptan; sin ella,
  en producción, ninguna petición pasa de `src/proxy.ts`. **Nunca `DATABASE_URL_MIGRACIONES`:** en Sevalla las variables son de la aplicación, no del proceso, y cualquier proceso la vería. Vive solo en `bodegasosur-ops`.
- **Readiness y liveness en `/api/salud`**, que no consulta la base: si Supabase cae,
  reiniciar la aplicación en bucle no arregla nada. La readiness es lo que hace que un
  despliegue no corte el servicio.
- **Caché de borde apagada.** Todas las páginas se renderizan con sesión; cachearlas
  enseñaría la pantalla de una persona a otra. El CDN sirve solo los estáticos.
- **Preview apps sin la base de producción.** No heredan las variables de la aplicación:
  reciben las del pipeline y las variables globales de la cuenta
  ([06](06-soporte-sevalla.md) §6). La cuenta no tiene pipelines ni variables globales. Si
  algún día se crea un pipeline, ni sus variables de preview ni las globales llevan la
  `DATABASE_URL` de producción: cualquier rama escribiría en el libro real, y eso no se
  limpia después ([01](01-arquitectura.md) §3.1).
- **S1, una instancia y sin autoescalado**, por las razones de «Tamaño e instancias».
- **El webhook de Clerk** apunta a `https://<dominio>/api/webhooks/clerk`, con la instancia
  de producción de Clerk.
- **Clerk en modo *Invite-only*** (`sign_up_mode: restricted`), en producción y en
  desarrollo: solo se registra quien tiene una invitación vigente. Las invitaciones salen de
  `/usuarios`, vencen a los 7 días y regresan a `https://<dominio>/sign-up`. El correo lo
  manda Clerk con su plantilla *Invitation*, traducida al español en **Emails**.
- **El webhook de Resend** apunta a `https://<dominio>/api/webhooks/resend` y está suscrito a
  `email.sent`, `email.delivered`, `email.delivery_delayed`, `email.bounced`,
  `email.complained`, `email.failed` y `email.suppressed`. Su secreto de firma es
  `RESEND_WEBHOOK_SECRET`. El plan gratuito de Resend admite un solo webhook: es el de
  esta aplicación ([fase 9](contratos-otros/07-fase-9-acabado.md) §3.7).
- **El proceso cron** de la alerta diaria, `correo-existencias-diario`, vive en la misma aplicación: comando
  `node scripts/disparar-resumen.mjs`, horario `*/15 8-11 * * *` en la zona
  `America/Mexico_City` (por omisión Sevalla usa UTC), `concurrency_policy` Forbid y
  `active_deadline_seconds` de 240. Sevalla reintenta una vez una corrida que sale con un
  código distinto de 0. La ruta que llama rechaza las corridas fuera de 8:00 a 12:00, así
  que un cron en UTC se nota en vez de pasar en silencio ([fase 9](contratos-otros/07-fase-9-acabado.md) §3.9).
  Con el día sano manda un latido a Healthchecks (ver «`bodegasosur-ops`: migraciones y
  respaldos»).
- **Dominio propio sin proxy.** La aplicación responde solo en `bode.gasosurnet.com`; el
  dominio de `sevalla.app` está desactivado. El `CNAME` va en **DNS only** en Cloudflare:
  Sevalla ya pone su propio Cloudflare delante, con DDoS y firewall, y el proxy de la cuenta
  propia sumaría otra capa cuyo *Bot Fight Mode* podría desafiar al webhook de Resend y al
  cron.
- **Desplegar código nuevo es desplegar la rama.** Cambiar variables o procesos y aplicarlos
  vuelve a montar la **misma imagen**; para llevar un commit nuevo, «Deploy now» sobre
  `production`, y revisar que el despliegue muestre ese commit. Un proceso nuevo, como el cron, no
  corre hasta el siguiente despliegue.
- **Al publicar algo que cambie la alerta,** el cron se ejecuta a mano una vez antes de
  dejarlo programado, y el webhook se prueba con un evento de ejemplo desde el panel de
  Resend.

### `bodegasosur-ops`: migraciones y respaldos

Una segunda aplicación de Sevalla, del mismo repositorio y la rama `production`, construida con
[`Dockerfile.ops`](../Dockerfile.ops). Es la única con la credencial del dueño; la
aplicación nunca la ve.

- **Build:** *Dockerfile path* `Dockerfile.ops`, con la raíz como contexto, y `auto_deploy`
  apagado, como en la aplicación.
- **Proceso web en 0 instancias y sin dominio.** No atiende peticiones.
- **Variables:** `DATABASE_URL_MIGRACIONES`, con
  `sslrootcert=/app/certificates/supabase-ca.crt`; `RESPALDO_S3_ENDPOINT`,
  `RESPALDO_S3_REGION`, `RESPALDO_S3_ACCESS_KEY_ID`, `RESPALDO_S3_SECRET_ACCESS_KEY`,
  `RESPALDO_BUCKET_HORA`, `RESPALDO_BUCKET_DIA`, `RESPALDO_BUCKET_MES`,
  `RESPALDO_DESTINATARIO_AGE` y `LATIDO_RESPALDO_URL`. Ninguna se copia a la aplicación.
- **Job *Before deployment* `predeploy-db-migrate`:** `npx prisma migrate deploy`. Si falla, ese despliegue se
  detiene y nada más cambia. Corre en cada despliegue de ops, también en uno sin código
  nuevo; sin migraciones pendientes no hace nada.
- **Cron `db-backup-3h`:** `bash scripts/respaldar.sh`, horario `0 */3 * * *` en
  `America/Mexico_City`, `concurrency_policy` Forbid, `active_deadline_seconds` de 600 y
  tamaño H1.

**Publicar es desplegar dos aplicaciones, en orden.** Primero `bodegasosur-ops`, cuyo job
aplica las migraciones; si falla, la aplicación no se toca. Después la aplicación. Mientras
tanto, las migraciones expansivas de §5 mantienen funcionando la versión anterior.

**El respaldo** ([`respaldar.sh`](../scripts/respaldar.sh)) es un `pg_dump` 17 de `public`,
`seguridad` y `catalogo_gasosur` en formato *custom*, cifrado al vuelo con la llave pública
de age y subido a B2 por su API S3 con `curl`: la base nunca toca el disco sin cifrar, y la
contraseña de la base va en `PGPASSWORD`, no en los argumentos de `pg_dump`. Cada
copia va al bucket de cada 3 horas; la de las 00:00 también al diario, y la del día 1, también
al mensual. Entre dos copias se pueden perder hasta 3 horas de capturas. Avisa a Healthchecks al empezar y al terminar, con el código de salida: 1
configuración, 2 respaldo o cifrado, 3 subida. `--todos` sube a los tres buckets, para
probar la configuración; `--local <carpeta>` deja el archivo cifrado sin subir ni avisar.

**Backblaze B2, en US East,** en una cuenta aparte de la de Cloudflare que administra el
DNS de `gasosurnet.com`. Un bucket por plazo:

| Bucket | Bloqueo (*Object Lock*) | Modo |
|---|---|---|
| Cada 3 horas | 2 días | *Governance* |
| Diario | 30 días | *Compliance* |
| Mensual | 90 días | *Compliance* |

- **Las reglas de ciclo de vida** ocultan cada archivo un día después de que vence su
  bloqueo (a los 3, 31 y 91 días) y lo borran al día siguiente. B2 las aplica una vez al
  día, así que cada paso puede tardar hasta un día más: una copia vive de 4 a 6 días en el
  bucket de cada 3 horas, de 32 a 34 en el diario y de 92 a 94 en el mensual.
- **La llave de Sevalla solo escribe** (`writeFiles`): no lee, no lista ni borra. Puede
  ocultar archivos, pero con el bloqueo la limpieza no borra nada antes de su plazo. La del
  ensayo solo lista y descarga (`listFiles` y `readFiles`).
- **Las llaves se crean con `npm run respaldo:llaves-b2 -- .env.respaldos`**, no en la
  consola: su *Write Only* agrega `deleteFiles` y `bypassGovernance`, con los que una llave
  robada borraría los respaldos en *governance*. El script pide la llave maestra, limita
  cada llave a los tres buckets y a los archivos `bodegasosur-…`, comprueba los permisos que
  B2 le dio y la muestra una sola vez. Con `escritura` o `lectura` crea solo esa, para
  rotarla. Son llaves de varios buckets, que la consola no muestra: `--listar` enseña las
  de la cuenta y `--borrar <keyID>` borra una, con confirmación.
- **El diario y el mensual van en *compliance*** desde el 2026-12-16: nadie borra sus
  copias antes de que venza el bloqueo, ni el dueño, y si el plazo queda mal la única
  salida es cerrar la cuenta. En *governance*, quien controle la cuenta puede borrar con una
  llave con `bypassGovernance`; por eso ahí solo va el de cada 3 horas. Quien tome la cuenta
  sí puede regresar la retención por defecto a *governance*, pero solo afecta lo que se
  suba después.
- **La retención se fija con `npm run respaldo:retencion -- .env.respaldos`**, no en la
  consola: su diálogo de *Object Lock* solo pide los días, no el modo. El script va por la
  API nativa (de ese archivo solo lee los `RESPALDO_BUCKET_*`), pide la llave maestra, la
  única con `writeBucketRetentions`, enseña la retención de cada bucket junto a la que va a
  poner y pide confirmación; con `--ver` solo la enseña.
- **Topes diarios de gasto en $0** (*Caps & Alerts*): la cuenta no sale del nivel gratis,
  10 GB guardados y, al día, 1 GB de descarga y 2,500 transacciones de clase B y de clase C.
  Así una llave robada no genera cobros.
- **Llaves poscuánticas de age** (`npm run respaldo:llave`): la pública empieza con
  `age1pq1` y la privada con `AGE-SECRET-KEY-PQ-1`. age 1.4 dejó de recomendar las de
  X25519 (`age1…`) porque una computadora cuántica podría descifrar después una copia que
  alguien guarde hoy, aunque B2 ya la haya borrado. La imagen trae age 1.4 del release
  oficial, verificado contra su SHA-256, con `AGE_PQC_REQUIRED=YES`: rechaza cifrar o
  descifrar con cualquier otra llave.
- **La llave privada de age** vive solo en el gestor de contraseñas. Sin ella ningún
  respaldo se puede leer; con ella, cualquiera.

**Healthchecks.io** avisa por correo cuando algo no corre, aunque el cron ni siquiera
arranque. Sevalla solo muestra la corrida fallida en su panel.

| Monitor | Lo llama | Configuración |
|---|---|---|
| Alerta diaria | `disparar-resumen.mjs`, solo con el día sano (`LATIDO_ALERTA_URL`, en la aplicación) | Cron `0 8 * * *` en `America/Mexico_City`, gracia de 4 h 15 min: avisa si no llega a las 12:15 |
| Respaldo cada 3 horas | `respaldar.sh` (`LATIDO_RESPALDO_URL`, en ops) | Cron `0 */3 * * *` en `America/Mexico_City`, gracia de 30 min |
| Ensayo mensual | `ensayar-restauracion.sh` (`LATIDO_ENSAYO_URL`, en tu máquina) | Cada 31 días, gracia de 1 día: es el recordatorio |

**El ensayo mensual** ([`ensayar-restauracion.sh`](../scripts/ensayar-restauracion.sh))
corre en tu máquina, con Docker: `npm run respaldo:ensayar -- .env.respaldos`. Baja el
respaldo más reciente del bucket de cada 3 horas (o el de `dia` o `mes`), pide la llave privada,
lo descifra con la imagen de ops y lo restaura en un PostgreSQL 17 sin red. Antes crea los
roles que nombran los permisos (los de BodeGasosur y `anon`, `authenticated`, `service_role`
y `supabase_admin`, que Supabase pone en `public`) y los dueños que trae el índice del
respaldo, y omite `CREATE SCHEMA public` porque la base nueva ya lo tiene. Falla con un
solo error de `pg_restore`, si el respaldo de cada 3 horas tiene más de 4 horas o si no trae
usuarios ni migraciones, y avisa
si el repositorio tiene migraciones más nuevas que el respaldo. A Healthchecks le avisa con
el código de salida, y si se detiene antes del final, cuenta como falla. `.env.respaldos`
lleva una llave de B2 que solo lee y lista, y nunca va a Sevalla. Con `--archivo <respaldo>`
restaura un archivo local, sin B2 ni latido.

### Tamaño e instancias

**S1 (0.5 vCPU, 1 GB), una instancia y sin autoescalado**, decidido el 2026-11-25. Del 26 de
octubre al 25 de noviembre de 2026 la aplicación usó entre 147 y 245 MB de memoria y casi
nada de CPU, y no se reinició ni una vez. El peor caso medido son tres libros de Excel de
20,000 filas armándose a la vez: suman 216 MiB a lo normal
([fase 8](contratos-otros/06-fase-8-reportes.md)), y el código no arma más de tres. Las
respuestas tardan por las idas y vueltas a Clerk y a Supabase, no por la CPU, así que un
tamaño mayor no las acelera.

Sevalla trata distinto los dos límites: el proceso que pasa su memoria se detiene con el
código 137 y se reinicia; el que pasa su CPU solo se frena. La memoria tiene que cubrir los
picos, y la CPU decide qué tan rápido responde.

**Cuándo cambiar.** Se revisa en *Analytics*, con *Show limit* encendido:

| Señal | Cambio |
|---|---|
| Un reinicio con código 137, o picos de memoria arriba del 70 % | **M1** (0.5 vCPU, 2 GB): el doble de memoria con la misma CPU |
| Pantallas lentas con la CPU en su límite | **C1** (1 vCPU, 1 GB): el doble de CPU con la misma memoria |
| Las dos señales a la vez | **S2** (1 vCPU, 2 GB) |
| Un reinicio del contenedor que corte la captura en horario de oficina, o que Gasosur pida respaldo | **Dos instancias**, fijas en *Instance count* |

Cambiar de tamaño es actualizar el proceso y desplegar, y se revierte igual. Los precios no
suben parejo: S2 cuesta cuatro veces S1 por el doble de recursos, mientras que M1 y C1
duplican solo lo que falta.

**Antes de pasar a dos instancias**, los límites de descargas en Excel
([`generaciones.ts`](../src/lib/exportar/generaciones.ts)) se llevan a la base. Hoy viven en
memoria, y con dos instancias cada una llevaría su cuenta: el doble de descargas por
usuario, un mismo libro armado dos veces y un 429 que aparece o no según la instancia que
atienda. Lo demás no cambia: todas las instancias corren la misma imagen y comparten la
llave de las Server Actions, que viaja en el build; el cron se coordina por la base, y cada
instancia suma hasta 10 conexiones a Supabase, el pool por omisión de `pg`.

**El autoescalado no se usa.** Agrega instancias cuando el promedio de CPU o de memoria pasa
una meta, 80 % por omisión, durante un minuto, y luego tarda en arrancarlas. La carga de
BodeGasosur son ráfagas de segundos que terminan antes, y escalar solo bajo carga haría que
los límites por instancia cambien sin aviso. Si hace falta respaldo, son dos instancias
fijas.

### Versiones sin errores al guardar

Cuando se promueve una versión, alguien puede llevar horas con la pantalla de captura
abierta: su navegador tiene el JavaScript anterior, que invoca acciones de servidor cuyos
identificadores acaban de cambiar.

El `Dockerfile` construye con un `NEXT_DEPLOYMENT_ID` propio de cada build —Sevalla no
expone el commit al construir—, y Next.js compara el de cada petición con el suyo. Al
navegar o refrescar, como al volver a la pestaña, si no coinciden recarga la página completa
con la versión nueva. Va solo en el build; definirlo distinto al arrancar lo pisaría.

Una Server Action no recarga nada: el servidor responde 409 y Next.js lanza
`UnrecognizedActionError`. [`llamarAlServidor`](../src/lib/conexion.ts) lo reconoce con
`unstable_isUnrecognizedActionError` y, en lugar del aviso de conexión, baja desde arriba un
aviso verde que pide recargar la página. Lo capturado no se guarda, pero sigue a la vista.

### Migraciones y primer arranque

**Las migraciones son parte del despliegue, no del build.** Las aplica el job de
`bodegasosur-ops`. Desde una terminal queda `npm run db:migrar-remota -- .env.supabase`, con
`DATABASE_URL_MIGRACIONES` por la conexión directa; nunca `migrate dev`, que es interactivo y
puede resetear. Ese script corre `prisma migrate deploy` dentro de un contenedor Linux: en macOS, el motor de
migraciones de Prisma valida TLS con el sistema, que rechaza el certificado de Supabase
(cinco años de vigencia, sin EKU `serverAuth`); OpenSSL lo verifica con el mismo CA. Los
demás scripts usan `pg`, que ya va por OpenSSL. Por la misma razón, `prod:bootstrap` no puede
aplicar las migraciones desde macOS: hay que prepararlo para el contenedor antes de `v1.0.0`.

**La terminal no debe traer las variables del `.env` local.** `dotenv` nunca sobrescribe una
variable que ya existe, y una terminal de VS Code puede traer `DATABASE_URL` del `.env`: los
scripts correrían contra `localhost` sin avisar. Antes de usar `.env.supabase`, `unset` de
`DATABASE_URL`, `DATABASE_URL_MIGRACIONES` y las variables de Clerk. Van
**antes** de promover la aplicación, y las migraciones expansivas de §5 garantizan que la
versión anterior siga funcionando con el esquema nuevo. La credencial del dueño vive en el
gestor de contraseñas y en `bodegasosur-ops`, nunca en la aplicación.

**La primera vez, la base se levanta a mano con `npm run prod:bootstrap`** —desde una
terminal, nunca desde el build ni el arranque—. Antes de `migrate deploy` valida el entorno
sin conectarse: `DATABASE_URL` válida y que no sea una base `*_prueba`, Clerk configurado
con una llave que no sea `sk_test_`, terminal interactiva, y que `BODEGASOSUR_FIXTURES` no
esté definida. Después aplica las migraciones como dueño, crea el usuario de ejecución y
carga las llaves públicas de Clerk, rechaza una base que ya opere, muestra el resumen y
exige teclear el nombre de la base para confirmar. La plantilla `bodegasosur-db` usa RS256
y dura 30 segundos; la base acepta hasta 60. Ver
[Plan B](contratos-otros/01-plan-b-produccion.md).

**El despliegue del actor verificable** se hará al cerrar los entregables. Si ya hay una
versión en servicio, va en dos etapas: primero funciones, llaves y aplicación que liga
actores; después la migración que exige la liga y las correcciones posteriores.

**Rotación manual de llaves.** Al aparecer un `kid` nuevo en el JWKS o en una alerta
`BG702`, quien tenga `DATABASE_URL_MIGRACIONES` ejecuta `npm run db:llaves-clerk`.
Después verifica un token real de la plantilla con `npm run db:probar-token`, sin
ponerlo en argumentos ni registros. Una vez que Clerk deje de firmar con la llave
anterior y hayan transcurrido al menos 60 segundos desde su último uso posible,
puede desactivarla con `npm run db:llaves-clerk -- --desactivar <kid>`. El monitor no
carga ni desactiva llaves por su cuenta.

**Cambio de instancia de Clerk** (por ejemplo, de la de desarrollo a la de producción). La
instancia nueva no trae usuarios y le da a cada persona otro identificador, pero cada
`Usuario` sigue ligado al de la anterior, y el trigger `clerk_user_id_inmutable` impide
cambiarlo. Sin reenlazar, nadie entra. Desde una terminal con la IP en *Network
Restrictions* de Supabase, y cada comando con `DOTENV_CONFIG_PATH=.env.supabase` delante;
sin él, el script usa el `.env` local y revisa la base de desarrollo:

1. `npm run db:llaves-clerk -- --emisor <Frontend API de la instancia nueva>`. Las llaves
   nuevas conviven con las anteriores, así que la aplicación sigue funcionando.
2. En la instancia nueva, una cuenta por cada usuario activo, con el mismo correo. Su
   configuración tiene que coincidir con la de la anterior, incluidos el modo
   *Invite-only* y la plantilla *Invitation* traducida, y conviene compararlas antes
   de seguir: si *Organizations* está encendida con membresía obligatoria, Clerk pide crear
   una organización al iniciar sesión y nadie entra. Los proveedores sociales, en
   producción, piden credenciales propias.
3. `npm run acceso:reenlazar`, con `DATABASE_URL_MIGRACIONES` y la `CLERK_SECRET_KEY` de la
   instancia nueva (`sk_live_`). Busca a cada usuario activo por su correo, muestra el
   identificador anterior y el nuevo, y pide teclear `REENLAZAR`. Aplica todo en una
   transacción que apaga el trigger solo dentro de ella; cada cambio queda en la bitácora
   con origen `reenlace-clerk`. Si alguien falta, si un correo da más de una identidad o si
   la identidad ya es de otro usuario, no cambia nada. Los inactivos conservan su
   identidad anterior.
4. Enseguida, en Sevalla, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` y
   `CLERK_WEBHOOK_SIGNING_SECRET` de la instancia nueva, y un despliegue: desde el reenlace,
   las sesiones de la instancia anterior ya no tienen acceso. Hasta ese despliegue, el
   webhook de la instancia nueva recibe `400 Firma inválida`. Después, esas entregas se
   recuperan desde el panel de Clerk con *Recover failed messages*.
5. `npm run db:probar-token` con un token de la instancia nueva. Después, desactivar la
   llave anterior con `npm run db:llaves-clerk -- --desactivar <kid>` y quitar de la
   instancia anterior el webhook que apunte a producción.
6. Al terminar, quitar la IP de *Network Restrictions*.

### Revisión pendiente antes de `v1.0.0`

La aplicación corre en Ashburn sobre OCI (verificado el 2026-11-24). **Producción no va
sobre GCP:** ahí la IP de salida son todos los rangos regionales de Google, y la lista de
Supabase no filtraría nada. La cuenta no tiene pipelines ni variables globales, así que no
hay preview apps que reciban las variables de producción. El SLA, el mantenimiento y lo
demás que confirmó soporte están en [06](06-soporte-sevalla.md).

Lo demás se revisa antes de `v1.0.0`, cuando entren los datos reales. Los puntos 1 a 4 ya
están comprobados; falta el 5:

1. Cien `SELECT 1` seguidos de la aplicación a Supabase promedian menos de 3 ms.
   **Comprobado el 2026-12-01:** 1.70 ms (p95 1.78, máximo 1.83).
2. `SHOW TimeZone` como usuario de ejecución, por la URL real, responde `UTC`.
   **Comprobado el 2026-12-01:** `UTC` e `idle_in_transaction_session_timeout` en `30s`, los
   dos del rol, con el usuario `bodegasosur_app`.
3. `sslmode=verify-full` conecta contra el host real con el CA de `certificates/`.
   **Comprobado el 2026-12-01:** conexión directa, TLS 1.3 (`TLS_AES_256_GCM_SHA384`) y
   certificado validado contra el CA; la base también ve la sesión cifrada.
4. *Enforce SSL* encendido en Supabase, después de comprobar el punto 3.
   **Comprobado el 2026-12-01:** encendido, y `revisar-conexion.mjs` volvió a cumplir los
   puntos 1 a 3 con la aplicación respondiendo normal.
5. Desplegar con un formulario abierto no falla al guardar: aparece el aviso de versión
   nueva, y una pestaña que se vuelve a mirar se recarga sola. Se prueba con un despliegue
   que lleve un commit nuevo: con el mismo código, el build puede salir de la caché con el
   mismo `NEXT_DEPLOYMENT_ID`, y no habría nada que probar.
   **Probado el 2026-12-17 con `v1.0.0-rc.1`:** la pestaña que se volvió a mirar se recargó
   sola con la versión nueva, pero guardar el formulario abierto mostró el aviso de conexión,
   sin recargar ni guardar. El aviso de versión nueva lo corrige; se comprueba en el
   siguiente despliegue.

Los puntos 1 a 3 los comprueba [`revisar-conexion.mjs`](../scripts/revisar-conexion.mjs)
desde el *Web terminal* de la aplicación, con `node scripts/revisar-conexion.mjs`. Usa la
`DATABASE_URL` del contenedor, solo lee, nunca muestra la contraseña ni la URL completa, y
sale con 0 si los tres se cumplen. Si la base cambia de proyecto o de host, se corre otra
vez.

Sale con 2, sin conectarse, si falta el archivo del CA o si `DATABASE_URL` trae después del
`?` alguno de `host`, `port`, `user`, `password` u `options`: `pg` usaría esos valores en
lugar de los de la URL, y las `options` de la URL reemplazan las de `db.ts`, no se suman.
La zona horaria cuenta solo si viene del rol (`pg_settings.source`). El TLS se juzga
con lo que ve la aplicación, canal cifrado y certificado validado contra el CA; con la
conexión directa, además, la base tiene que ver la sesión cifrada. A través de un pooler,
`pg_stat_ssl` solo describe el tramo del pooler a PostgreSQL.

**También antes de `v1.0.0`:** `bodegasosur-ops` funcionando (ver «`bodegasosur-ops`:
migraciones y respaldos»): un respaldo en cada bucket, un ensayo de restauración completo,
los tres monitores de Healthchecks y los buckets diario y mensual en *compliance* (desde el
2026-12-16). Sin PITR, el respaldo diario de Supabase puede perder un día de capturas,
y se borra junto con el proyecto.

### La seguridad no se delega

La autenticación se delega a **Clerk**, pero **la autorización vive en BodeGasosur**: los
tres roles y la bandera *puede autorizar*, leídos de PostgreSQL en cada petición
([01 §3.6](01-arquitectura.md)). Ningún proveedor externo decide quién puede autorizar una
salida, y por eso quitarle el permiso a alguien surte efecto de inmediato.

De Supabase se usa PostgreSQL administrado con respaldos, y nada más: ni su autenticación
ni su Data API. La aplicación usa un usuario de PostgreSQL sin propiedad y con permisos de
fila; el esquema actual no define políticas RLS y no debe atribuirles una protección que no
está implementada.

Lo que sí se delega a la base son los **invariantes** —`CHECK` y triggers—, y esa es la
diferencia con la versión anterior de esta sección: la autorización se verifica en
`accionProtegida`, pero no *depende* de que alguien se acuerde de llamarla, porque la base
rechaza por su cuenta una existencia negativa o una autorización de quien no está
facultado.

## 9. La versión tiene que verse en la aplicación

Debajo del nombre del usuario, en la barra lateral, va la versión y el commit corto:
`v0.9.0 - b53e569`.

Sin eso, un reporte de Compras es inaccionable: no hay forma de saber si quien reporta está
viendo lo último o una pestaña abierta desde hace tres días. Es la única pieza de esta
política que el usuario final ve, y es la que la hace útil en soporte.

Sevalla no expone el commit al construir, así que `next.config.ts` lo lee de `.git` durante
el build, sin el programa `git`, que la imagen no trae. El `.dockerignore` deja pasar solo
`HEAD` y las referencias de `.git`, no el historial, y la imagen final no lleva nada de
`.git`. Si el build no recibe `.git`, se muestra solo la versión.

## 10. El contrato compartido, resuelto

El día que otro proyecto de Gasosur lea el esquema `catalogo_gasosur`, lo que necesita
versión propia no es la interfaz sino **el contrato**: qué columnas tienen `Empresa` y
`Estacion` y qué garantías se dan sobre ellas. Renombrar una columna ahí rompe software
ajeno y sería MAYOR aunque en BodeGasosur no se note nada.

**Quedó resuelto en la fase 2, y sin trabajo extra.** Los otros proyectos no leen las
tablas: leen **vistas versionadas** —`v_empresa_v1`, `v_estacion_v1`— con un rol dedicado
de solo lectura ([02 §7](02-modelo-de-datos.md)). Con eso, renombrar una columna física no
rompe a nadie; cuando un consumidor necesite un campo que la `v1` no expone, nace una `v2`
y la `v1` sigue viva.

El contrato pasa a versionarse por su cuenta, así que un cambio en `catalogo_gasosur` ya no
arrastra por fuerza una MAYOR de BodeGasosur: solo la arrastraría retirar una vista que
alguien todavía use. Y la escritura desde fuera es imposible por construcción, no por
acuerdo.
