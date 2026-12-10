// Captura los estados reales de la demo para el video del README.
//
// Recorre el reto con dos cajas aisladas (como dos perfiles de navegador) y, después de cada clic,
// guarda una captura de las dos cajas y dónde estaba el botón. componer.py arma el video con eso.
//
// Uso (desde la raíz del repo):  npm run build && node video/capturar.js <carpeta_salida>

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright-core'
import { arrancarServidor, esperar } from '../test/utilidades.js'

const SALIDA = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'bodega-video'))
const PUERTO = 4470
const VISTA = { width: 560, height: 600 } // en px CSS; se captura al doble para que se vea nítido
fs.mkdirSync(SALIDA, { recursive: true })

const archivoEpoca = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'video-epoca-')), '.epoca')
const servidor = await arrancarServidor({ puerto: PUERTO, archivoEpoca })

let navegador
for (const channel of process.env.NAVEGADOR ? [process.env.NAVEGADOR] : ['chrome', 'msedge']) {
  try { navegador = await chromium.launch({ channel }); break } catch {}
}
if (!navegador) throw new Error('No encontré Chrome ni Edge instalados.')

const texto = (p, sel) => p.locator(sel).first().textContent({ timeout: 1000 }).then(t => t?.trim())
const esperarTexto = (p, sel, valor) => esperar(async () => (await texto(p, sel)) === valor, `${sel} = "${valor}"`)
const BOTON = (accion, producto) => `button[data-accion="${accion}"][data-producto="${producto}"]`

async function abrirCaja (numero) {
  const contexto = await navegador.newContext({ viewport: VISTA, deviceScaleFactor: 2 })
  const pagina = await contexto.newPage()
  await pagina.goto(`http://localhost:${PUERTO}/?caja=${numero}`)
  await esperarTexto(pagina, '#estado', 'En línea')
  // "Reiniciar demo" no es parte de la historia del video: se oculta para que el pie quede en una línea.
  await pagina.addStyleTag({ content: '#reiniciar { display: none !important }' })
  return pagina
}

const cajas = [await abrirCaja(1), await abrirCaja(2)]
const pasos = []

async function caja (pagina) {
  const rect = async sel => {
    const r = await pagina.locator(sel).first().boundingBox()
    return r && [r.x, r.y, r.width, r.height]
  }
  return { pan: await rect('[data-producto="pan-de-jamon"]:not(button)') }
}

/** Hace un clic (o nada) en una caja, espera el resultado y captura las dos cajas. */
async function paso (id, numero, selector, ...condiciones) {
  let boton = null
  if (selector) {
    const pagina = cajas[numero - 1]
    const r = await pagina.locator(selector).first().boundingBox()
    boton = [r.x, r.y, r.width, r.height]
    await pagina.click(selector)
  }
  for (const [n, sel, valor] of condiciones) await esperarTexto(cajas[n - 1], sel, valor)
  const capturas = []
  for (const [i, pagina] of cajas.entries()) {
    const archivo = `${String(pasos.length).padStart(2, '0')}-${id}-caja-${i + 1}.png`
    await pagina.screenshot({ path: path.join(SALIDA, archivo), animations: 'disabled' })
    capturas.push(archivo)
  }
  pasos.push({ id, caja: numero, boton, capturas, filas: [await caja(cajas[0]), await caja(cajas[1])] })
  console.log(`✓ ${id}`)
}

try {
  await paso('inicio', null, null, [1, '[data-stock="harina"]', '10'], [2, '[data-stock="harina"]', '10'])
  // Escena 1: en línea, lo que vende una caja lo ve la otra
  await paso('vende-en-linea', 1, BOTON('vender', 'harina'), [2, '[data-stock="harina"]', '9'])
  // Escena 2: se va la señal
  await paso('desconecta-1', 1, '#conexion', [1, '#estado', 'Sin conexión'])
  await paso('desconecta-2', 2, '#conexion', [2, '#estado', 'Sin conexión'])
  // Escena 3: cada caja sigue vendiendo
  await paso('harina-1a', 1, BOTON('vender', 'harina'), [1, '[data-stock="harina"]', '8'])
  await paso('harina-2a', 2, BOTON('vender', 'harina'), [2, '[data-stock="harina"]', '8'])
  await paso('harina-1b', 1, BOTON('vender', 'harina'), [1, '[data-stock="harina"]', '7'])
  await paso('harina-2b', 2, BOTON('vender', 'harina'), [2, '[data-stock="harina"]', '7'])
  await paso('pan-1', 1, BOTON('vender', 'pan-de-jamon'), [1, '[data-stock="pan-de-jamon"]', '0'])
  await paso('pan-2', 2, BOTON('vender', 'pan-de-jamon'), [2, '[data-stock="pan-de-jamon"]', '0'])
  // Escena 4: vuelve la señal
  await paso('conecta-1', 1, '#conexion', [1, '#estado', 'En línea'], [1, '#pendientes', 'Todo sincronizado'])
  await paso('conecta-2', 2, '#conexion',
    [1, '[data-stock="harina"]', '5'], [2, '[data-stock="harina"]', '5'],
    [1, '[data-stock="pan-de-jamon"]', '−1'], [2, '[data-stock="pan-de-jamon"]', '−1'],
    [2, '#pendientes', 'Todo sincronizado'], [1, '#presencia', '· 2 cajas en línea'], [2, '#presencia', '· 2 cajas en línea'])

  fs.writeFileSync(path.join(SALIDA, 'pasos.json'), JSON.stringify({ vista: VISTA, escala: 2, pasos }, null, 2))
  console.log(`\nCapturas y pasos.json en ${SALIDA}`)
} finally {
  await navegador.close()
  await servidor.detener()
}
