// Prueba sin navegador: servidor de sync + modelo, con la misma secuencia que la demo en vivo.
// Uso: node test/sync.test.js

import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as Y from 'yjs'
import { WebsocketProvider } from 'y-websocket'
import WebSocket from 'ws'
import { registrarMovimiento, calcularStock, movimientosDe } from '../src/modelo.js'
import { arrancarServidor, esperar, paso } from './utilidades.js'

const PUERTO = 4455
const archivoEpoca = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'demo-epoca-')), '.epoca')
let servidor = await arrancarServidor({ puerto: PUERTO, archivoEpoca })

try {
  const { epoca } = await (await fetch(`http://localhost:${PUERTO}/api/estado`)).json()
  const nombreDoc = `bodega-${epoca}`

  const abrirCaja = nombre => {
    const doc = new Y.Doc()
    const proveedor = new WebsocketProvider(`ws://localhost:${PUERTO}/sync`, nombreDoc, doc, {
      WebSocketPolyfill: WebSocket, disableBc: true, params: { epoca }
    })
    const cerrar = () => { proveedor.destroy(); doc.destroy() } // doc.destroy() apaga el awareness
    return { nombre, doc, proveedor, cerrar, stock: () => calcularStock(doc) }
  }
  const vender = (caja, producto) => registrarMovimiento(caja.doc, { producto, delta: -1, caja: caja.nombre })
  const reponer = (caja, producto) => registrarMovimiento(caja.doc, { producto, delta: 1, caja: caja.nombre })

  const caja1 = abrirCaja('Caja 1')
  const caja2 = abrirCaja('Caja 2')
  await esperar(() => caja1.proveedor.synced && caja2.proveedor.synced, 'las dos cajas sincronizan')

  await paso('1. En línea: lo que vende la Caja 1 aparece en la Caja 2', async () => {
    vender(caja1, 'harina')
    await esperar(() => caja2.stock().harina === 9, 'Caja 2 ve harina = 9')
  })

  await paso('2. Desconectar las dos cajas', async () => {
    caja1.proveedor.disconnect()
    caja2.proveedor.disconnect()
    await esperar(() => !caja1.proveedor.wsconnected && !caja2.proveedor.wsconnected, 'ambas desconectadas')
  })

  await paso('3. Sin conexión: cada caja vende por su cuenta y no ve a la otra', async () => {
    vender(caja1, 'harina'); vender(caja1, 'harina'); reponer(caja1, 'cafe')
    vender(caja2, 'harina'); vender(caja2, 'harina')
    await new Promise(r => setTimeout(r, 300))
    assert.equal(caja1.stock().harina, 7)
    assert.equal(caja2.stock().harina, 7)
    assert.equal(caja2.stock().cafe, 6, 'la reposición de la Caja 1 no debe llegar a la Caja 2')
  })

  await paso('5. Las dos venden el último pan de jamón', async () => {
    vender(caja1, 'pan-de-jamon')
    vender(caja2, 'pan-de-jamon')
    assert.equal(caja1.stock()['pan-de-jamon'], 0)
    assert.equal(caja2.stock()['pan-de-jamon'], 0)
  })

  await paso('6. Reconectar: no se pierde ninguna venta y el pan de jamón queda en −1', async () => {
    caja1.proveedor.connect()
    caja2.proveedor.connect()
    const esperado = { harina: 5, cafe: 7, 'pan-de-jamon': -1 }
    await esperar(() => JSON.stringify(caja1.stock()) === JSON.stringify(esperado) &&
      JSON.stringify(caja2.stock()) === JSON.stringify(esperado), 'ambas cajas convergen a 5 / 7 / −1')
    assert.deepEqual(movimientosDe(caja1.doc).toJSON(), movimientosDe(caja2.doc).toJSON(), 'mismo historial y mismo orden')
  })

  await paso('Extra: si el servidor se reinicia, las cajas le devuelven todo', async () => {
    await servidor.detener()
    servidor = await arrancarServidor({ puerto: PUERTO, archivoEpoca })
    const estado = await (await fetch(`http://localhost:${PUERTO}/api/estado`)).json()
    assert.equal(estado.epoca, epoca, 'la época sobrevive al reinicio del servidor')
    await esperar(() => caja1.proveedor.synced && caja2.proveedor.synced, 'las cajas reconectan solas')
    const caja3 = abrirCaja('Caja 3')
    await esperar(() => caja3.stock()['pan-de-jamon'] === -1 && caja3.stock().harina === 5, 'una caja nueva recibe el inventario completo')
    caja3.cerrar()
  })

  await paso('Extra: "Reiniciar demo" avisa a las cajas con la época nueva', async () => {
    const avisos = []
    for (const caja of [caja1, caja2]) caja.proveedor.on('closed', evento => avisos.push(evento))
    const { epoca: nueva } = await (await fetch(`http://localhost:${PUERTO}/api/reiniciar`, { method: 'POST' })).json()
    assert.notEqual(nueva, epoca)
    await esperar(() => avisos.length === 2, 'las dos cajas reciben el cierre 4401')
    for (const aviso of avisos) assert.deepEqual(aviso, { code: 4401, reason: nueva })
  })

  caja1.cerrar()
  caja2.cerrar()
  console.log('\nTodo bien: el servidor y el modelo se comportan como en el guion.')
} finally {
  await servidor.detener()
}
