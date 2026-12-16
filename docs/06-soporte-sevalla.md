# BodeGasosur — Lo que confirmó el soporte de Sevalla

El soporte de Sevalla respondió por el chat del panel, el 15 de octubre de 2026, a siete
preguntas sobre la aplicación en producción: SLA, mantenimiento, IP de salida, migración a
OCI, incidentes y soporte, despliegues y datos. Cada respuesta se contrastó con la
documentación de Sevalla y con la cuenta el 24 y el 25 de noviembre de 2026. Ante cualquier
diferencia, el texto del SLA y la documentación de Sevalla prevalecen sobre este resumen.

Lo que se decidió a partir de aquí está en [05 §8](05-versionado-y-despliegue.md).

## 1. SLA

- **Garantía:** 99.9 % de disponibilidad en cada periodo mensual de facturación. Cuenta como
  caída el tiempo en que la aplicación no responde por HTTP, según el monitoreo de Sevalla.
- **No cuentan como caída:**
  - el mantenimiento dentro de su ventana (§2) y el mantenimiento de emergencia;
  - los cortes programados;
  - la fuerza mayor, que incluye las fallas de proveedores externos;
  - la carga por encima de lo que da el plan;
  - el código o la configuración propios, incluido un servicio que se cae porque otro se cae.
- **Créditos:** a partir de 43 minutos de caída en el mes, veinte veces la parte de la
  factura mensual que corresponde a la aplicación, sin pasar de esa factura. No tienen
  valor en efectivo y son el único remedio. Se reclaman por escrito en el chat del panel
  dentro de los 30 días siguientes, con los servicios afectados y las fechas y horas, con su
  zona horaria.
- **Una o varias instancias:** el SLA es el mismo. Sevalla recomienda dos instancias con
  health checks para producción; BodeGasosur corre con una, por las razones de
  [05 §8](05-versionado-y-despliegue.md).

`/api/salud` no consulta la base, así que una caída de Supabase no hace que Sevalla
reinicie la aplicación en bucle.

## 2. Mantenimiento

- **Ventana:** todos los días, de 02:00 a 05:00 en la hora de Ashburn. En la Ciudad de
  México es de 01:00 a 04:00 en invierno y de 00:00 a 03:00 mientras Estados Unidos tiene
  horario de verano. Nadie captura a esa hora, y el cron de la alerta (8:00 a 11:45) queda
  fuera.
- **Qué pasa:** la plataforma corre sobre Kubernetes y puede reiniciar o mover el contenedor.
  Con una instancia, eso es una interrupción breve.
- **Despliegues:** no cortan el servicio, porque la readiness en `/api/salud` mantiene la
  versión anterior hasta que la nueva responde.
- **Avisos:** el trabajo de mayor impacto se anuncia en
  [status.sevalla.com](https://status.sevalla.com). Para el mantenimiento dentro de la
  ventana no hay aviso por aplicación.

## 3. IP de salida

- **`129.80.131.65`** es la IP fija de salida de la ubicación `us-ashburn-1`. Todo el tráfico
  saliente de las aplicaciones de esa ubicación sale por ella.
- **Es compartida** con otros clientes del mismo centro de datos, y Sevalla no ofrece una IP
  dedicada. Si tuviera que cambiarla, la anunciaría antes, pero no se compromete a un plazo.
- **En Supabase**, *Network Restrictions* admite solo `129.80.131.65/32` (verificado el
  2026-11-24). Como cualquier cliente de Sevalla en Ashburn sale por esa misma IP, la
  defensa de la base es la credencial, no la lista. Si la IP cambiara, la aplicación
  perdería la base hasta actualizar la lista.

## 4. Migración a OCI

La cuenta ya corre en Oracle Cloud (`us-ashburn-1`), así que ninguna ola del programa de
migración le aplica y no tiene otra migración planeada.

## 5. Incidentes y soporte

- **Incidentes:** los grandes se publican en [status.sevalla.com](https://status.sevalla.com),
  con suscripción por correo. Los que afectan a pocos clientes aparecen solo como avisos
  dentro del panel. Los webhooks de Sevalla cubren despliegues y recursos, no incidentes de
  la plataforma.
- **Soporte:** el chat del panel tiene personas de lunes a viernes, de 08:00 a 17:00 UTC, que
  en la Ciudad de México es de 02:00 a 11:00. Si no se puede entrar al panel, está
  support@sevalla.com. Sevalla no publica tiempos de respuesta garantizados.

Una falla por la tarde o en fin de semana no tiene quien la atienda hasta el siguiente día
hábil. Por eso el respaldo de la base va fuera de Sevalla, con `bodegasosur-ops`, y el plan B
es Render en Virginia.

## 6. Despliegues

- **Job antes del despliegue:** si un job con la política *Before deployment* falla, o pasa
  su tiempo límite, el despliegue se detiene y sigue corriendo la versión anterior. El job
  corre con la imagen que se despliega y con las variables de ejecución de la aplicación.
  Por eso las migraciones no pueden ser un job de la aplicación principal: el proceso web
  vería la credencial del dueño. Van en `bodegasosur-ops`
  ([05 §8](05-versionado-y-despliegue.md)).
- **Preview apps:** no heredan las variables de la aplicación. Reciben las que se configuran
  en el pipeline y las variables globales de la cuenta. Al 2026-11-24, la cuenta no tiene
  pipelines ni variables globales.

## 7. Datos

- **Logs:** los de ejecución y de acceso se consultan en el panel durante 30 días y se pueden
  exportar en JSON o CSV.
- **Sin respuesta:** si Sevalla firma un acuerdo de tratamiento de datos (DPA) y en qué país
  o región guarda los logs. Soporte quedó de averiguarlo.

## Fuentes

- [Uptime SLA](https://docs.sevalla.com/platform/uptime-sla)
- [Networking: IP de salida](https://docs.sevalla.com/applications/networking)
- [Processes: jobs](https://docs.sevalla.com/applications/processes)
- [Scaling](https://docs.sevalla.com/applications/scaling)
- [Pricing](https://docs.sevalla.com/billing/pricing)
