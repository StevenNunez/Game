# The Live

Primer prototipo jugable (versión 0.1, nombre de trabajo «Pleamar») de **The Live**: estrategia persistente en una costa que cambia con mareas gigantes. Levantas un puerto, dejas órdenes permanentes y, al volver, lees una crónica de lo que pasó mientras no estabas.

La pregunta que este prototipo quiere responder: **¿la gente vuelve a leer su crónica después de unos días?**

## Qué incluye

- **Mapa de 24 caletas** en tres zonas separadas por quebradas, más tres islas abandonadas.
- **Marea con calendario de 3 días** (36 h de bajamar y 36 h de pleamar). En bajamar se destapan los bancos de arena: se puede caminar a las islas, picar las vetas y asaltar en otras zonas. En pleamar solo se puede asaltar dentro de la propia zona.
- **Personaje caminable** en 2D visto desde arriba (teclado o tocar la pantalla). Si la marea te alcanza en la arena, tu gente te rescata.
- **Tres recursos** (piedra, sal, cobre): cada caleta produce bien solo uno. La producción se calcula al leer, así que los puertos inactivos no cuestan nada.
- **Cuatro edificios con cola de construcción**: explotación, almacén con bodega protegida, muralla y campamento. Las obras duran de 30 minutos a días.
- **Asaltos entre jugadores** con viaje de ida y vuelta, botín limitado (25% de lo que no esté en la bodega), protección de 24 horas después de un saqueo, casi nada de botín contra alguien mucho más chico, y puertos «dormidos» tras 14 días sin entrar.
- **Víveres y gente**: la gente y los guerreros comen. Si los víveres se acaban hay hambre: todo produce a la mitad y no llega gente nueva. Se abastece pescando o salando pescado (1 de sal = 3 de víveres).
- **Expediciones**: mandar gente a pescar, raspar sal, cortar piedra o buscar cobre; vuelven con carga según cuántos fueron (máximo 3 afuera a la vez).
- **Piratas y forajidos** en cuatro guaridas: de vez en cuando salen a asaltar una caleta (el vigía avisa 45 minutos antes) y se les puede atacar en su guarida para quedarse con su escondite.
- **Oro**, escaso: se lava en las quebradas solo con bajamar, sale de restos de barcos y de los escondites de las guaridas. Hace falta para construir desde el nivel 4, paga mercenarios (1 oro = 2 guerreros) y compra víveres o materiales al mercader. Nadie te lo puede robar.
- **Guía** dentro del juego: tu siguiente paso, 11 metas, qué se puede hacer y la tabla de niveles de cada edificio (hasta el 10). Si te falta algo para una obra, el aviso dice cuánto y lleva a la expedición que lo trae, con la gente ya elegida.
- **Casa del Fogón**: el centro de la caleta. Ningún edificio puede pasar su nivel; marca la era (balsas, chalupas, lanchas a vela) y cuántas colonias se pueden tener (1 con Fogón 2, 2 con 5, 3 con 8).
- **Colonias**: nueve yacimientos en islas y tierra adentro (bosques, cantera, salares, cobre y un lavadero de oro), con cupos compartidos entre caletas. La colonia junta su recurso sola y las barcas traen la carga.
- **Madera y feria**: la madera hace barcas y el Fogón. Se tala, se trae de un bosque o se cambia en la feria, donde el recurso de tu caleta se paga mejor (10 dan 8; lo demás, 10 dan 5).
- **Temporadas de 4 meses** (tres al año): ranking; al cierre, las tres mejores caletas ganan un título y oro para la siguiente, y la costa vuelve a empezar. La primera termina el 1 de mayo de 2027.
- **Primeros pasos**: Nuna, la anciana del fogón, acompaña las primeras 9 metas. Cada meta da un premio, hay un regalo por volver cada día (racha de 7) y los niveles 2 y 3 se construyen en minutos.
- **Cofradías**: alianzas de hasta 8 caletas con chat propio, envío de recursos entre miembros y sin asaltos entre ellos. Su marca se ve en el mapa y duran de una temporada a otra.
- **Economía justa**: cada recurso vale según lo que cuesta juntarlo (el cobre el doble). La feria cobra comisión, tiene tope diario y no compra víveres. Los envíos de cofradía exigen 24 h de antigüedad y tienen un tope por día. Ir a buscar siempre rinde más que cambiar.
- **Sonido y celebraciones**: olas y fuego de fondo, efectos al construir, recoger y subir de nivel. Todo se genera en el navegador, sin archivos de audio. Se silencia con el botón de la barra.
- **Pantalla para celular**: barra de navegación abajo (o al costado en horizontal), paneles como hoja inferior y un consejo con lo más urgente.
- **Tres órdenes permanentes**: defender o esconder la carga según cuántos atacan, vender lo que sobra al mercader y reconstruir la muralla.
- **La crónica**: un relato armado con plantillas desde los eventos, con decisiones al final (vengarse, reforzar, revisar órdenes).
- **Prólogo** de la noche en que el mar se retira y elección de nombre.
- **Presencia en tiempo real** (opcional) con Colyseus: ves a los demás caminar.

