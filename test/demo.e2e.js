// Ensayo automático de la demo en un navegador real (Chrome o Edge instalados; no descarga nada).
// Recorre los 7 pasos del guion del Bloque 4 con dos cajas aisladas, como dos perfiles distintos,
// y después prueba el playground en un teléfono simulado, incluida la recarga en modo avión.
//
// Uso:  npm run build && node test/demo.e2e.js
//       NAVEGADOR=msedge node test/demo.e2e.js   (forzar navegador)
//       VER=1 node test/demo.e2e.js              (ver el navegador mientras corre)
// Capturas en test/capturas/ (no se suben al repo).

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, devices } from 'playwright-core'
import { arrancarServidor, esperar, paso } from './utilidades.js'

const PUERTO = 4460
const BASE = `http://localhost:${PUERTO}`
const carpetaCapturas = path.join(path.dirname(fileURLToPath(import.meta.url)), 'capturas')
fs.mkdirSync(carpetaCapturas, { recursive: true })

const archivoEpoca = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'demo-epoca-')), '.epoca')
const servidor = await arrancarServidor({ puerto: PUERTO, archivoEpoca })

async function lanzarNavegador () {
  const canales = process.env.NAVEGADOR ? [process.env.NAVEGADOR] : ['chrome', 'msedge']
  for (const channel of canales) {
    try {
      const navegador = await chromium.launch({ channel, headless: !process.env.VER })
      console.log(`Navegador: ${channel} ${navegador.version()}\n`)
      return navegador
    } catch {}
  }
  throw new Error('No encontré Chrome ni Edge instalados.')
}

const navegador = await lanzarNavegador()

// --- Ayudantes ----------------------------------------------------------------------------

const texto = (pagina, selector) => pagina.locator(selector).first().textContent({ timeout: 1000 })
const esperarTexto = (pagina, selector, valor, nombre) =>
  esperar(async () => (await texto(pagina, selector))?.trim() === valor, `${nombre}: ${selector} = "${valor}"`)
const esperarStock = (pagina, producto, valor, nombre) => esperarTexto(pagina, `[data-stock="${producto}"]`, valor, nombre)
const clic = (pagina, accion, producto) => pagina.click(`button[data-accion="${accion}"][data-producto="${producto}"]`)
const capturar = (pagina, nombre) => pagina.screenshot({ path: path.join(carpetaCapturas, `${nombre}.png`) })

async function abrirCaja (numero, viewport = { width: 960, height: 1000 }) {
  const contexto = await navegador.newContext({ viewport })
  const pagina = await contexto.newPage()
  pagina.on('pageerror', error => console.error(`  [Caja ${numero}] error en la página:`, error.message))
  await pagina.goto(`${BASE}/?caja=${numero}`)
  return { contexto, pagina, nombre: `Caja ${numero}` }
}

