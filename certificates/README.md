# certificates

Aquí va el certificado raíz (CA) de Supabase, para que la conexión verifique al
servidor con `sslmode=verify-full`. Es público: se versiona.

1. Supabase → *Database* → *Settings* → *SSL Configuration* → **Download certificate**.
2. Guárdalo aquí como `supabase-ca.crt`.

**El CA vence el 26 de abril de 2031** (`Supabase Root 2021 CA`). El certificado del
servidor dura hasta octubre de 2031, pero la cadena deja de validarse el día que vence el
CA. Antes de esa fecha hay que descargar el nuevo y reemplazar este archivo; si no, la
aplicación deja de conectarse.

El Dockerfile copia esta carpeta a `/app/certificates`, así que en el contenedor las URL de
conexión terminan en:

```text
?sslmode=verify-full&sslrootcert=/app/certificates/supabase-ca.crt
```

Desde una terminal (bootstrap, llaves, migraciones) se usa la ruta absoluta de este archivo
en tu máquina. Con `sslrootcert` en la URL, `pg` lee el archivo por su cuenta. El motor de
migraciones de Prisma ignora `verify-full` sin avisar y llama `sslcert` al CA:
`prisma.config.ts` le traduce la misma URL.
