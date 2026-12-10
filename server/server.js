// Servidor de la demo: sirve la app (dist/) y sincroniza los documentos Yjs por WebSocket.
//
// El servidor es solo un punto de encuentro: guarda en memoria una réplica más de cada
// documento y reenvía los cambios. La verdad vive en cada caja (IndexedDB); si el servidor
// se reinicia, las cajas le vuelven a mandar todo al reconectar.
//
// Variables de entorno:
//   PORT           puerto (por defecto 1234; Cloud Run define el suyo)
//   EPOCA          fija la época de la demo y desactiva "Reiniciar demo" (Cloud Run)
//   EPOCA_ARCHIVO  dónde se guarda la época local (por defecto demo/.epoca)

import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'
import { WebSocketServer } from 'ws'
import * as Y from 'yjs'
import * as syncProtocol from 'y-protocols/sync'
import * as awarenessProtocol from 'y-protocols/awareness'
import * as encoding from 'lib0/encoding'
import * as decoding from 'lib0/decoding'

const raiz = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const carpetaDist = path.join(raiz, 'dist')
const PUERTO = Number(process.env.PORT) || 1234

// Límites para el playground público: nadie debería poder llenar la memoria de la instancia.
const MAX_DOCUMENTOS = 50
const MAX_MENSAJE = 256 * 1024
const NOMBRE_VALIDO = /^[a-z0-9-]{1,60}$/

// Código de cierre en el rango 4400-4499: y-websocket no reintenta y emite 'closed'.
const CIERRE_EPOCA_VIEJA = 4401
const CIERRE_LIMITE = 4429

// ---------------------------------------------------------------------------
// Época: cambia solo al pulsar "Reiniciar demo". Las cajas usan `${sala}-${epoca}` como
// nombre del documento, así que una época nueva es un inventario nuevo en todas partes.
// (Un CRDT no se puede "vaciar": los cambios viejos volverían desde cualquier réplica.
// Reiniciar es empezar otro documento.)

const epocaFija = process.env.EPOCA || null
const archivoEpoca = process.env.EPOCA_ARCHIVO || path.join(raiz, '.epoca')
const reinicioPermitido = epocaFija === null

const nuevaEpoca = () => randomBytes(4).toString('hex')

function leerEpoca () {
  if (epocaFija) return epocaFija
  try {
    const guardada = fs.readFileSync(archivoEpoca, 'utf8').trim()
    if (NOMBRE_VALIDO.test(guardada)) return guardada
  } catch {}
  const epoca = nuevaEpoca()
  fs.writeFileSync(archivoEpoca, epoca)
  return epoca
}

let epoca = leerEpoca()

// ---------------------------------------------------------------------------
// Documentos compartidos (mismo protocolo que el servidor oficial de y-websocket).

const mensajeSync = 0
const mensajeAwareness = 1

/** @type {Map<string, DocumentoCompartido>} */
const documentos = new Map()

class DocumentoCompartido extends Y.Doc {
  constructor (nombre) {
    super({ gc: true })
    this.nombre = nombre
    /** @type {Map<import('ws').WebSocket, Set<number>>} conexión → clientIDs de awareness */
    this.conexiones = new Map()
    this.awareness = new awarenessProtocol.Awareness(this)
    this.awareness.setLocalState(null)

    this.awareness.on('update', ({ added, updated, removed }, conexion) => {
      const cambiados = added.concat(updated, removed)
      const ids = this.conexiones.get(conexion)
      if (ids) {
        added.forEach(id => ids.add(id))
        removed.forEach(id => ids.delete(id))
      }
      const encoder = encoding.createEncoder()
      encoding.writeVarUint(encoder, mensajeAwareness)
      encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(this.awareness, cambiados))
      this.difundir(encoding.toUint8Array(encoder))
    })

    this.on('update', update => {
      const encoder = encoding.createEncoder()
      encoding.writeVarUint(encoder, mensajeSync)
      syncProtocol.writeUpdate(encoder, update)
      this.difundir(encoding.toUint8Array(encoder))
    })
  }

  difundir (mensaje) {
    for (const conexion of this.conexiones.keys()) enviar(this, conexion, mensaje)
  }
}

function enviar (doc, conexion, mensaje) {
  if (conexion.readyState !== conexion.OPEN) {
    cerrarConexion(doc, conexion)
    return
  }
  conexion.send(mensaje, error => { if (error) cerrarConexion(doc, conexion) })
}

function cerrarConexion (doc, conexion) {
  const ids = doc.conexiones.get(conexion)
  if (ids) {
    doc.conexiones.delete(conexion)
    awarenessProtocol.removeAwarenessStates(doc.awareness, Array.from(ids), null)
  }
  conexion.terminate()
}

function alRecibir (doc, conexion, mensaje) {
  try {
    const encoder = encoding.createEncoder()
    const decoder = decoding.createDecoder(mensaje)
    switch (decoding.readVarUint(decoder)) {
      case mensajeSync:
        encoding.writeVarUint(encoder, mensajeSync)
        syncProtocol.readSyncMessage(decoder, encoder, doc, conexion)
        if (encoding.length(encoder) > 1) enviar(doc, conexion, encoding.toUint8Array(encoder))
        break
      case mensajeAwareness:
        awarenessProtocol.applyAwarenessUpdate(doc.awareness, decoding.readVarUint8Array(decoder), conexion)
        break
    }
  } catch (error) {
    console.error(`[sync] mensaje inválido en ${doc.nombre}:`, error.message)
  }
}

