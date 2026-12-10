// App de la demo: una caja de la bodega.
//
// Local-first: todo se lee y se escribe en el documento Yjs local, que se guarda en IndexedDB.
// La red (y-websocket) solo sincroniza en segundo plano; sin ella, la caja sigue vendiendo.

import * as Y from 'yjs'
import { WebsocketProvider } from 'y-websocket'
import { IndexeddbPersistence } from 'y-indexeddb'
import { PRODUCTOS, movimientosDe, registrarMovimiento, calcularStock, describir, formatearStock } from './modelo.js'
import './estilos.css'

const CIERRE_EPOCA_VIEJA = 4401 // el servidor avisa que alguien pulsó "Reiniciar demo"
const HISTORIAL_VISIBLE = 6
const CACHE_APP = 'bodega-v1' // mismo nombre que en public/sw.js

// --- Quién soy: sala y caja ------------------------------------------------------------

const parametros = new URLSearchParams(location.search)
const sala = (parametros.get('sala') || 'bodega').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 30) || 'bodega'
const clave = nombre => `demo:${sala}:${nombre}`
const caja = nombrarCaja(parametros.get('caja'))

function nombrarCaja (valor) {
  const limpio = (valor || '').replace(/[^\p{L}\p{N} ]/gu, '').trim().slice(0, 12)
  if (limpio) return `Caja ${limpio}`
  // Playground (teléfonos): cada dispositivo recibe un número de caja y lo conserva.
  let guardada = localStorage.getItem('demo:caja')
  if (!guardada) {
    guardada = `Caja ${10 + Math.floor(Math.random() * 990)}`
    localStorage.setItem('demo:caja', guardada)
  }
  return guardada
}

// --- Arranque -------------------------------------------------------------------------

async function consultarServidor () {
  try {
    const respuesta = await fetch('/api/estado', { cache: 'no-store', signal: AbortSignal.timeout(2000) })
    return respuesta.ok ? await respuesta.json() : null
  } catch {
    return null
  }
}

function borrarBaseDeDatos (nombre) {
  return new Promise(resolve => {
    const peticion = indexedDB.deleteDatabase(nombre)
    peticion.onsuccess = peticion.onerror = peticion.onblocked = () => resolve()
    setTimeout(resolve, 1500)
  })
}

