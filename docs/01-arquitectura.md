# BodeGasosur — Arquitectura

Sistema de control de inventario para las bodegas del grupo gasolinero **Gasosur**.

## 1. Contexto

El área de Compras necesita trazabilidad completa del material: qué entra, qué sale,
hacia qué estación va, quién lo autoriza, quién lo entrega, cuándo, en qué cantidad,
a qué costo unitario, a qué área se destina y con qué observaciones.

## 2. Decisiones tomadas

| Decisión        | Elección                                                                   | Implicación                                                                                              |
| --------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Stack           | Next.js (App Router) + TypeScript + Prisma + PostgreSQL                    | Un solo repo, un solo lenguaje, despliegue trivial cuando toque                                          |
| Modelo de stock | Multi-bodega con existencia por artículo/bodega y traspasos                | Requiere bodega origen/destino en cada movimiento                                                        |
| Autenticación   | **Clerk**                                                                  | Identidad delegada: contraseñas, sesiones y bloqueo por intentos dejan de ser código nuestro (§3.6)      |
| Autorización    | **PostgreSQL**, con tres roles y la bandera `puedeAutorizar`               | Los permisos se leen de la base en cada petición, así que revocar surte efecto de inmediato (§3.3, §3.6) |
| Invariantes     | **En la base**, como `CHECK` y triggers                                    | La capa de servicios no es el único escritor y nunca lo será (§3.7)                                      |
| Entorno         | **Local durante el desarrollo**; producción en **Sevalla** (app, `bode.gasosurnet.com`, y `bodegasosur-ops` para migraciones y respaldos) + **Supabase** (base) + **Backblaze B2** (respaldos cifrados) | Ver [05](05-versionado-y-despliegue.md) §8; cierra el hallazgo **D1** de la [auditoría](cimientos-word/04-auditoria-arquitectura.docx) |
| Identificadores | **UUIDv7** nativo como llave primaria                                      | El catálogo de estaciones es global; los ids no pueden chocar entre proyectos (§3.5)                     |
| URLs            | Por **clave de negocio**, no por id                                        | `/estaciones/ES05588`, no un UUID que nadie puede dictar por teléfono                                    |
| Cantidades      | **Unidades base enteras**, normalizadas desde `UNIDAD` o `CAJA`            | Existencia y PEPS nunca operan con cajas; el factor usado queda congelado en cada partida                 |

## 3. Principios rectores

Estos siete principios son los que hacen que el sistema sirva para auditar y no solo
para «llevar la cuenta». Son la parte de la arquitectura que más caro sale cambiar después.

### 3.1 El movimiento es un libro contable, no un registro editable

Todo lo que pasa en la bodega se escribe como un **movimiento** (entrada, salida,
traspaso, devolución, ajuste). Una vez confirmado, **no se edita ni se borra**: se cancela
con un movimiento de reverso que deja rastro. Si Compras pregunta «¿por qué esta salida
cambió de 40 a 10 piezas?», el sistema tiene la respuesta.

Y desde la fase 2 responde también **quién** y **cuándo**: cada transición guarda su actor
y su marca de tiempo. Una tabla `Bitacora` alimentada por trigger guarda los cambios de
negocio de las tablas auditadas, incluido quitarle a alguien la facultad de autorizar.
Un `UPDATE` que solo toca `updatedAt` exige actor, pero no crea un renglón sin contenido
de negocio.

En una `ENTRADA`, esos actores no se confunden: `creadoPor` identifica a quien capturó el
borrador y `confirmadoPor` a quien recibió o verificó físicamente el material y decidió
incorporarlo al inventario. En una `SALIDA`, `entregadoPor` registra el retiro de la
bodega (`RETIRADA`) y `recibidoPor` la confirmación de recepción en la estación
(`RECIBIDA`); esta última cierra la salida.

### 3.2 La existencia es un resultado, no una fuente de verdad

`Existencia` (cantidad por artículo/bodega) es una **proyección** del libro de
movimientos, mantenida en la misma transacción de base de datos por rendimiento.

**El recálculo verifica cantidades, no costos.** Esta precisión importa y llegó tarde: el
libro es *«como se ejecutó»*, no *«como se recalcularía hoy»*. Tres operaciones lo exigen y
las tres están confirmadas:

- Un **traspaso** trae material viejo a otra bodega conservando la fecha de su entrada
  original, así que inserta una capa en el pasado de esa bodega —a propósito, porque si
  llevara la fecha del traspaso el costeo mentiría—.
