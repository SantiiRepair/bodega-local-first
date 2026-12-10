// Modelo de la demo: el inventario NO se guarda como "quedan 7".
//
// Cada venta o reposición es un movimiento (+1 / −1) que se agrega a un Y.Array, y el stock
// se calcula como inventario inicial + suma de movimientos. Es un PN-Counter: los movimientos
// de dos cajas se juntan sin perder ninguno, en cualquier orden.
//
// Si el stock se guardara como un valor que se sobrescribe, al reconectar ganaría una caja y se
// perderían las ventas de la otra (las harinas del Bloque 3).

import { uuidv4 } from 'lib0/random'

// El catálogo y el inventario inicial son fijos (viven en el código, no en el documento):
// así ninguna caja tiene que "sembrar" el inventario y no hay siembras duplicadas.
export const PRODUCTOS = [
  { id: 'harina', nombre: 'Harina de maíz', inicial: 10 },
  { id: 'cafe', nombre: 'Café molido', inicial: 6 },
  { id: 'pan-de-jamon', nombre: 'Pan de jamón', inicial: 1, estrella: true }
]

const nombres = Object.fromEntries(PRODUCTOS.map(p => [p.id, p.nombre]))

/** @param {import('yjs').Doc} doc */
export const movimientosDe = doc => doc.getArray('movimientos')

/**
 * @param {import('yjs').Doc} doc
 * @param {{ producto: string, delta: 1 | -1, caja: string }} datos
 */
export function registrarMovimiento (doc, { producto, delta, caja }) {
  const movimiento = { id: uuidv4(), producto, delta, caja }
  movimientosDe(doc).push([movimiento])
  return movimiento
}

/** @param {import('yjs').Doc} doc */
export function calcularStock (doc) {
  const stock = Object.fromEntries(PRODUCTOS.map(p => [p.id, p.inicial]))
  for (const m of movimientosDe(doc)) {
    // En el playground cualquiera puede escribir: solo cuentan movimientos de una unidad.
    if (m && m.producto in stock && (m.delta === 1 || m.delta === -1)) stock[m.producto] += m.delta
  }
  return stock
}

/** @param {{ producto: string, delta: number, caja: string }} m */
export const describir = m =>
  `${m.caja} ${m.delta < 0 ? 'vendió' : 'repuso'} ${nombres[m.producto] ?? m.producto}`

/** Formato para el proyector: signo menos tipográfico, que se lee mejor que el guion. */
export const formatearStock = n => (n < 0 ? `−${Math.abs(n)}` : String(n))
