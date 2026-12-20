# EnCasa · Gestor de tareas del hogar

## Versión para GitHub Pages (recomendada)

La interfaz está en [docs/](docs/) y está preparada para publicarse como sitio estático en **https://popitop99.github.io/home/**. Los datos compartidos se guardan en **Supabase (PostgreSQL + Auth + Edge Function)**, no en archivos del repositorio. La aplicación original Flask/SQLite se mantiene como respaldo para ejecución local.

### Publicar la interfaz

En GitHub: **Settings → Pages → Deploy from a branch → main → /docs → Save**. El proceso de publicación puede tardar unos minutos. La carpeta `docs` no requiere compilación. También puede probarse con `python -m http.server 8000 --directory docs` y http://localhost:8000.

La web incluye un **modo demostración local**, con un grupo ficticio de cuatro personas y las tareas de ejemplo. Permite cambiar de persona para comprobar las invitaciones, intercambios, roles y aprobación. No es una base multiusuario real.

### Conectar Supabase para el uso multiusuario

1. Crea un proyecto Supabase en tu cuenta.
2. En SQL Editor ejecuta [supabase/schema.sql](supabase/schema.sql). Crea dos tablas con RLS habilitado, sin permisos de acceso directo desde usuarios del navegador.
3. Despliega la función `home-api` incluida en [supabase/functions/home-api/](supabase/functions/home-api/), con los dos archivos `index.ts` y `domain.mjs`. Si usas la CLI: `supabase link --project-ref TU_REFERENCIA` y `supabase functions deploy home-api --no-verify-jwt`. La función valida **explícitamente** el JWT de cada usuario con Supabase Auth antes de acceder a los datos. No desactives esa validación interna.
4. En Supabase → Authentication → URL Configuration, establece Site URL `https://popitop99.github.io/home/` y añade esa misma dirección a Redirect URLs. La autenticación utiliza correo electrónico y contraseña; si está activada la confirmación de correo, habrá que verificarlo. Configura SMTP propio si necesitas enviar correos de registro a muchos usuarios.
5. Edita [docs/config.js](docs/config.js) con la URL del proyecto y la clave **publishable** (o la antigua clave anon). Esas dos configuraciones son públicas por diseño. **Nunca** subas una clave secret, service_role o credenciales de base de datos a GitHub.
6. Comprueba en la web que se pueden registrar dos cuentas, crear y compartir un grupo y confirmar intercambios entre ellas.

### Reparto uniforme durante la semana

El cálculo respeta la frecuencia, los días, las duraciones, las personas autorizadas y las asignaciones fijas. Prioriza el objetivo semanal de cada miembro (incluido el saldo de compensación). Entre repartos con el mismo error semanal, busca reducir la suma de las diferencias cuadráticas entre los minutos diarios de cada persona y su media diaria. Si ambos objetivos empatan, intenta conservar las asignaciones anteriores. Es una búsqueda heurística: no garantiza un óptimo global cuando hay restricciones, pero no empeora el equilibrio semanal de la solución de referencia. La revisión de la propuesta muestra los minutos diarios por persona. Las planificaciones ya aprobadas no se recalculan retroactivamente: el nuevo algoritmo se aplica al aprobar una nueva propuesta.

### Intercambios entre semanas y compensación

- Se puede solicitar un turno pendiente de la semana actual o de las 12 siguientes y ofrecer uno o varios turnos de cualquiera de esas semanas, siempre que ambos miembros puedan hacer las tareas.
- Al aceptar la oferta se guardan las semanas afectadas, protegiendo los turnos acordados. Las demás semanas conservan la plantilla como punto de partida.
- El saldo (minutos asignados menos minutos objetivo de cada semana) se acumula según los porcentajes vigentes en cada fecha. Tras los intercambios, el motor ajusta las semanas posteriores para reducir el saldo; si no es posible compensarlo exactamente, queda pendiente.
- Los cambios administrativos de porcentajes y plantilla requieren una propuesta aprobada. La nueva planificación comienza el día siguiente a la aprobación, aunque sea a mitad de semana. Los turnos anteriores y los intercambios confirmados se conservan; el resto se calcula con las reglas nuevas.

### Nombres, reinicio de saldo y eliminación de grupos

- En **Ajustes del grupo**, cada miembro puede cambiar su nombre; los administradores también pueden cambiar el de los demás. El nombre se actualiza en la configuración, los calendarios (incluidas semanas anteriores), intercambios y avisos, manteniendo los identificadores, las tareas y los saldos. Los nombres editados al configurar el reparto se sincronizan al aprobar la propuesta.
- Al recalcular una planificación existente se puede conservar el saldo acumulado o empezar de cero desde mañana. Si se conserva, se calcula el saldo a partir de las tareas asignadas hasta hoy y se compensa desde mañana. Si se reinicia, todos comienzan mañana con cero minutos de saldo. Las tareas de hoy, el saldo histórico y los intercambios confirmados se conservan. Cancelar la propuesta no modifica los datos.
- Cualquier miembro vinculado puede eliminar el grupo en **Ajustes del grupo → Eliminar grupo definitivamente**, con una confirmación explícita. Se elimina el grupo para todos, incluidos los borradores, invitaciones, historial, intercambios y avisos. No se eliminan cuentas de usuario ni otros grupos.