async function iniciar () {
  // "Desconectada" se guarda en el dispositivo: si recargas sin conexión, sigues sin conexión.
  let desconectada = localStorage.getItem(clave('desconectada')) === '1'

  // Con conexión, preguntamos la época (cambia al reiniciar la demo). Sin conexión, usamos la guardada.
  const servidor = desconectada ? null : await consultarServidor()
  if (servidor) {
    localStorage.setItem(clave('epoca'), servidor.epoca)
    localStorage.setItem(clave('reinicio'), servidor.reinicioPermitido ? 'si' : 'no')
  }
  const epoca = localStorage.getItem(clave('epoca')) || 'inicial'
  const nombreDoc = `${sala}-${epoca}`

  // 1. Primero lo local: el documento se carga desde IndexedDB, sin esperar a la red.
  const doc = new Y.Doc()
  const local = new IndexeddbPersistence(nombreDoc, doc)
  await Promise.race([local.whenSynced, new Promise(resolve => setTimeout(resolve, 3000))])

  // 2. Después la red, en segundo plano.
  const urlSync = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/sync`
  const proveedor = new WebsocketProvider(urlSync, nombreDoc, doc, {
    connect: !desconectada,
    disableBc: true, // cada caja es un dispositivo: nada de atajos entre pestañas del mismo navegador
    params: { epoca }
  })
  proveedor.awareness.setLocalStateField('caja', caja)

  // Cambios pendientes: movimientos de esta caja que el servidor todavía no ha visto.
  const clavePendientes = clave(`pendientes:${epoca}`)
  const pendientes = new Set(JSON.parse(localStorage.getItem(clavePendientes) || '[]'))
  const guardarPendientes = () => localStorage.setItem(clavePendientes, JSON.stringify([...pendientes]))
  const sincronizada = () => proveedor.wsconnected && proveedor.synced

  // --- Interfaz -------------------------------------------------------------------------

  const $ = id => document.getElementById(id)
  document.title = `${caja} · Bodega`
  $('caja').textContent = caja
  document.body.dataset.color = colorDeCaja(caja)
  $('reiniciar').hidden = localStorage.getItem(clave('reinicio')) !== 'si'

  const filas = {}
  const celdas = {}
  for (const producto of PRODUCTOS) {
    const fila = document.createElement('li')
    fila.className = producto.estrella ? 'producto estrella' : 'producto'
    fila.dataset.producto = producto.id
    fila.innerHTML = `
      <span class="nombre">${producto.estrella ? '<span class="marca" aria-hidden="true">★</span>' : ''}${producto.nombre}</span>
      <span class="stock" data-stock="${producto.id}"></span>
      <span class="acciones">
        <button type="button" class="vender" data-accion="vender" data-producto="${producto.id}">Vender</button>
        <button type="button" class="reponer" data-accion="reponer" data-producto="${producto.id}">Reponer</button>
      </span>`
    $('productos').append(fila)
    filas[producto.id] = fila
    celdas[producto.id] = fila.querySelector('.stock')
  }

  let stockAnterior = null
  let renderProgramado = false
  const programarRender = () => {
    if (renderProgramado) return
    renderProgramado = true
    requestAnimationFrame(() => { renderProgramado = false; render() })
  }

  function render () {
    const stock = calcularStock(doc)
    for (const { id } of PRODUCTOS) {
      const valor = stock[id]
      celdas[id].textContent = formatearStock(valor)
      celdas[id].classList.toggle('agotado', valor === 0)
      celdas[id].classList.toggle('negativo', valor < 0)
      if (stockAnterior && stockAnterior[id] !== valor) destellar(filas[id])
    }
    stockAnterior = stock

    const estado = desconectada
      ? { id: 'sin-conexion', texto: 'Sin conexión' }
      : sincronizada()
        ? { id: 'en-linea', texto: 'En línea' }
        : { id: 'buscando', texto: 'Buscando señal…' }
    $('estado').dataset.estado = estado.id
    $('estado').textContent = estado.texto
    $('conexion').textContent = desconectada ? 'Conectar' : 'Desconectar'

    const n = pendientes.size
    $('pendientes').dataset.hay = n > 0 ? 'si' : 'no'
    $('pendientes').textContent = n > 0
      ? `${n} ${n === 1 ? 'cambio' : 'cambios'} sin sincronizar`
      : sincronizada() ? 'Todo sincronizado' : 'Sin cambios pendientes'

    const movimientos = movimientosDe(doc).toArray().filter(m => m && typeof m.caja === 'string')
    $('total-movimientos').textContent = movimientos.length ? `· ${movimientos.length}` : ''
    $('historial').replaceChildren(...movimientos.slice(-HISTORIAL_VISIBLE).reverse().map(m => {
      const item = document.createElement('li')
      item.textContent = describir({ ...m, caja: m.caja.slice(0, 20) }) // textContent: en el playground escribe cualquiera
      item.classList.toggle('propio', m.caja === caja)
      item.classList.toggle('pendiente', pendientes.has(m.id))
      return item
    }))
    if (movimientos.length === 0) {
      const vacio = document.createElement('li')
      vacio.className = 'vacio'
      vacio.textContent = 'Todavía no hay movimientos'
      $('historial').append(vacio)
    }

    const enLinea = sincronizada() ? proveedor.awareness.getStates().size : 0
    $('presencia').textContent = enLinea > 1 ? `· ${enLinea} cajas en línea` : ''
  }

  function destellar (elemento) {
    elemento.classList.remove('destello')
    void elemento.offsetWidth // reinicia la animación
    elemento.classList.add('destello')
  }

  // --- Acciones ---------------------------------------------------------------------------

  $('productos').addEventListener('click', evento => {
    const boton = evento.target.closest('button[data-accion]')
    if (!boton) return
    const delta = boton.dataset.accion === 'vender' ? -1 : 1
    const movimiento = registrarMovimiento(doc, { producto: boton.dataset.producto, delta, caja })
    if (!sincronizada()) {
      pendientes.add(movimiento.id)
      guardarPendientes()
    }
    programarRender()
  })

  $('conexion').addEventListener('click', () => {
    desconectada = !desconectada
    if (desconectada) {
      localStorage.setItem(clave('desconectada'), '1')
      proveedor.disconnect()
    } else {
      localStorage.removeItem(clave('desconectada'))
      proveedor.connect()
    }
    programarRender()
  })

  let reiniciando = false
  async function empezarDeCero (nuevaEpoca) {
    if (reiniciando) return
    reiniciando = true
    proveedor.destroy()
    await local.destroy()
    await borrarBaseDeDatos(nombreDoc)
    localStorage.removeItem(clavePendientes)
    localStorage.removeItem(clave('desconectada'))
    localStorage.setItem(clave('epoca'), nuevaEpoca)
    location.reload()
  }

  $('reiniciar').addEventListener('click', async () => {
    const seguro = confirm('¿Reiniciar la demo?\n\nSe borra el inventario en el servidor y en las cajas conectadas. Las que estén desconectadas se reinician al reconectar.')
    if (!seguro) return
    try {
      const respuesta = await fetch('/api/reiniciar', { method: 'POST' })
      if (!respuesta.ok) throw new Error(String(respuesta.status))
      empezarDeCero((await respuesta.json()).epoca)
    } catch {
      alert('No se pudo reiniciar. ¿Está corriendo el servidor de la demo?')
    }
  })

  // --- Eventos de sincronización ------------------------------------------------------------

  doc.on('update', programarRender)
  proveedor.on('status', ({ status }) => {
    // Al reconectar, el servidor ignora un awareness con el mismo reloj que el anterior:
    // lo renovamos para que el contador de "cajas en línea" se actualice al instante.
    if (status === 'connected') proveedor.awareness.setLocalState({ caja })
    programarRender()
  })
  proveedor.awareness.on('change', programarRender)
  proveedor.on('sync', sincronizado => {
    if (sincronizado && pendientes.size > 0) {
      pendientes.clear()
      guardarPendientes()
    }
    programarRender()
  })
  proveedor.on('closed', ({ code, reason }) => {
    if (code === CIERRE_EPOCA_VIEJA && reason) empezarDeCero(reason)
  })

  render()
}

function colorDeCaja (nombre) {
  if (nombre === 'Caja 1') return 'azul'
  if (nombre === 'Caja 2') return 'naranja'
  const colores = ['verde', 'morado', 'azul', 'naranja', 'rojo']
  let hash = 0
  for (const letra of nombre) hash = (hash * 31 + letra.codePointAt(0)) >>> 0
  return colores[hash % colores.length]
}

// --- Service worker: que el playground recargue en modo avión -----------------------------

function registrarServiceWorker () {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  navigator.serviceWorker.register('/sw.js')
    .then(() => navigator.serviceWorker.ready)
    .then(() => caches.open(CACHE_APP))
    .then(cache => cache.addAll([
      '/',
      ...Array.from(document.querySelectorAll('script[src], link[rel="stylesheet"], link[rel="icon"]'), e => e.src || e.href)
    ]))
    .catch(() => {})
}

iniciar()
registrarServiceWorker()