Queda fuera por ahora: alianzas, mercado entre jugadores, eras, gobiernos, combate en tiempo real, pagos y app nativa.

## Cómo está armado

| Parte | Tecnología | Dónde corre |
| --- | --- | --- |
| `client/` | Phaser 3 + Vite + TypeScript, PWA | Vercel |
| `supabase/migrations/` | Postgres, Auth, RLS, pg_cron | Tu proyecto de Supabase |
| `server/` | Colyseus 0.16 (presencia) | Render, Fly.io, Railway o similar (no Vercel) |
| `shared/` | Mapa, marea y reglas comunes | Lo usan cliente, servidor y la semilla SQL |

**Toda la lógica del juego vive en la base de datos.** Los clientes solo leen lo suyo (RLS) y todo cambio pasa por funciones RPC (`build`, `train`, `attack`, `set_orders`, `collect_node`…) que validan con `auth.uid()`. Un «tick» cada 10 minutos (`world_tick`, con pg_cron) resuelve asaltos, regresos y órdenes de los jugadores ausentes.

Colyseus solo reparte posiciones de los personajes y rechaza movimientos imposibles. Si no lo despliegas, el juego funciona igual, pero cada jugador se ve solo.

## Puesta en marcha

Ninguna clave va en el código: todas se configuran en los paneles indicados abajo.

### 1. Supabase

Proyecto del prototipo: `https://khsvnnacnsxdhugnpvft.supabase.co` (ref `khsvnnacnsxdhugnpvft`).

1. **Base de datos.** En el panel de tu proyecto, abre **SQL Editor** y ejecuta, en orden, los archivos de `supabase/migrations/`:
   1. `20261213000001_pleamar_schema.sql` (tablas, reglas, RLS)
   2. `20261213000002_pleamar_seed.sql` (caletas y vetas)
   3. `20261213000003_pleamar_cron.sql` (activa pg_cron y programa el tick cada 10 minutos)
   4. `20261213000004_the_live_notifications.sql` (avisos por correo; ver «Correos» más abajo)
   5. `20261214000005_the_live_aldea.sql` (víveres, expediciones, guaridas y piratas)
   6. `20261214000006_the_live_oro.sql` (oro: escaso y útil)
   7. `20261215000007_the_live_colonias.sql` (Fogón, madera y barcas, colonias, trueque y temporadas)
   8. `20261216000008_the_live_primeros_pasos.sql` (obras rápidas al inicio, premios por metas, regalo diario)
   9. `20261217000009_the_live_cofradias.sql` (cofradías: chat, envíos, sin asaltos entre cofrades)
   10. `20261218000010_the_live_economia_justa.sql` (comerciar nunca rinde más que ir a buscar: feria por valor y con tope, mercader, límites de envíos)

   Si prefieres la CLI: `supabase link --project-ref khsvnnacnsxdhugnpvft` y luego `supabase db push`.
