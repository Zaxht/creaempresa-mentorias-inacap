# Crea Empresa — Gestión de mentorías

Aplicación web para administrar mentores, mentoreados y sus sesiones de acompañamiento. Incluye perfiles, seguimiento de avances, archivos por sesión y exportación personalizada a Excel con el logo INACAP.

- [Sitio web](https://creaempresa-mentorias-inacap.netlify.app/)
- [Repositorio](https://github.com/Zaxht/creaempresa-mentorias-inacap)

## Funcionalidades y roles

- **Administrador:** gestiona personas y mentorías, consulta el resumen general y exporta información.
- **Mentor:** actualiza su perfil y las sesiones de sus mentorías; exporta la información a la que tiene acceso.
- **Mentoreado:** actualiza su ficha y consulta sus mentorías y sesiones.

Las altas se guardan con **Crear**. Las fichas muestran un perfil de lectura con contacto y actividad. **Editar perfil** abre una ventana independiente: **Guardar perfil** confirma los cambios y **Cancelar** los descarta. Las mentorías y sesiones también se editan y guardan en su propia ventana. Cada mentoría tiene seis sesiones; cada sesión admite una foto PNG/JPEG de hasta 2 MB y un documento PDF de hasta 5 MB.

El acceso requiere una cuenta del programa creada por el administrador. Se utiliza el correo y la contraseña de Supabase.

El **Resumen** muestra el avance de las seis sesiones por mentoría, los estados y las sesiones realizadas en las últimas seis semanas. Prioriza fechas vencidas sin actualizar, continuidad o derivación por revisar, cierres pendientes y mentorías sin próxima fecha. Los avisos y la agenda abren la mentoría; los estados filtran el listado. Las señales usan la fecha de Chile y los registros actuales, sin modificar datos automáticamente.

En **Excel** se eligen las hojas, se revisan sus datos en pestañas y se descarga el archivo con el mismo contenido. La vista previa incluye todas las columnas y pagina las filas; el archivo descarga todos los registros del alcance de la cuenta. El formato incorpora logo INACAP, encabezados rojos, fechas de Excel, filtros y títulos de impresión. La opción de evidencias agrega sus nombres, sin copiar archivos privados.

El entorno académico contiene perfiles y emprendimientos ficticios con correos de contacto `@demo.example.com`. Los informes que incluyen esos perfiles se identifican como datos de ejemplo. El correo de contacto de una ficha es independiente del utilizado para iniciar sesión.

## Tecnologías

React, TypeScript y Vite para la interfaz; Supabase Auth, PostgreSQL y Storage para autenticación, datos y archivos; Netlify para alojamiento y GitHub Actions para despliegue automático.

## Demostración local sin servicios externos

Con Node.js 24, ejecuta `npm ci` y luego `npm run demo:local`. Abre la dirección local que aparece en la terminal. El proceso imprime tres correos ficticios y una contraseña temporal. Usa solo datos de ejemplo. Al terminar con Ctrl+C, se descartan los cambios, las cuentas y los adjuntos.

Se ejecutan la misma interfaz y las dos migraciones PostgreSQL en PGlite. El servidor de prueba sustituye las operaciones externas de Auth y Storage en memoria. Solo escucha en el equipo local y no se incluye en la aplicación de Netlify. Este modo sirve para reproducir el flujo y las pruebas, no para guardar información del programa.

## Desarrollo local

Requisitos: Node.js 24 y npm.

1. Ejecutar `npm ci`.
2. Copiar `.env.example` a `.env.local` y configurar `SUPABASE_URL` y `SUPABASE_PUBLISHABLE_KEY` con los valores del proyecto Supabase.
3. Ejecutar `npm run dev:netlify` y abrir `http://localhost:3001`.

La clave publishable es pública. Las claves secretas y `service_role` no deben incorporarse a la configuración del frontend.

## Base de datos y cuentas

Para una instalación nueva:

1. Crear un proyecto Supabase y ejecutar `supabase/migrations/202611180001_mentorias.sql` en SQL Editor.
2. Crear la cuenta inicial en Authentication y asignar su perfil mediante `supabase/primer-administrador.sql`, sustituyendo el UID de ejemplo.
3. Aplicar `supabase/migrations/202611200001_person_accounts.sql` y desplegar `supabase/functions/create-person/index.ts` como la función `create-person`. `supabase/config.toml` configura la función; sus variables de Supabase están disponibles en el servidor. El endpoint verifica el JWT y el rol mediante PostgreSQL antes de usar Auth Admin.
4. Desactivar **Allow new users to sign up** en Supabase Auth y configurar la longitud mínima de contraseña en 8 caracteres dentro del proveedor Email. Las cuentas del programa las crea exclusivamente el administrador desde **Nuevo mentor** o **Nuevo mentoreado**.

Las altas requieren nombre, correo con formato válido y contraseña inicial. No envían correos ni requieren SMTP: Supabase Auth crea la cuenta y un trigger la vincula a su ficha y rol. En el primer ingreso, la persona debe elegir su contraseña propia antes de acceder al programa. La contraseña no se guarda en las fichas ni en el código. Los correos ya registrados se rechazan y los reintentos no duplican cuentas. Las migraciones se aplican una sola vez, en orden.

Los permisos se controlan mediante RLS y validaciones en PostgreSQL. `get_workspace()` llama al procedimiento `read_workspace` para consultar datos; `save_changes()` llama a `apply_changes` para guardar en una transacción. Los archivos se alojan en un bucket privado y se consultan mediante enlaces temporales.

## Estructura

| Ruta                 | Contenido                                     |
| -------------------- | --------------------------------------------- |
| `app/page.tsx`       | Vistas y flujo principal                      |
| `components/`        | Acceso, formularios y componentes de interfaz |
| `lib/mentorias/`     | Modelo, reglas, repositorio, métricas y Excel |
| `supabase/`          | Migración y configuración inicial de perfiles |
| `netlify/`           | Entrada de la aplicación para Vite            |
| `tests/`             | Pruebas de reglas del cliente y base de datos |
| `.github/workflows/` | Verificación y despliegue                     |

`evaluacion2/implementacion/` contiene un prototipo anterior independiente; su base de datos no se utiliza en la aplicación publicada. Los comandos `dev` y `build` conservan la configuración anterior Vinext; para la versión actual se utilizan los comandos con sufijo `:netlify`.

## Comprobaciones y compilación

```sh
npm run typecheck
npm run lint
npm test
npm run build:netlify
npm run preview:netlify
```

La compilación requiere las variables de Supabase y genera `netlify-dist`. La vista previa utiliza el puerto 4173. Las pruebas incluyen reglas del cliente, PostgreSQL local con PGlite y el prototipo anterior; las integraciones de Auth y Storage requieren además comprobación contra Supabase.

## Despliegue

Cada push a `main` ejecuta las comprobaciones y publica en Netlify si todas aprueban. El flujo utiliza los secretos de GitHub `NETLIFY_AUTH_TOKEN`, `SUPABASE_URL` y `SUPABASE_PUBLISHABLE_KEY`. También puede ejecutarse manualmente desde Actions.

`netlify.toml` define el comando de compilación, la carpeta publicada, las redirecciones y las cabeceras. `/api/config` expone únicamente la URL y la clave pública de Supabase.

### Prueba integrada del programa

Con Node.js 24 y las dependencias instaladas mediante `npm ci`, ejecuta `node --test tests/program-flow.test.mjs`. Se aplican las dos migraciones en una base temporal de PGlite. Las identidades y los metadatos de archivos se simulan. Esta prueba funciona sin una cuenta externa y no escribe en Supabase.

El recorrido comprueba cuentas, asignaciones, sesiones, adjuntos, permisos y el contenido del Excel. El panel y el resumen cuentan las sesiones realizadas sin incluir las mentorías marcadas «No corresponde». La hoja de sesiones conserva el historial completo que puede consultar cada rol.

Si quieres conservar los dos Excel de prueba, define `TEST_REPORT_DIR` con la ruta de una carpeta vacía existente antes de ejecutar el comando.

## Limitaciones actuales

- Las sesiones se mantienen en memoria; recargar la página requiere iniciar sesión nuevamente. No se implementan sesión única ni límites de duración o inactividad del servidor.
- La carga de archivos valida formato y tamaño, pero no incluye antivirus ni limpieza automática de archivos huérfanos.
