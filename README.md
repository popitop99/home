# EnCasa · Reparto de tareas del hogar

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