function conectar (conexion, nombreDoc) {
  let doc = documentos.get(nombreDoc)
  if (!doc) {
    doc = new DocumentoCompartido(nombreDoc)
    documentos.set(nombreDoc, doc)
  }
  doc.conexiones.set(conexion, new Set())

  conexion.binaryType = 'arraybuffer'
  conexion.on('message', datos => alRecibir(doc, conexion, new Uint8Array(datos)))
  conexion.on('close', () => cerrarConexion(doc, conexion))
  conexion.on('error', () => cerrarConexion(doc, conexion))

  // Detecta conexiones muertas (teléfonos que se fueron sin cerrar).
  let vivo = true
  conexion.on('pong', () => { vivo = true })
  const latido = setInterval(() => {
    if (!vivo) { clearInterval(latido); cerrarConexion(doc, conexion); return }
    vivo = false
    try { conexion.ping() } catch { clearInterval(latido); cerrarConexion(doc, conexion) }
  }, 30_000)
  conexion.on('close', () => clearInterval(latido))

  // Paso 1 de la sincronización: "esto es lo que tengo; mándame lo que me falta".
  const encoder = encoding.createEncoder()
  encoding.writeVarUint(encoder, mensajeSync)
  syncProtocol.writeSyncStep1(encoder, doc)
  enviar(doc, conexion, encoding.toUint8Array(encoder))

  const estados = doc.awareness.getStates()
  if (estados.size > 0) {
    const encoderAwareness = encoding.createEncoder()
    encoding.writeVarUint(encoderAwareness, mensajeAwareness)
    encoding.writeVarUint8Array(encoderAwareness, awarenessProtocol.encodeAwarenessUpdate(doc.awareness, Array.from(estados.keys())))
    enviar(doc, conexion, encoding.toUint8Array(encoderAwareness))
  }
}

function reiniciar () {
  epoca = nuevaEpoca()
  fs.writeFileSync(archivoEpoca, epoca)
  for (const doc of documentos.values()) {
    const conexiones = Array.from(doc.conexiones.keys())
    doc.conexiones.clear()
    for (const conexion of conexiones) conexion.close(CIERRE_EPOCA_VIEJA, epoca)
    doc.destroy()
  }
  documentos.clear()
  console.log(`[demo] reiniciada · época ${epoca}`)
}

// ---------------------------------------------------------------------------
// HTTP: API mínima + archivos estáticos de dist/.

const tipos = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json'
}

function responderJson (res, estado, cuerpo) {
  res.writeHead(estado, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(cuerpo))
}

function servirArchivo (req, res) {
  const { pathname } = new URL(req.url, 'http://x')
  let archivo = path.normalize(path.join(carpetaDist, decodeURIComponent(pathname)))
  if (!archivo.startsWith(carpetaDist)) { res.writeHead(403).end(); return }
  if (!fs.existsSync(archivo) || fs.statSync(archivo).isDirectory()) archivo = path.join(carpetaDist, 'index.html')
  if (!fs.existsSync(archivo)) {
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Falta compilar la app: corre "npm run demo" (o "npm run build" y después "npm start").')
    return
  }
  const inmutable = pathname.startsWith('/assets/')
  res.writeHead(200, {
    'Content-Type': tipos[path.extname(archivo)] || 'application/octet-stream',
    'Cache-Control': inmutable ? 'public, max-age=31536000, immutable' : 'no-cache'
  })
  fs.createReadStream(archivo).pipe(res)
}

const servidor = http.createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://x')
  if (pathname === '/api/estado' && req.method === 'GET') {
    responderJson(res, 200, { epoca, reinicioPermitido })
  } else if (pathname === '/api/reiniciar' && req.method === 'POST') {
    if (!reinicioPermitido) { responderJson(res, 403, { error: 'Reinicio desactivado en este servidor' }); return }
    reiniciar()
    responderJson(res, 200, { epoca })
  } else if (req.method === 'GET' || req.method === 'HEAD') {
    servirArchivo(req, res)
  } else {
    res.writeHead(405).end()
  }
})

const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MENSAJE })

servidor.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://x')
  const [, prefijo, nombreDoc] = url.pathname.split('/')
  if (prefijo !== 'sync' || !NOMBRE_VALIDO.test(nombreDoc || '')) { socket.destroy(); return }

  wss.handleUpgrade(req, socket, head, conexion => {
    // Una caja con una época vieja se enteró tarde de un reinicio: le decimos cuál es la nueva.
    if (url.searchParams.get('epoca') !== epoca || !nombreDoc.endsWith(`-${epoca}`)) {
      conexion.close(CIERRE_EPOCA_VIEJA, epoca)
      return
    }
    if (!documentos.has(nombreDoc) && documentos.size >= MAX_DOCUMENTOS) {
      conexion.close(CIERRE_LIMITE, 'Demasiadas salas abiertas')
      return
    }
    conectar(conexion, nombreDoc)
  })
})

servidor.listen(PUERTO, () => {
  console.log(`[demo] época ${epoca}${reinicioPermitido ? '' : ' (fija; reinicio desactivado)'}`)
  console.log(`[demo] Caja 1 → http://localhost:${PUERTO}/?caja=1`)
  console.log(`[demo] Caja 2 → http://localhost:${PUERTO}/?caja=2`)
})

for (const senal of ['SIGINT', 'SIGTERM']) {
  process.on(senal, () => {
    for (const cliente of wss.clients) cliente.terminate()
    servidor.close(() => process.exit(0))
    setTimeout(() => process.exit(0), 1000).unref()
  })
}