- Una **entrada retroactiva** hace lo mismo cuando el material llegó días antes de que
  alguien lo capturara.
- Una **cancelación** devuelve el material a las capas exactas que consumió, aunque una
  salida posterior ya haya consumido otras. Desde la fase 7 es una reversa: otro asiento,
  ligado por `cancelaAId`, que deja una `RestitucionCapa` por consumo en lugar de reescribir
  el consumo original.

En los tres casos las cantidades cuadran y los costos congelados no coinciden con lo que
daría un recálculo. Prometer lo contrario sería prometer algo que la operación real impide.
Lo que sí se conserva es la herramienta de diagnóstico: si el stock no cuadra, se recalcula
desde el libro y se compara pieza por pieza.

*(Corrige una promesa anterior de este documento. Ver **B3**, **F2** y **F3** de la
[auditoría](cimientos-word/04-auditoria-arquitectura.docx).)*

### 3.3 La autorización es un permiso, y la lista de quién lo tiene es un dato

La demo se construyó sin roles, registrando la autorización como un campo más. **El
levantamiento revirtió esa decisión.** A la pregunta *«¿qué NO debe hacer el sistema?»*
Compras contestó lo mismo por escrito y por separado: no permitir salidas sin
autorización. Un campo de texto no lo garantiza — hacen falta usuarios y permisos.

Lo que no puede quedar en el código es **quién** tiene el permiso. Compras fue explícita
en que la lista cambia: hoy autorizan el Lic. Hugo, la Lic. Andrea y el área de Compras,
pero la C.P. Cosumel también está facultada y quedó fuera de la lista inicial por decisión
del momento. Un sistema que tuviera esos nombres codificados exigiría tocar el programa
para agregarla.

Por eso la facultad de autorizar es una bandera editable del usuario, administrable desde
una pantalla. El programa pregunta *«¿este usuario puede autorizar?»*, nunca *«¿este
usuario se llama Hugo?»*.

Es una bandera y no un rol porque son cosas independientes: un Jefe puede estar facultado
y un usuario de Compras puede no estarlo.

**Tres roles, no cinco.** `SUPERADMIN`, `COMPRAS` y `JEFE` dicen qué puede *ver y editar*
cada quien; la bandera dice quién puede *autorizar salidas*. Los roles `ADMIN` y `GERENTE`
que se habían planteado quedaron fuera:

- `ADMIN` se diferenciaba de `SUPERADMIN` únicamente en dos tablas. Eso es un **permiso**,
  no un rol.
- `GERENTE` implicaba dar cuentas a unos cuarenta gerentes de estación —altas, bajas,
  contraseñas, capacitación, soporte— para una solicitud que de todos modos llega por
  WhatsApp y que Compras captura. El modelo ya lo soporta sin darles cuenta:
  `solicitadoPor` apunta a una `Persona`, que puede no tener acceso al sistema. El
  autoservicio para gerentes queda para cuando Compras lo pida.

La matriz de permisos es una tabla de datos tipada (`Record<Rol, Permiso[]>`) en un solo
archivo, no un `switch` repartido por el código: agregar un rol es una entrada, no una
cacería.

Un caso merece regla propia: **`Empresa` y `Estacion` solo las escribe el Superadmin.**
Viven en el esquema global del grupo ([03-estaciones.md](03-estaciones.md) §3) y otros
proyectos de Gasosur las leen, así que un cambio ahí sale de BodeGasosur. Restringir la
escritura es lo que hace seguro compartir el catálogo.

### 3.4 Nada se captura como texto libre si puede ser catálogo

Empresas, estaciones, áreas, artículos, unidades, proveedores y personas son catálogos. El
texto libre solo vive en `observaciones` y en `entregadoA` —que puede ser un ingeniero, una
paquetería o «Recep. Magallanes», y que Compras pidió expresamente libre—. Es lo que
permite después preguntarle al sistema «cuánto material mandamos a la estación X en el
trimestre» sin pelearse con «Estacion 4», «est. 4» y «ESTACION IV».

### 3.5 El identificador técnico y la clave de negocio son cosas distintas

Cada registro tiene dos identidades y conviene no mezclarlas.

El **identificador técnico** es un `UUIDv7` guardado como tipo nativo `uuid` de PostgreSQL.
Es plomería: sirve para las llaves foráneas y no se le enseña a nadie.

```prisma
model Estacion {
  id     String @id @default(uuid(7)) @db.Uuid
  numero String @unique               // ES05588 — esta es la que ve la gente
}
```

