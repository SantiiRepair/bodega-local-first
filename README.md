# Bodega local-first

Demo de la charla **«Local-First y CRDTs: aplicaciones que no se detienen cuando falla la red»** (Santiago Ramírez, DevFest GDG Caracas, 11 de diciembre de 2026).

Es el inventario de una bodega con dos cajas que **venden sin conexión** y, al reconectar, **juntan sus ventas sin perder ninguna**. Está hecha con [Yjs](https://yjs.dev), un CRDT. Hay tres productos: 10 harinas, 6 cafés y 1 pan de jamón.

![Dos cajas venden sin conexión y, al reconectar, juntan sus ventas: quedan 5 harinas y el pan de jamón en −1](video/bodega-local-first.gif)

[Ver el video en 1080p (MP4)](video/bodega-local-first.mp4)

## Pruébala en 2 minutos

Necesitas Node 20 o superior.

```bash
git clone https://github.com/SantiiRepair/bodega-local-first.git
cd bodega-local-first
npm install
npm run demo        # compila la app y levanta el servidor en http://localhost:1234
```

Abre las dos cajas:

- **Caja 1:** <http://localhost:1234/?caja=1>, en una ventana normal.
- **Caja 2:** <http://localhost:1234/?caja=2>, en una **ventana de incógnito** (o en otro navegador).

¿Por qué incógnito? Cada caja guarda sus datos en el navegador (IndexedDB). Dos pestañas de la misma ventana comparten esa base de datos y serían, en la práctica, la misma caja.

## El reto de la charla

1. En la Caja 1, pulsa **«Desconectar»**. Aparece «Sin conexión».
2. Vende en las dos cajas: unas harinas en cada una y **el pan de jamón en las dos** (solo hay uno).
3. Mira la franja amarilla: son las ventas que el servidor todavía no ha visto. Si recargas la Caja 1, siguen ahí.
4. Pulsa **«Conectar»**. Las ventas de las dos cajas se juntan sin perder ninguna, y el historial queda igual en ambas.
5. El pan de jamón queda en **−1**. El CRDT hizo su trabajo: no se perdió ninguna venta. Pero «no vender lo que no hay» es una regla dura, y un CRDT solo no la puede garantizar sin conexión. Para eso hay tres salidas: un árbitro (el servidor decide), reservas (cada caja recibe un cupo) o aceptar el riesgo.

Y el lunes, pon **tu** app en modo avión y anota qué se rompe. Esa es tu lista de deuda local-first.

### Con tu teléfono

El servidor escucha en toda la red local, así que un teléfono en el **mismo wifi** puede ser otra caja:

1. Busca la IP de tu computadora (`ipconfig` en Windows, `ip addr` en Linux, `ipconfig getifaddr en0` en macOS).
2. En el teléfono, abre `http://<tu-ip>:1234`. Si Windows pregunta si Node puede usar la red, acepta.
3. Pon el teléfono en modo avión, vende y vuelve a conectarlo.

En la red local la app se sirve por `http`, y ahí el navegador no activa el *service worker*: **no recargues la página mientras el teléfono está en modo avión**. Con HTTPS (por ejemplo, desplegada en Cloud Run) sí se puede recargar sin conexión.

## Qué hay en la pantalla

| Elemento | Qué es |
|---|---|
| **«En línea» / «Sin conexión» / «Buscando señal…»** | Estado de la sincronización. «Buscando señal…» significa que la app quiere conectarse y no puede (servidor caído o sin red). |
| **Botón «Desconectar» / «Conectar»** | Corta la sincronización de verdad (`provider.disconnect()`). Se recuerda al recargar. |
| **Franja amarilla «N cambios sin sincronizar»** | Movimientos de esta caja que el servidor todavía no ha visto. Sobrevive a la recarga. |
| **Stock** | Inventario inicial + suma de movimientos. En rojo cuando es negativo. |
| **Historial** | Últimos movimientos, iguales y en el mismo orden en todas las cajas después de sincronizar. Los pendientes llevan ⏳. |
| **«N cajas en línea»** (pie) | Cuántos dispositivos están conectados. |
| **«Reiniciar demo»** (pie) | Vuelve al inventario inicial en el servidor y en todas las cajas conectadas. |

## Cómo funciona

```
 Caja 1 (navegador)                 Servidor (Node)                Caja 2 (navegador)
 ┌───────────────────┐                ┌──────────────┐               ┌───────────────────┐
 │ UI                │                │ reenvía los  │               │ UI                │
 │  ↕                │   WebSocket    │ cambios y    │   WebSocket   │  ↕                │
 │ Y.Doc (Yjs)  ─────┼───────────────►│ guarda una   │◄──────────────┼───── Y.Doc (Yjs)  │
 │  ↕                │  (y-websocket) │ réplica en   │ (y-websocket) │  ↕                │
 │ IndexedDB         │                │ memoria      │               │ IndexedDB         │
 └───────────────────┘                └──────────────┘               └───────────────────┘
```

- **Lo local primero.** La app lee y escribe en el `Y.Doc`, que se guarda en IndexedDB (`y-indexeddb`). La red no está en el camino de ninguna venta.
- **El stock es un contador, no un número que se sobrescribe.** Cada venta o reposición es un movimiento `{ producto, delta: ±1, caja }` en un `Y.Array`, y el stock se calcula: inventario inicial + suma de movimientos. Es la idea de un PN-Counter. Si se guardara «quedan 7» y se sobrescribiera, al reconectar ganaría una caja y se perderían las ventas de la otra. El catálogo y el inventario inicial están en el código ([`src/modelo.js`](src/modelo.js)).
- **El servidor no es un árbitro.** [`server/server.js`](server/server.js) habla el protocolo de `y-websocket` con `y-protocols`. Reenvía cambios y guarda una réplica en memoria, pero no decide nada. Si se reinicia, las cajas le vuelven a mandar todo al reconectar.
- **«Reiniciar demo» empieza un documento nuevo.** Un CRDT no se puede vaciar: los cambios viejos volverían desde cualquier réplica. Por eso el nombre del documento lleva una *época* (`bodega-<época>`). Reiniciar cambia la época, y el servidor cierra las conexiones con el código 4401 para que cada caja borre su copia local y recargue. La época se guarda en `.epoca`, así que reiniciar el servidor **no** reinicia la demo.
- **Por qué el servidor es propio.** El servidor oficial separado (`@y/websocket-server` 0.1.5) pide `yjs` 14, que todavía es preliminar, mientras `y-websocket` 3.1 y `y-indexeddb` 9 usan `yjs` 13. Con un servidor propio sobre `y-protocols`, todo usa una sola copia de `yjs` 13.6.33. Las versiones están fijadas en `package.json`.
- **Recargar sin conexión.** Un *service worker* ([`public/sw.js`](public/sw.js)) guarda la app para que también recargue en modo avión. Usa la estrategia «primero la red»: con conexión, siempre sirve la última versión. Solo funciona en `localhost` o con HTTPS.

| Archivo | Qué es |
|---|---|
| [`src/modelo.js`](src/modelo.js) | Catálogo, movimientos y cálculo del stock |
| [`src/main.js`](src/main.js) | App: IndexedDB, sincronización, botón de conexión, cambios pendientes, reinicio |
| [`src/estilos.css`](src/estilos.css) | Estilos pensados para proyector y teléfono |
| [`server/server.js`](server/server.js) | Servidor de sync + archivos estáticos + API de época |
| [`public/sw.js`](public/sw.js) | Service worker |
| [`test/sync.test.js`](test/sync.test.js) | Prueba sin navegador: protocolo, convergencia, reinicio del servidor |
| [`test/demo.e2e.js`](test/demo.e2e.js) | Prueba en navegador real: los pasos de la demo, pantalla de proyector, teléfono en modo avión, reiniciar |
| [`Dockerfile`](Dockerfile) | Imagen para Cloud Run |

## Pruebas

```bash
npm run verificar    # compila + prueba sin navegador + prueba en navegador real
```

La prueba en navegador usa Chrome o Edge **ya instalados** (con `playwright-core`; no descarga navegadores). Para forzar uno: `NAVEGADOR=chrome` o `NAVEGADOR=msedge`. Para verla correr: `VER=1`. Deja capturas en `test/capturas/`. Usa otro puerto y otra época, así que no toca el estado de tu demo.

GitHub Actions corre estas pruebas y, además, construye la imagen de Docker y comprueba que el contenedor arranca ([`.github/workflows/verificar.yml`](.github/workflows/verificar.yml)).

## Desplegarla en Cloud Run

La app y el servidor de sync van en un solo contenedor. Con un proyecto de Google Cloud con facturación activa y `gcloud`:

```bash
gcloud run deploy bodega-local-first \
  --source . \
  --region us-east1 \
  --allow-unauthenticated \
  --max-instances 1 \
  --concurrency 1000 \
  --timeout 3600
```

- **`--max-instances 1`:** el servidor guarda los documentos en memoria. Con dos instancias, los teléfonos conectados a instancias distintas no se verían entre sí. Para más instancias, tendrían que compartir los cambios entre ellas (por ejemplo, con Redis).
- **`--concurrency 1000`:** cada WebSocket abierto ocupa la instancia. El valor por defecto es 80.
- **`--timeout 3600`:** Cloud Run corta las conexiones al llegar al timeout (5 min por defecto, 60 como máximo). `y-websocket` reconecta solo.
- **Época fija:** el `Dockerfile` define `EPOCA=playground`. Así «Reiniciar demo» no aparece (cualquiera podría borrarle la demo a los demás), y si la instancia se reinicia, los teléfonos le devuelven sus datos al reconectar.
- **Límites:** el servidor rechaza mensajes de más de 256 KB y no guarda más de 50 documentos.
- **Costo:** una instancia con WebSockets abiertos se factura como activa. Bórrala cuando termines: `gcloud run services delete bodega-local-first --region us-east1`.

Para la charla no la desplegamos. La imagen se construye y se prueba en GitHub Actions, pero no la hemos corrido en Cloud Run.

## El video

Sale de la app real, no de una maqueta. [`video/capturar.js`](video/capturar.js) recorre el reto con Playwright y captura cada estado de las dos cajas. Después, [`video/componer.py`](video/componer.py) arma el MP4 y el GIF con Pillow y ffmpeg. Para regenerarlo:

```bash
npm run build
node video/capturar.js /tmp/bodega-video
pip install pillow
python video/componer.py /tmp/bodega-video <carpeta_con_las_fuentes> video
```

Necesita ffmpeg y las fuentes Google Sans y Google Sans Code, de [Google Fonts](https://fonts.google.com).

## Licencia

[MIT](LICENSE).