La Edge Function almacena grupos y borradores privados, valida permisos, calcula la propuesta en el servidor, y emplea revisiones para impedir que dos cambios simultáneos se sobrescriban. Los avisos internos se revisan cada 30 segundos. No hay aún correo de avisos de tareas, WhatsApp ni notificaciones push.

**Seguridad:** el origen de producción de la función está limitado en CORS a `https://popitop99.github.io` (y localhost para pruebas); la función requiere sesión validada y pertenencia al grupo en todas las operaciones. Los códigos de invitación son aleatorios de un solo uso, la configuración privada nunca vive en GitHub. Mantén copias de seguridad y revisa autenticación, límites de peticiones y seguridad antes de abrirlo al público a gran escala.

### Verificación local

```bash
node --test tests/pages.test.mjs
python -m unittest discover -s tests -v
```

Las pruebas JavaScript ejercitan el motor compartido, el rechazo de accesos no autorizados, código de invitación de un solo uso, caducidad de borradores y compensación semanal. La copia del motor en `docs/domain.mjs` se usa exclusivamente por la demostración y para mostrar la planificación; la API utiliza la copia de servidor. Si modificas el dominio, copia ambos archivos.

---

## Versión original Flask (alternativa local)

Aplicación web en español para organizar tareas domésticas entre varios grupos de personas, con una base de datos común y reparto proporcional en minutos. Primera versión (MVP).

## Ejecutar en local

Requiere Python 3.11 o posterior.

```bash
python -m venv .venv
# Linux / macOS:
source .venv/bin/activate
# En Windows PowerShell, en lugar de la línea anterior:
# .venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python app.py
```

Abre **http://127.0.0.1:5000**. Registra una cuenta, crea un grupo y entra en **Configurar reparto**. Para empezar rápido, usa **Cargar ejemplo**, o crea los miembros y las tareas manualmente. Calcula la propuesta, revísala y apruébala. Después invita a cada miembro mediante su código personal (cada código solo se puede usar una vez). Cada persona crea su propia cuenta y usa ese código en **Unirme a un grupo**.

## Qué hace la primera versión

- Una cuenta puede pertenecer a varios grupos independientes. La persona creadora conserva el rol de propietaria y puede conceder o retirar el rol de administrador.
- El administrador define participantes, porcentajes (deben sumar 100 %), duración de cada turno, frecuencia diaria o semanal, días y miembros autorizados. También puede fijar la asignación de turnos concretos.
- El motor expande todas las tareas en turnos semanales y busca reducir la desviación respecto al porcentaje objetivo, minimizando cambios innecesarios cuando haya soluciones similares. No asigna turnos a personas no autorizadas ni divide turnos.
- El cálculo no promete un óptimo matemático global; los tiempos indivisibles y las restricciones pueden hacer imposible obtener exactamente los porcentajes. La vista previa muestra los minutos, porcentajes reales y desviaciones.
- La vista previa muestra asignaciones nuevas, eliminadas o modificadas, y requiere confirmación. Si otra cuenta modifica el grupo después de la propuesta, la aprobación se rechaza para evitar sobrescribir cambios concurrentes.
- El reparto se repite semanalmente. La primera planificación empieza en la semana en curso; las modificaciones posteriores entran en vigor el próximo lunes para proteger los turnos ya comprometidos.
- Cada persona puede consultar su calendario o el calendario de todos, navegar por semanas, y solicitar cambios de turnos propios que aún no hayan pasado.
- Otra persona autorizada puede ofrecer uno o varios turnos propios compatibles. El solicitante acepta o rechaza. Los cambios afectan exclusivamente a esa semana, y ambas partes reciben un aviso.
- El saldo se mide como minutos asignados en la semana real menos minutos en la plantilla de referencia. El saldo es positivo si alguien ha asumido más minutos. El siguiente cálculo reduce su carga o aumenta la de quien hizo menos, en una semana de compensación independiente de la plantilla repetitiva. La diferencia se incorpora al saldo acumulado, sin repetir la misma compensación indefinidamente.
- Avisos internos persistentes, con contador que se actualiza al recargar la página y cada 30 segundos mientras está abierta.

**Importante:** en esta versión el saldo refleja las tareas asignadas, no certifica que se hayan realizado. La primera versión no incluye registro de finalización, recuperación de contraseñas, notificaciones push o correo, ni cambios de planificación retroactivos. Está configurada para la zona horaria Europe/Madrid.

## Formato JSON, versión 1

Usa `static/example.json` como ejemplo completo. Incluye las 13 tareas con frecuencia y duración del ejemplo de hogar de cuatro personas, con porcentajes iguales. No incluye tareas cuya frecuencia o duración no estaba definida.