Por qué UUID y no un entero autoincremental: el catálogo de empresas y estaciones es
**global para el grupo Gasosur** y otros proyectos lo van a leer y alimentar. Con enteros,
dos sistemas que den de alta estaciones por separado empiezan ambos en 1 y al juntar los
datos chocan. Con UUID no chocan nunca, aunque se generen en máquinas distintas y sin
coordinación. Ese es el argumento que decide; el rendimiento no entra en la discusión a
esta escala.

Por qué la versión 7 y no la 4: el UUIDv4 es aleatorio, así que cada inserción cae en un
punto arbitrario del índice y lo fragmenta. El v7 lleva la marca de tiempo al inicio y los
registros nuevos entran al final del índice, como haría un entero. A esta escala la
diferencia es inmedible, pero elegir bien no cuesta nada.

Hay además un beneficio que no se había cobrado: como el v7 está ordenado por tiempo de
creación, **`id` sirve de desempate honesto**. `ORDER BY fecha, id` en el consumo PEPS
significa *«por día del hecho, y dentro del día por orden de captura»*, que es una regla
defendible ante Compras y no un desempate arbitrario.

Y como tipo nativo `uuid` (16 bytes), no como texto (36 caracteres).

La **clave de negocio** es la que la gente usa y dicta por teléfono: `Estacion.numero`
(ES05588), `Empresa.rfc`, `Articulo.clave`, `Movimiento.folio`. Va con `@unique` y **es la
que aparece en las URLs**:

```text
/estaciones/ES05588        ✅
/estaciones/0192f3a1-…     ❌
```

Y de ahí sale su otra mitad, que faltaba: **una clave de negocio es inmutable después del
alta.** Está en URLs, en marcadores y en los WhatsApp de Compras; cambiarla rompe enlaces
que no controlamos. Un trigger de PostgreSQL lo impide, sin excepciones ni para el
Superadmin, y la pantalla ni siquiera ofrece el campo.

`Articulo.clave` va un paso más lejos: **la genera la base** por secuencia —`ART-00001`,
`ART-00002`…— y nadie la captura. Sin prefijo de categoría, porque una clave que codifica
la categoría miente en cuanto Compras recategoriza el artículo, que es exactamente el error
que el catálogo viejo ya cometió.

### 3.6 La identidad se delega; la autorización no

**Clerk responde «quién eres». PostgreSQL responde «qué puedes hacer».**

Delegar la autenticación quita del proyecto todo lo que no le da valor a Compras y sí da
riesgo: almacenamiento de contraseñas, sesiones, expiración, límite de intentos,
recuperación. Nada de eso es código nuestro.

Lo que **no** se delega es el permiso, y la razón es concreta. `puedeAutorizar` es una
bandera editable —decisión deliberada de §3.3— y es el requisito número uno del sistema. Si
el permiso viajara dentro del token de sesión, quitárselo a alguien no surtiría efecto
hasta que el token expirara. Para ese permiso, eso no es aceptable.

De ahí sale la regla, que hay que escribir con todas sus letras porque la tentación de
romperla es una consulta ahorrada por petición:

> **`rol` y `puedeAutorizar` no se copian nunca a los metadatos ni a los claims de Clerk.**
> Viven solo en `Usuario` y se leen de la base en cada petición.

Tres consecuencias que se siguen:

- **Existir en Clerk no es tener acceso.** Sin fila en `Usuario` no se entra, ni con una
  sesión válida. Clerk está en modo *Invite-only*: solo se registra quien recibe una
  invitación, que el Superadmin manda desde la pantalla de usuarios y vence a los 7 días.
  El alta la hace el Superadmin **después**, en la misma pantalla: el enlace se hace sobre
  el `clerkUserId`, que es inmutable, y no sobre el correo, que la gente cambia. Por eso la
  invitación no lleva el rol: Clerk no avisa cuando se acepta, y ligarla por correo
  rompería esa regla.
- **La cuenta de Clerk puede desaparecer; el libro no.** La bitácora apunta al UUID local,
  así que el sistema sigue diciendo quién autorizó cada salida años después de que esa
  persona salió de la empresa.
- **El middleware de Next.js no es una frontera de autorización.** Es enrutamiento. Cada
  Server Action es una URL propia e invocable directamente, y `clerkMiddleware()` no la
  protege — CVE-2025-29927 fue exactamente esa clase de defecto. La frontera está en
  `accionProtegida` (§4.1).