2. **Autenticación.** En **Authentication → Sign In / Providers**, deja activo **Email**. Para un grupo chico de amigos puedes desactivar **Confirm email** y así entran sin confirmar el correo.
3. **Entrar con Google.**
   1. En [Google Cloud Console](https://console.cloud.google.com/) crea (o elige) un proyecto. En **Google Auth Platform → Branding** completa el nombre de la app («The Live») y tu correo de soporte; en **Audience** déjalo en *External* y agrega como *test users* los correos de tus amigos mientras esté en pruebas.
   2. En **Google Auth Platform → Clients → Create client**, elige **Web application**. En **Authorized redirect URIs** pega `https://khsvnnacnsxdhugnpvft.supabase.co/auth/v1/callback`. Guarda: Google te muestra un **Client ID** y un **Client secret**.
   3. En Supabase, **Authentication → Sign In / Providers → Google**: actívalo y pega ahí el Client ID y el Client secret. Guarda.
4. **URL del sitio.** En **Authentication → URL Configuration**, pon la URL de Vercel en **Site URL** (y en **Redirect URLs**), para que los enlaces de confirmación lleven al juego.
5. **Claves.** En **Project Settings → API Keys** están la URL del proyecto y la **publishable key** (o la `anon` key en proyectos antiguos). Las dos son públicas por diseño: la seguridad está en RLS. **No uses la `service_role` / secret key** en ningún lado de este proyecto.

### Correos (avisos a los jugadores)

Funcionan igual que en CateringApp: la base de datos llama a la Edge Function `notify`, que envía por SMTP (Zoho). Avisa de la bienvenida, de una partida que viene hacia tu caleta y de un asalto recibido (con enlace a la crónica). Cada jugador puede apagarlos en «Mi puerto».

1. **Publicar la función.** Con la CLI: `supabase functions deploy notify --no-verify-jwt --project-ref khsvnnacnsxdhugnpvft`. O en el panel: **Edge Functions → Deploy a new function → Via Editor**, nómbrala `notify`, pega `supabase/functions/notify/index.ts` y desactiva **Verify JWT** (la función se protege con su propia clave compartida).
2. **Contraseña SMTP** (la misma de CateringApp), en uno de estos dos lugares, nunca en el repo:
   - **Edge Functions → Secrets**: agrega `SMTP_PASS`; o
   - **SQL Editor**: `select vault.create_secret('<contraseña>', 'smtp_pass');`
3. **Datos del correo.** En **SQL Editor**, con los mismos valores que tiene CateringApp en su `app_settings`:
   ```sql
   insert into public.app_settings (key, value) values
     ('notify_url', 'https://khsvnnacnsxdhugnpvft.supabase.co/functions/v1/notify'),
     ('site_url',   'https://<tu-url-de-vercel>'),
     ('smtp_user',  '<el mismo correo remitente de CateringApp>')
   on conflict (key) do update set value = excluded.value;
   ```
   `smtp_host` (smtp.zoho.com), `smtp_port` (465) y `mail_from_name` (The Live) ya vienen puestos; cámbialos igual si CateringApp usa otros.
4. **Probar.** En **SQL Editor**: `select public.notify_event('test', 'manual');` manda un correo de prueba a `smtp_user`. Si no llega, mira `select * from notification_log order by id desc;` (columna `error`) y los logs de la función.

### 2. Vercel

1. **Add New → Project** e importa este repositorio de GitHub. `vercel.json` ya indica cómo construirlo (no cambies el Root Directory).
2. En **Settings → Environment Variables** agrega:
   - `VITE_SUPABASE_URL` = `https://khsvnnacnsxdhugnpvft.supabase.co`
   - `VITE_SUPABASE_PUBLISHABLE_KEY` = la publishable key (o anon key)
   - `VITE_COLYSEUS_URL` = opcional, la URL `wss://…` del servidor Colyseus (paso 3)
3. Vuelve a desplegar después de cambiar variables: Vite las incorpora al construir.

### 3. Colyseus (opcional)

Vercel no mantiene conexiones WebSocket abiertas, así que el servidor de presencia necesita otro host. Con el `Dockerfile` de la raíz sirve cualquiera que acepte Docker (por ejemplo Render: **New → Web Service**, elige el repo, entorno Docker). En ese host configura:

- `SUPABASE_URL` y `SUPABASE_PUBLISHABLE_KEY` (las mismas de arriba)
- `PORT` si el host no lo define solo

Luego pon su URL como `VITE_COLYSEUS_URL` en Vercel (con `wss://`).

## Desarrollo local

```bash
npm install
cp client/.env.example client/.env.local   # y completa los valores
npm run dev            # cliente en http://localhost:5173
npm run dev:server     # Colyseus en ws://localhost:2567 (sin variables, modo desarrollo)
npm run typecheck
```

Si cambias el mapa en `shared/src/world.ts`, regenera la semilla con `npm run gen:seed`. Si cambias costos o reglas, cambia a la vez `shared/src/rules.ts` (lo que muestra el cliente) y las funciones SQL (lo que manda).

## Próximos pasos sugeridos

- Probar con 10 a 20 amigos durante dos o tres ciclos de marea y medir cuántos vuelven a leer la crónica.
- Avisos (correo o notificación) cuando hay una crónica con decisiones pendientes.
- Mercado entre jugadores y contratos.
- Eras, empezando por el paso de Piedra a Cobre.
- Que un modelo de IA redacte la crónica con más estilo a partir de los mismos eventos.