```json
{
  "schema": 1,
  "name": "Mi hogar",
  "members": [
    {"id": "p1", "name": "Ana", "share": 50, "admin": true},
    {"id": "p2", "name": "Luis", "share": 50, "admin": false}
  ],
  "tasks": [
    {"id": "lavavajillas", "name": "Llenar lavavajillas", "minutes": 10,
     "frequency": "daily", "times": 2, "eligible": ["p1", "p2"]},
    {"id": "compra", "name": "Compra", "minutes": 45,
     "frequency": "weekly", "days": [2, 5], "eligible": ["p1", "p2"]}
  ],
  "pins": {"compra:2:1": "p1"}
}
```

- Días: 0 lunes, 1 martes, 2 miércoles, 3 jueves, 4 viernes, 5 sábado, 6 domingo.
- `frequency: daily` ejecuta la tarea todos los días; `times` indica el número de turnos por día (1–6).
- `frequency: weekly` usa `days`: un turno por día seleccionado.
- `eligible` es la lista de identificadores de miembros que pueden realizar la tarea.
- `pins` es opcional; fija un miembro para un turno recurrente identificado por `tarea:día:turno`.
- Opcionalmente, añade `"plan": [{"id":"compra:2:1","person":"p1"}, ...]` con todos los turnos exactamente una vez. Activa «Usar la planificación incluida» al importar para conservarla. Se validan los turnos y la elegibilidad.
- Los identificadores de miembros vinculados a cuentas no se pueden eliminar mediante una importación. En un grupo recién creado, el propietario tiene identificador `p1`.
- Exportar JSON genera la configuración y plantilla vigente más reciente; deliberadamente no exporta contraseñas, cuentas, invitaciones, historial ni mensajes. La copia de seguridad integral se realiza sobre SQLite.

## Publicación y almacenamiento

GitHub guarda el **código fuente**. GitHub Pages es hosting estático; no puede ejecutar Python/Flask ni una base de datos SQLite compartida. Para que las personas accedan desde dispositivos distintos, despliega este repositorio en un servidor Python con HTTPS y almacenamiento persistente.

El repositorio incluye `Dockerfile` y `Procfile` para despliegue. Ejemplo con Docker en un servidor:

```bash
docker build -t encasa .
docker volume create encasa-data
# Define SECRET_KEY en el entorno con una clave aleatoria de al menos 32 bytes.
# Generador: python -c "import secrets; print(secrets.token_hex(32))"
docker run -d --name encasa -p 127.0.0.1:8000:8000 \
  -v encasa-data:/data -e HOME_DB=/data/home.sqlite3 \
  -e SECRET_KEY -e HTTPS_ONLY=1 encasa
```

Configura un proxy inverso HTTPS y el dominio de acceso que apunte al puerto 8000. Si solo pruebas localmente mediante HTTP, usa `HTTPS_ONLY=0`. La base de datos debe estar en un disco persistente accesible para la misma instancia; no es apropiado un filesystem efímero o varias instancias independientes con su propia copia de SQLite.

El MVP almacena contraseñas con hash de Werkzeug, usa cookies de sesión HttpOnly, protege las operaciones POST mediante CSRF y verifica la autorización en el servidor. No almacenes la BD ni la clave secreta en GitHub. Mantén copias de seguridad con la API de backup de SQLite y actualiza dependencias. Antes de abrirlo al público, configura HTTPS, límites adicionales por usuario/IP detrás del proxy, recuperación y verificación de cuentas, monitorización y revisiones de seguridad. Para escalar a muchos grupos, conviene valorar PostgreSQL.

## Mensajes: opciones para la siguiente versión

1. **Avisos internos** (ya incluidos): bandeja de solicitudes, ofertas, confirmaciones, cambios administrativos y contador.
2. **Correo electrónico** mediante SMTP o un proveedor externo, activado por cada usuario. Sugerencia para avisos inmediatos y resúmenes; requiere verificar direcciones y configurar credenciales en el servidor.
3. **Web Push / PWA**: notificaciones de navegador incluso sin la página abierta, previa suscripción y permiso del usuario. Requiere HTTPS, un service worker, claves VAPID y guardar suscripciones de cada dispositivo.
4. **Telegram**: bot opcional vinculado a la cuenta por código, con avisos de nuevas solicitudes. Alternativa a Web Push. Requiere token de bot y consentimiento de cada usuario.
5. **WhatsApp**: requiere una integración autorizada con WhatsApp Business y considerar restricciones de plantillas y posibles costes. No es la opción inicial.

No se envía correo, WhatsApp ni Telegram en esta versión. Los avisos ya se guardan en la base de datos.

## Pruebas

```bash
python -m unittest discover -s tests -v
```

Las pruebas usan una base de datos temporal, verifican cobertura de tareas, elegibilidad, cambio de turno, permisos, caducidad de propuestas, CSRF y compensación semanal. La base personal no se utiliza en las pruebas.