try {
  const c1 = await abrirCaja(1)
  const c2 = await abrirCaja(2)
  for (const c of [c1, c2]) await esperarTexto(c.pagina, '#estado', 'En línea', c.nombre)

  await paso('1. En línea: vendo en la Caja 1 y aparece en la Caja 2', async () => {
    await clic(c1.pagina, 'vender', 'harina')
    await esperarStock(c2.pagina, 'harina', '9', 'Caja 2')
    await capturar(c1.pagina, '1-en-linea-caja-1')
  })

  await paso('2. Se va la señal: "Desconectar" en las dos', async () => {
    for (const c of [c1, c2]) {
      await c.pagina.click('#conexion')
      await esperarTexto(c.pagina, '#estado', 'Sin conexión', c.nombre)
      await esperarTexto(c.pagina, '#conexion', 'Conectar', c.nombre)
    }
  })

  await paso('3. Sin conexión: cada caja vende sola y cuenta sus cambios pendientes', async () => {
    await clic(c1.pagina, 'vender', 'harina')
    await clic(c1.pagina, 'vender', 'harina')
    await clic(c1.pagina, 'reponer', 'cafe')
    await clic(c2.pagina, 'vender', 'harina')
    await clic(c2.pagina, 'vender', 'harina')
    await esperarStock(c1.pagina, 'harina', '7', 'Caja 1')
    await esperarStock(c2.pagina, 'harina', '7', 'Caja 2')
    await esperarStock(c1.pagina, 'cafe', '7', 'Caja 1')
    await esperarStock(c2.pagina, 'cafe', '6', 'Caja 2 (no ve la reposición de la Caja 1)')
    await esperarTexto(c1.pagina, '#pendientes', '3 cambios sin sincronizar', 'Caja 1')
    await esperarTexto(c2.pagina, '#pendientes', '2 cambios sin sincronizar', 'Caja 2')
    await capturar(c1.pagina, '3-sin-conexion-caja-1')
    await capturar(c2.pagina, '3-sin-conexion-caja-2')
  })

  await paso('4. Recargo la Caja 2 sin conexión: todo sigue ahí', async () => {
    await c2.pagina.reload()
    await esperarTexto(c2.pagina, '#estado', 'Sin conexión', 'Caja 2 tras recargar')
    await esperarStock(c2.pagina, 'harina', '7', 'Caja 2 tras recargar')
    await esperarTexto(c2.pagina, '#pendientes', '2 cambios sin sincronizar', 'Caja 2 tras recargar')
  })

  await paso('5. Las dos cajas venden el último pan de jamón', async () => {
    await clic(c1.pagina, 'vender', 'pan-de-jamon')
    await clic(c2.pagina, 'vender', 'pan-de-jamon')
    await esperarStock(c1.pagina, 'pan-de-jamon', '0', 'Caja 1')
    await esperarStock(c2.pagina, 'pan-de-jamon', '0', 'Caja 2')
  })

  await paso('6. Vuelve la señal: "Conectar" → 5 harinas, 7 cafés y pan de jamón en −1', async () => {
    for (const c of [c1, c2]) await c.pagina.click('#conexion')
    for (const c of [c1, c2]) {
      await esperarStock(c.pagina, 'harina', '5', c.nombre)
      await esperarStock(c.pagina, 'cafe', '7', c.nombre)
      await esperarStock(c.pagina, 'pan-de-jamon', '−1', c.nombre)
      await esperarTexto(c.pagina, '#pendientes', 'Todo sincronizado', c.nombre)
      await esperarTexto(c.pagina, '#estado', 'En línea', c.nombre)
      await esperarTexto(c.pagina, '#presencia', '· 2 cajas en línea', c.nombre)
    }
    await capturar(c1.pagina, '6-reconectadas-caja-1')
    await capturar(c2.pagina, '6-reconectadas-caja-2')
  })

  await paso('Proyector de 1366 px: cada ventana a 683 px de ancho', async () => {
    await c2.pagina.setViewportSize({ width: 683, height: 740 })
    await capturar(c2.pagina, '6-reconectadas-caja-2-683px')
    await c2.pagina.setViewportSize({ width: 960, height: 1000 })
  })

  await paso('Playground: un teléfono entra, vende y recarga en modo avión', async () => {
    const contexto = await navegador.newContext({ ...devices['Pixel 7'] })
    const telefono = await contexto.newPage()
    await telefono.goto(BASE)
    await esperarTexto(telefono, '#estado', 'En línea', 'Teléfono')
    await esperarStock(telefono, 'pan-de-jamon', '−1', 'Teléfono')
    // El service worker guarda la app para poder abrirla sin red.
    await esperar(() => telefono.evaluate(async () =>
      navigator.serviceWorker.controller !== null && (await (await caches.open('bodega-v1')).keys()).length >= 3
    ), 'service worker activo y app guardada')

    await contexto.setOffline(true)
    await telefono.reload()
    await esperarStock(telefono, 'harina', '5', 'Teléfono recargado en modo avión')
    await clic(telefono, 'vender', 'harina')
    await esperarStock(telefono, 'harina', '4', 'Teléfono en modo avión')
    await esperarTexto(telefono, '#pendientes', '1 cambio sin sincronizar', 'Teléfono en modo avión')
    await capturar(telefono, 'playground-telefono-modo-avion')

    await contexto.setOffline(false)
    await esperarTexto(telefono, '#pendientes', 'Todo sincronizado', 'Teléfono al volver la red')
    await esperarStock(c1.pagina, 'harina', '4', 'Caja 1 recibe la venta del teléfono')
    await contexto.close()
  })

  await paso('Reiniciar demo: las dos cajas vuelven al inventario inicial', async () => {
    c1.pagina.once('dialog', dialogo => dialogo.accept())
    await c1.pagina.click('#reiniciar')
    for (const c of [c1, c2]) {
      await esperarStock(c.pagina, 'harina', '10', c.nombre)
      await esperarStock(c.pagina, 'pan-de-jamon', '1', c.nombre)
      await esperarTexto(c.pagina, '#estado', 'En línea', c.nombre)
    }
    await capturar(c1.pagina, '0-inicio-caja-1')
  })

  console.log(`\nDemo verificada de punta a punta. Capturas en ${carpetaCapturas}`)
} finally {
  await navegador.close()
  await servidor.detener()
}
