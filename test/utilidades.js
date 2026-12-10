import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const raiz = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

/** Arranca server/server.js en otro puerto y con otra época, sin tocar la de los ensayos. */
export function arrancarServidor ({ puerto, archivoEpoca }) {
  return new Promise((resolve, reject) => {
    const proceso = spawn(process.execPath, [path.join(raiz, 'server', 'server.js')], {
      env: { ...process.env, PORT: String(puerto), EPOCA_ARCHIVO: archivoEpoca, EPOCA: '' },
      stdio: ['ignore', 'pipe', 'inherit']
    })
    const detener = () => new Promise(fin => {
      if (proceso.exitCode !== null) return fin()
      proceso.once('exit', () => fin())
      proceso.kill()
    })
    let salida = ''
    proceso.stdout.on('data', datos => {
      salida += datos
      if (salida.includes('Caja 2')) resolve({ proceso, detener })
    })
    proceso.once('exit', codigo => reject(new Error(`El servidor terminó con código ${codigo}:\n${salida}`)))
  })
}

export async function esperar (condicion, descripcion, tiempoMaximo = 8000) {
  const limite = Date.now() + tiempoMaximo
  while (Date.now() < limite) {
    try { if (await condicion()) return } catch {}
    await new Promise(r => setTimeout(r, 50))
  }
  throw new Error(`Tiempo agotado esperando: ${descripcion}`)
}

export async function paso (nombre, fn) {
  const inicio = Date.now()
  await fn()
  console.log(`✓ ${nombre} (${Date.now() - inicio} ms)`)
}