- **Solo cuentan las sesiones emitidas para esta aplicación.** `clerkMiddleware()` recibe
  `authorizedParties` con el origen de `URL_APLICACION`, y Clerk trata como sesión cerrada
  un token cuyo `azp` sea otro, por ejemplo el de otro subdominio de `gasosurnet.com`.

### 3.7 Un invariante que solo está escrito en español no existe

[02 §4](02-modelo-de-datos.md#4-invariantes) declara catorce invariantes. Escritos en prosa,
todos dependían de que la capa de servicios fuera el único escritor — y no lo va a ser: la
migración de datos de la fase 4 escribe directo, `prisma studio` escribe directo, y el
`psql` de una noche de urgencias también.

Por eso los invariantes viven en la base, como `CHECK` y como triggers: existencia no
negativa, cantidad positiva, traspaso entre bodegas distintas, capa consistente, costo con
IVA nunca menor que sin IVA, dinero solo en las entradas, tipo de cambio solo en dólares, y
la combinación legal de `(tipo, estatus)`.

Dos de ellos merecen mención aparte porque no son datos, son actos:

- **Quien autoriza tiene que poder autorizar.** Un trigger verifica `puedeAutorizar` en el
  instante del acto y exige la marca de tiempo, porque la bandera es editable y saber «¿lo
  tenía cuando autorizó?» requiere las dos cosas.
- **La autorización es de escritura única.** Un rastro que se puede reescribir no es un
  rastro.

Prisma no sabe expresar nada de esto, así que ese SQL se escribe a mano y vive en
`prisma/sql/`, versionado como código y armado dentro de la migración (§5).

## 4. Arquitectura de la aplicación

### 4.1 Capas

```mermaid
flowchart TD
    A["UI — React Server Components<br/>app/**"] --> B["Server Actions<br/>app/**/actions.ts"]
    B --> C["accionProtegida<br/>permiso + transacción + actor"]
    C --> D["Capa transaccional por dominio<br/>lib/&lt;dominio&gt;/*.ts<br/>(p. ej. lib/entradas)"]
    D --> E["Prisma Client<br/>lib/db.ts"]
    E --> F[("PostgreSQL<br/>CHECK · triggers · bitácora")]
    G["Esquemas Zod<br/>lib/catalogos/definiciones.ts<br/>lib/entradas/formulario.ts"] -.validan.-> B
    H["Webhook de Clerk<br/>la segunda puerta"] --> E
```

**Regla dura:** ningún componente de UI habla con Prisma directamente para escribir.

Pero «regla dura» no basta, porque una regla que se cumple recordándola se olvida. El
mecanismo es de módulos: **`lib/db.ts` no exporta el cliente de Prisma a la capa de
aplicación.** Exporta `consultar()` para leer y `accionProtegida()` para escribir, y una
regla de ESLint impide importar el cliente desde `src/app/`. No hay forma de escribir sin
pasar por el permiso porque no hay a qué llamarle.

`accionProtegida` reúne la comprobación de acceso y la identidad que verifica la base:

```ts
const guardarCatalogo = accionProtegida(
  ([slug]) => catalogoPorSlug(slug)?.permisoEscritura
    ?? "catalogos:globales:escribir",
  async (tx, usuario, slug, id, formData) => { /* … */ },
);

// Por dentro, una sola vez para todo el sistema:
//   1. lee la sesión de Clerk y el Usuario local
//   2. verifica el permiso contra Record<Rol, Permiso[]>
//   3. pide un JWT nuevo de la plantilla bodegasosur-db
//   4. abre la transacción y llama a seguridad.fijar_actor(token)
//   5. antes del commit relee activo, rol y puedeAutorizar con FOR SHARE
```

Clerk firma el JWT con RS256. `seguridad.fijar_actor()` verifica firma, emisor, audiencia,
vigencia y usuario local activo; liga su identidad a la transacción y exige un `jti`
distinto por uso confirmado. La plantilla dura 30 segundos y la base admite como máximo
60. El usuario de ejecución no puede leer las llaves ni la liga, escribir directamente
en `Bitacora` o `EventoAcceso`, ni declarar otro actor con `app.usuario_id`. Las llaves
públicas se cargan y rotan manualmente; una revisión periódica avisa si aparece un `kid`
desconocido. La autorización funcional continúa en `src/lib/permisos.ts`, no en una
matriz SQL.

Las Actions de Entradas, Salidas, Catálogos y las de la fase 7 leen el `FormData` dentro de la puerta,
después de comprobar sesión y permiso. Usuarios hace una comprobación previa antes de
leerlo o consultar a Clerk, y `accionProtegida()` vuelve a comprobar el acceso al
escribir. La relectura transaccional final de `Usuario` es común a estas escrituras.

**Hay una segunda puerta, y se declara en vez de descubrirse.** El webhook de Clerk llega
de fuera, sin sesión, y escribe. Verifica su firma antes de tocar la base, fija
`app.origen = 'clerk-webhook'` en vez de un usuario, y su cliente se limita a
`Usuario`, `EventoWebhook` y el registro de eventos de sesión. Este origen sigue siendo
una declaración en PostgreSQL; la firma Svix se verifica en la ruta de la aplicación.
Los scripts y las migraciones que entran con el login de confianza pueden declarar
`app.usuario_id` o `app.origen`. Las demás escrituras sin liga se rechazan con `BG706`.

**Confirmar un movimiento es un único acto transaccional.** Para una entrada, el candado
`FOR UPDATE` del encabezado es el reclamo principal; después se bloquean con `FOR SHARE`,
en orden fijo, el proveedor, la bodega y los artículos por id. A continuación se bloquean
las existencias por `articuloId` y, al final, el folio. La transición condicionada a
`BORRADOR`, la conversión a MXN, las capas de costo y la existencia se confirman o revierten
juntas. El alta lleva una llave de idempotencia única y compara toda la captura antes de
revalidar catálogos; una existencia ausente se crea en cero con
`INSERT … ON CONFLICT DO NOTHING` antes de bloquearla. El contrato ejecutable está en
[`02-fase-5-entradas.md`](contratos-otros/02-fase-5-entradas.md).

### 4.2 Stack concreto

| Capa          | Tecnología                                    | Por qué                                                                                            |
| ------------- | --------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Framework     | Next.js 16 (App Router, Turbopack)            | Server Components: los listados de inventario se renderizan en el servidor, sin API intermedia     |
| Lenguaje      | TypeScript (strict)                           | El dominio tiene muchos estados; los tipos evitan errores de captura                               |
| ORM           | Prisma 7 + adaptador `@prisma/adapter-pg`     | Migraciones versionadas y transacciones explícitas. `relationJoins` trae cada árbol relacional en una consulta y evita consultas paralelas sobre el mismo cliente de `pg` |
| Base de datos | PostgreSQL 16                                 | Transacciones serias, `NUMERIC` exacto para dinero, y **constraints reales** — que el §3.7 sí usa  |
| Autenticación | Clerk (`@clerk/nextjs`)                       | Identidad delegada (§3.6). Compatible con Next 16 y React 19                                       |
| Validación    | Zod 4                                         | Un solo esquema valida el formulario y la acción de servidor                                       |
| UI            | Tailwind CSS 4 + primitivas propias           | Un puñado de componentes en `src/components/ui`, sin dependencias de terceros que después estorben |
| Formularios   | Acciones de servidor + `useActionState`       | Validación en el servidor sin duplicar reglas en el cliente                                        |
| Fechas        | `Intl` nativo, encapsulado en `lib/fechas.ts` | Ver §4.5. No hace falta una biblioteca para esto                                                   |
| Pruebas       | Vitest 4                                      | De integración contra el PostgreSQL de `docker-compose`, en una base `*_prueba` que se recrea en cada corrida. Cubren migraciones, formularios, repositorios, acciones de servidor y los contratos transaccionales de Entradas, Salidas, Traspasos, Devoluciones, Conteo y Reversas |

Las cuatro pruebas que importan, y que van a CI cuando exista:

1. Recalcular `Existencia` desde el libro y comparar cantidades contra la proyección.
2. `SUM(cantidadRestante) == Existencia.cantidad` por artículo y bodega.
3. Dos salidas en paralelo del mismo artículo nunca dejan existencia negativa.
4. Un movimiento cancelado deja la existencia exactamente como estaba.

Valen más que doscientas pruebas unitarias. Las dos primeras son comparaciones **exactas**
gracias a que las cantidades son enteras: una tolerancia en una prueba de invariantes es
una puerta por donde se cuela el error que la prueba existía para atrapar.

### 4.3 Estructura de carpetas

```text
BodeGasosur/
├─ docs/                          # Esta documentación
├─ prisma/
│  ├─ schema.prisma               # Modelo de datos: 22 modelos, dos esquemas
│  ├─ sql/                        # El SQL que Prisma no sabe expresar (§3.7)
│  │  ├─ antes/                   #   lo que existe antes de las tablas
│  │  └─ despues/                 #   invariantes, triggers, vistas y permisos
│  ├─ migrations/                 # Historial versionado
│  ├─ configuracion.ts            # Lo mínimo real: bodegas, áreas, PZA, folios
│  ├─ fixtures.ts                 # Datos demostrativos; solo desarrollo, fallan por omisión
│  ├─ migracion-datos/            # Catálogos reales desde los CSV del corte (F5)
│  └─ comun.ts                    # Cliente y búsqueda por nombre para esos scripts
├─ pruebas/
│  ├─ base-de-pruebas.ts          # Recrea la base *_prueba antes de cada corrida de Vitest
│  ├─ semilla-entradas.ts         # Entorno aislado para las pruebas de Entradas
│  ├─ semilla-salidas.ts          # Entorno aislado para las pruebas de Salidas
│  ├─ semilla-operacion.ts        # …y el de la fase 7, con folios T, D y A
│  └─ semilla-inventario.ts       # Capas sembradas desde un ingreso confirmado
├─ scripts/
│  ├─ armar-migracion.sh          # Junta prisma/sql/ con el DDL generado
│  ├─ arranque-superadmin.ts      # El primer Superadmin, desde su identidad en Clerk
│  ├─ llaves-clerk.ts              # Carga manual de llaves públicas de Clerk
│  ├─ reenlazar-clerk.ts          # Reenlaza los usuarios al cambiar de instancia de Clerk
│  ├─ disparar-resumen.mjs        # El cron de la alerta diaria y su latido a Healthchecks
│  ├─ respaldar.sh                # El cron de bodegasosur-ops: pg_dump cifrado a B2 cada 3 horas
│  ├─ ensayar-restauracion.sh     # Ensayo mensual: restaura el último respaldo en PostgreSQL 17
│  ├─ configurar-retencion.sh     # Governance en los buckets de respaldos, con la llave maestra
│  ├─ llaves-b2.sh                # Llaves de B2 con permisos mínimos: las crea, lista y borra
│  ├─ b2-maestra.sh               # Lo común de los dos anteriores: pide la llave maestra
│  └─ bootstrap-produccion.ts     # Plan B: producción limpia, manual y con confirmación
├─ certificates/                  # El CA de Supabase, para sslmode=verify-full
├─ prisma.config.ts               # Prisma 7 lee aquí la URL de conexión
├─ src/
│  ├─ app/
│  │  ├─ (acceso)/                # Inicio de sesión y acceso denegado
│  │  ├─ (sistema)/
│  │  │  ├─ layout.tsx            # Barra lateral + área de contenido
│  │  │  ├─ page.tsx              # Tablero
│  │  │  ├─ catalogos/            # Índice, listado, alta y edición genérica
│  │  │  ├─ usuarios/             # Administración de acceso e invitaciones
│  │  │  ├─ entradas/             # Listado, captura, detalle y Server Actions
│  │  │  ├─ salidas/              # Lista, pendientes, captura, detalle y seis Server Actions
│  │  │  ├─ traspasos/            # Lista, captura, detalle y cuatro Server Actions
│  │  │  ├─ devoluciones/         # Lista, captura, detalle y cuatro Server Actions
│  │  │  ├─ conteos/              # Hojas de conteo y cinco Server Actions
│  │  │  ├─ ajustes/ · prestamos/ # Consulta de ajustes (y reversas) y de préstamos
│  │  │  └─ reversas/             # La Server Action de reversa, solo Superadmin
│  │  ├─ api/salud/                # Readiness y liveness del contenedor, sin base
│  │  └─ api/webhooks/clerk/       # Sincronización firmada desde Clerk
│  ├─ components/
│  │  ├─ ui/                      # Primitivas: botón, campos, tabla, tarjetas
│  │  ├─ catalogos/               # Formulario genérico de catálogo
│  │  ├─ entradas/                # Filtros, tabla, formulario, detalle y acciones
│  │  ├─ salidas/                 # Filtros, tabla, formulario, pendientes, detalle y acciones
│  │  ├─ inventario/              # Traspasos, devoluciones, hoja de conteo, rastro de capas y reversa
│  │  └─ navegacion.tsx
│  └─ lib/
│     ├─ db.ts                    # Cliente Prisma + accionProtegida (§4.1)
│     ├─ fechas.ts                # Única frontera de fechas de negocio (§4.5)
│     ├─ utils.ts                 # cn, formato de moneda y cantidades
│     ├─ catalogos/
│     │  ├─ definiciones.ts       # Los catálogos, declarados (ver §4.4)
│     │  ├─ repos.ts              # Acceso a datos por catálogo
│     │  └─ formulario.ts         # Tipos compartidos del formulario
│     ├─ entradas/                # Formulario, filtros, lecturas, primitivas y servicio transaccional
│     ├─ movimientos/             # Primitivas (PEPS, capas, existencias), validación y errores
│     ├─ inventario/              # Fase 7: traspasos, devoluciones, conteos, reversas y su puerta
│     ├─ seguridad/               # Revisión periódica de las llaves públicas de Clerk
│     └─ salidas/                 # Formulario, lecturas, PEPS, servicio y pruebas
├─ docker-compose.yml             # PostgreSQL local
├─ Dockerfile                     # La imagen de producción (standalone, Node 24)
├─ Dockerfile.ops                 # La de bodegasosur-ops: Prisma, pg_dump 17, age 1.4 y curl
└─ .env.example
```

### 4.4 Los catálogos se declaran, no se programan

Nueve catálogos con la misma pantalla repetida nueve veces serían nueve lugares
donde arreglar el mismo detalle. En su lugar, cada catálogo es una entrada en
`src/lib/catalogos/definiciones.ts` que describe sus campos, y de esa descripción
salen tres cosas a la vez: las columnas de la tabla, los controles del formulario
y el esquema de validación de Zod.

La consecuencia práctica importa para el levantamiento de requerimientos: cuando
Compras diga *«a los proveedores hay que agregarles el plazo de pago»*, el cambio
es una línea de configuración, no una pantalla nueva.

Dos marcas en la definición reflejan lo que §3.5 decidió, y hacen que la pantalla no pueda
ni intentar lo que la base va a rechazar:

| Marca | Qué significa | Ejemplo |
|---|---|---|
| `generado` | La asigna PostgreSQL. Nunca se captura | `Articulo.clave`, `Bodega.clave` |
| `inmutable` | Se captura al alta y después no | `Estacion.numero`, `UnidadMedida.clave` |

El mecanismo es más simple de lo que parece: un `<input disabled>` no viaja en el
`FormData`, así que el campo se ve pero no se envía, y el esquema de Zod deja de exigirlo
al editar.

Lo único que se escribe a mano por catálogo es el acceso a datos en `repos.ts`,
donde cada campo se mapea explícitamente al modelo de Prisma para que TypeScript
verifique que lo que se guarda existe.

### 4.5 Una fecha no es un instante

`Movimiento.fecha` es el **día del hecho**; `createdAt` es el **instante de captura**. Son
tipos distintos y se tratan distinto, porque confundirlos es el error más probable de todo
el sistema: un movimiento capturado a las 18:30 en Acapulco (UTC−6) se guardaba con la
fecha del día siguiente, y eso corría el reporte de los viernes, el orden PEPS y los
totales mensuales — que es justo la comparación con la que Compras va a juzgar si el
sistema sirve.

La convención, que se lee en el nombre de la columna:

> **`fecha…` es siempre `@db.Date`. `…En` / `…At` es siempre `@db.Timestamptz(3)`.**

Dos cosas que no son evidentes y que hay que sostener a mano:

- **Prisma genera `TIMESTAMP` sin zona horaria por omisión.** No `timestamptz`. Cada
  columna de instante lleva su `@db.Timestamptz(3)` escrito.
- **La zona con la que se muestra se invierte entre los dos tipos.** Una columna `date`
  vuelve de la base como medianoche UTC y se formatea **en UTC**; formatearla en hora de
  México la recorre un día hacia atrás. Un `timestamptz` sí se formatea en
  `America/Mexico_City`.
- **La base muestra la hora de México; la aplicación habla con ella en UTC.** La base
  tiene `TimeZone = America/Mexico_City`
  ([`993-hora-de-mexico.sql`](../prisma/sql/despues/993-hora-de-mexico.sql)), así que
  psql, TablePlus o pgAdmin enseñan cada instante en hora de la CDMX. Los clientes de
  Prisma (`src/lib/db.ts` y `prisma/comun.ts`) fijan su sesión en UTC: el adapter de
  PostgreSQL lee y escribe `timestamptz` suponiendo UTC, y en otra zona correría cada
  instante seis horas. Lo guardado es el mismo instante en las dos; solo cambia cómo se lee.
  La bitácora fija la hora de México solo dentro de su función
  ([`994-bitacora-en-hora-de-mexico.sql`](../prisma/sql/despues/994-bitacora-en-hora-de-mexico.sql)),
  para que sus copias `antes`/`despues` en JSON también se lean así.
  Para fijar la zona de toda una base en otro entorno, quien ejecuta la migración
  debe ser su dueño; si no lo es, la migración la fija solo para las sesiones de
  ese usuario y emite un aviso.

Por eso la fase 5 creó `lib/fechas.ts` y concentra ahí: `hoyEnMexico()` —nunca `new Date()`
para decidir el día—, la validación de una fecha calendario `YYYY-MM-DD`, su conversión al
valor de Prisma sin desplazarla y las dos funciones de formato. Del lado de SQL, ninguna
consulta calcula «hoy» por su cuenta: nada de `CURRENT_DATE`, que depende de cómo esté
configurado el servidor que toque. El contrato y sus casos límite están en
[`02-fase-5-entradas.md`](contratos-otros/02-fase-5-entradas.md#10-fechas-de-negocio).

## 5. Entorno local

**Mientras dure el desarrollo, el sistema es local.** PostgreSQL corre en Docker para no
ensuciar la máquina y para que el día que se despliegue sea exactamente la misma base de
datos.

> **Puerto 5433, no 5432.** Este equipo ya tiene una instalación local de
> PostgreSQL 18 ocupando el 5432. El contenedor se publica en el 5433 para que
> ambas convivan sin tocar la instalación existente.

```bash
npm install
npm run db:up
cp .env.example .env
npm run db:reset          # migra, configura, carga catálogos reales, fixtures y Superadmin
npm run dev
```

La aplicación queda en <http://localhost:3000>.

Prisma 7 ya no acepta la URL de conexión dentro de `schema.prisma`: vive en
`prisma.config.ts`, y el cliente se construye con el adaptador `@prisma/adapter-pg`
en `src/lib/db.ts`.

### Cómo se hace una migración aquí

Es el único punto del flujo de Prisma que no es automático, y el que se olvida.

```bash
# 1. Se edita prisma/schema.prisma
# 2. Se edita o agrega lo que haga falta en prisma/sql/
./scripts/armar-migracion.sh nombre-de-la-migracion
```

El script arma un solo `migration.sql` con tres piezas en orden: `prisma/sql/antes/`, el
DDL que genera `prisma migrate diff`, y `prisma/sql/despues/`. El SQL a mano se revisa como
código, en archivos con nombre, en vez de quedar como un apéndice de trescientas líneas al
final de un archivo generado.

Comandos útiles:

| Comando | Qué hace |
|---|---|
| `npm run dev` | Servidor de desarrollo |
| `npm run db:up` / `db:down` | Levanta o baja PostgreSQL |
| `npm run db:reset` | Desarrollo: borra todo y encadena configuración, catálogos reales, fixtures y Superadmin |
| `npm run prod:bootstrap` | Producción: manual y con confirmación, sin fixtures ([Plan B](contratos-otros/01-plan-b-produccion.md)) |
| `npm run test` | Pruebas de integración contra PostgreSQL |
| `npm run db:studio` | Explorador visual de la base de datos |

## 6. Decisiones deliberadamente diferidas

No se resuelven ahora, pero la arquitectura les deja lugar. *(Dónde se despliega estaba
aquí; se decidió el 2026-10-10: [05](05-versionado-y-despliegue.md) §8.)*

- **Órdenes de compra.** En la fase 5 cada entrega física es una entrada independiente;
  varias pueden compartir proveedor y referencia para agrupar y sumar lo recibido. Sin
  una cantidad comprometida no se puede afirmar cuánto falta. Si Compras necesita el ciclo
  completo (requisición → OC → recepción parcial), se agrega como capa **arriba** del
  movimiento, sin tocar el libro.
- **Rastreo por serie o lote.** Descartado en el levantamiento: la serie **se anota** en
  la partida y nada más. Si algún día hiciera falta rastrearla de verdad, es un rediseño
  del kardex, no un campo — conviene volver a discutirlo, no darlo por hecho.
- **Autoservicio para gerentes de estación.** El rol `GERENTE` y sus cuarenta cuentas
  (§3.3). Cuando Compras lo pida.
- **Alertas por WhatsApp.** Requieren un proveedor de mensajería. Se empieza por pantalla
  y correo.
- **Archivos adjuntos.** Foto de la remisión o del vale firmado: campo en el movimiento
  cuando haya dónde almacenarlos.
