"""Arma el video del README con las capturas de capturar.js.

Estilo limpio: fondo claro, dos ventanas lado a lado, títulos en Google Sans, los cuatro colores
como acento, un toque visible en cada clic y transiciones suaves. Los números son los de la app real.

Uso (desde la raíz del repo):
    pip install pillow            # y ffmpeg en el PATH
    python video/componer.py <carpeta_capturas> <carpeta_fuentes> video

La carpeta de fuentes debe tener GoogleSans-400.ttf, GoogleSans-700.ttf y GoogleSansCode-400.ttf
(Google Fonts, licencia OFL). Genera video/bodega-local-first.mp4 (1080p) y video/bodega-local-first.gif.
"""

import json
import math
import shutil
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

CAPTURAS, FUENTES, SALIDA = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
ANCHO, ALTO, FPS = 1920, 1080, 30
DURACION = 27.0

FONDO = (248, 249, 250)
TINTA = (32, 33, 36)
GRIS = (95, 99, 104)
LINEA = (218, 220, 224)
AZUL, ROJO, AMARILLO, VERDE = (66, 133, 244), (234, 67, 53), (251, 188, 4), (52, 168, 83)
COLORES = [AZUL, ROJO, AMARILLO, VERDE]


def fuente(nombre, tam):
    return ImageFont.truetype(str(FUENTES / nombre), tam)


F_TITULO = fuente('GoogleSans-700.ttf', 112)
F_SUBTITULO = fuente('GoogleSans-400.ttf', 46)
F_LEYENDA = fuente('GoogleSans-700.ttf', 56)
F_CIERRE = fuente('GoogleSans-700.ttf', 66)
F_CODIGO = fuente('GoogleSansCode-400.ttf', 34)
F_PIE = fuente('GoogleSans-400.ttf', 28)
F_URL = fuente('GoogleSans-400.ttf', 19)

# --- Utilidades ---------------------------------------------------------------------------------


def limitar(x):
    return max(0.0, min(1.0, x))


def suave(x):  # ease-out cúbica
    x = limitar(x)
    return 1 - (1 - x) ** 3


def entrada(t, inicio, dur=0.45):
    return suave((t - inicio) / dur)


def aa(tam, dibujar, escala=4):
    """Dibuja con supermuestreo (Pillow no suaviza bordes) y devuelve una imagen RGBA del tamaño pedido."""
    grande = Image.new('RGBA', (tam[0] * escala, tam[1] * escala), (0, 0, 0, 0))
    dibujar(ImageDraw.Draw(grande), escala)
    return grande.resize(tam, Image.LANCZOS)


def con_alfa(img, a):
    if a >= 1:
        return img
    img = img.copy()
    img.putalpha(ImageChops.multiply(img.getchannel('A'), Image.new('L', img.size, int(255 * limitar(a)))))
    return img


def texto_img(texto, f, color):
    caja = f.getbbox(texto)
    img = Image.new('RGBA', (caja[2] - caja[0] + 8, caja[3] - caja[1] + 8), (0, 0, 0, 0))
    ImageDraw.Draw(img).text((4 - caja[0], 4 - caja[1]), texto, font=f, fill=color)
    return img


def pegar_centrado(lienzo, img, cx, cy, a=1.0, dy=0.0):
    if a <= 0:
        return
    lienzo.alpha_composite(con_alfa(img, a), (int(cx - img.width / 2), int(cy - img.height / 2 + dy)))


# --- Capturas y geometría -----------------------------------------------------------------------

datos = json.loads((CAPTURAS / 'pasos.json').read_text(encoding='utf-8'))
VISTA, ESCALA_CAPTURA = datos['vista'], datos['escala']
PASOS = {p['id']: p for p in datos['pasos']}
ORDEN = [p['id'] for p in datos['pasos']]

ANCHO_VENTANA, BARRA, RADIO = 680, 52, 28
K = ANCHO_VENTANA / VISTA['width']                     # px CSS → px del video
ALTO_PANTALLA = round(VISTA['height'] * K)
ALTO_VENTANA = BARRA + ALTO_PANTALLA
VENTANAS_Y = 170
VENTANAS_X = [(ANCHO - 2 * ANCHO_VENTANA - 100) // 2, (ANCHO - 2 * ANCHO_VENTANA - 100) // 2 + ANCHO_VENTANA + 100]

capturas = {}
for id_, p in PASOS.items():
    for i, archivo in enumerate(p['capturas']):
        img = Image.open(CAPTURAS / archivo).convert('RGBA').resize((ANCHO_VENTANA, ALTO_PANTALLA), Image.LANCZOS)
        capturas[(id_, i)] = img


def a_video(i, x, y):
    """Punto en px CSS de la caja i → px del video."""
    return VENTANAS_X[i] + x * K, VENTANAS_Y + BARRA + y * K


# Ventana: sombra, marco blanco redondeado, barra con la dirección.
mascara_ventana = aa((ANCHO_VENTANA, ALTO_VENTANA),
                     lambda d, e: d.rounded_rectangle((0, 0, ANCHO_VENTANA * e - 1, ALTO_VENTANA * e - 1),
                                                      RADIO * e, fill=(255, 255, 255, 255))).getchannel('A')
mascara_pantalla = mascara_ventana.crop((0, BARRA, ANCHO_VENTANA, ALTO_VENTANA))
sombra = Image.new('RGBA', (ANCHO_VENTANA + 120, ALTO_VENTANA + 120), (0, 0, 0, 0))
sombra.paste((60, 64, 67, 50), (60, 70), mascara_ventana)
sombra = sombra.filter(ImageFilter.GaussianBlur(22))


def marco(numero):
    img = Image.new('RGBA', (ANCHO_VENTANA, ALTO_VENTANA), (241, 243, 244, 255))
    d = ImageDraw.Draw(img)
    d.line((0, BARRA - 1, ANCHO_VENTANA, BARRA - 1), fill=LINEA, width=1)
    pastilla = aa((ANCHO_VENTANA - 36, 34), lambda dd, e: dd.rounded_rectangle(
        (0, 0, (ANCHO_VENTANA - 36) * e - 1, 34 * e - 1), 17 * e, fill=(255, 255, 255, 255)))
    img.alpha_composite(pastilla, (18, 9))
    d.text((40, 26), f'localhost:1234/?caja={numero}', font=F_URL, fill=GRIS, anchor='lm')
    img.putalpha(mascara_ventana)
    return img


MARCOS = [marco(1), marco(2)]

# --- Guion del video ----------------------------------------------------------------------------
# (momento, id del paso): el clic ocurre en ese momento; la otra caja, si cambió, se actualiza un poco después.
CLICS = [
    (4.6, 'vende-en-linea'),
    (7.8, 'desconecta-1'), (8.8, 'desconecta-2'),
    (11.4, 'harina-1a'), (11.9, 'harina-2a'), (12.4, 'harina-1b'), (12.9, 'harina-2b'), (13.7, 'pan-1'), (14.4, 'pan-2'),
    (16.8, 'conecta-1'), (17.8, 'conecta-2'),
]
LEYENDAS = [  # (inicio, texto, escena para los puntos de color)
    (3.0, 'Lo que vende una caja, lo ve la otra', 0),
    (7.0, 'Se va la señal', 1),
    (10.6, 'Cada caja sigue vendiendo', 2),
    (16.0, 'Vuelve la señal: no se pierde ninguna venta', 3),
    (20.0, '…y el pan de jamón queda en −1', 3),
]
INICIO_ESCENAS, INICIO_CIERRE = 3.0, 23.0
RETRASO_SYNC, FUNDIDO = 0.45, 0.3

# Línea de tiempo de cada caja: (momento, captura) en orden.
linea = [[(0.0, ('inicio', 0))], [(0.0, ('inicio', 1))]]
anterior = 'inicio'
for momento, id_ in CLICS:
    p = PASOS[id_]
    for i in range(2):
        nueva, vieja = capturas[(id_, i)], capturas[(anterior, i)]
        if ImageChops.difference(nueva.convert('RGB'), vieja.convert('RGB')).getbbox() is None:  # en RGBA, getbbox solo mira el alfa
            continue
        retraso = 0.12 if p['caja'] == i + 1 else RETRASO_SYNC
        linea[i].append((momento + retraso, (id_, i)))
    anterior = id_

leyendas_img = [texto_img(t, F_LEYENDA, TINTA) for _, t, _ in LEYENDAS]


def pantalla(i, t):
    """Captura de la caja i en el momento t, con fundido entre estados."""
    eventos = linea[i]
    k = max(j for j, (momento, _) in enumerate(eventos) if t >= momento)
    actual = capturas[eventos[k][1]]
    if k > 0 and t - eventos[k][0] < FUNDIDO:
        return Image.blend(capturas[eventos[k - 1][1]], actual, suave((t - eventos[k][0]) / FUNDIDO))
    return actual


def toque(lienzo, x, y, p):
    """Indicador de toque: un punto que aparece y una onda que se abre (p de 0 a 1 en 0,7 s)."""
    tam = 200
    def dibujar(d, e):
        c = tam * e / 2
        if p < 0.45:
            a = int(255 * (1 - p / 0.45) * 0.9)
            r = 24 * e
            d.ellipse((c - r, c - r, c + r, c + r), fill=(255, 255, 255, int(a * 0.6)), outline=(32, 33, 36, int(a * 0.7)),
                      width=3 * e)
        r = (24 + 56 * suave(p)) * e
        a = int(255 * (1 - p) * 0.8)
        d.ellipse((c - r, c - r, c + r, c + r), outline=(255, 255, 255, a), width=int(4 * e))
        r2 = r + 3 * e
        d.ellipse((c - r2, c - r2, c + r2, c + r2), outline=(32, 33, 36, int(a * 0.5)), width=int(2 * e))
    lienzo.alpha_composite(aa((tam, tam), dibujar, 3), (int(x - tam / 2), int(y - tam / 2)))


def anillo(lienzo, rect, a, pulso):
    x0, y0, x1, y1 = rect
    m = 8 + 3 * pulso
    w, h = int(x1 - x0 + 2 * m + 12), int(y1 - y0 + 2 * m + 12)
    img = aa((w, h), lambda d, e: d.rounded_rectangle((6 * e, 6 * e, (w - 6) * e, (h - 6) * e), 22 * e,
                                                       outline=ROJO + (255,), width=6 * e), 3)
    lienzo.alpha_composite(con_alfa(img, a), (int(x0 - m - 6), int(y0 - m - 6)))


def puntos(lienzo, escena, a, cy=1010):
    if a <= 0:
        return
    anchos = [44 if i == escena else 14 for i in range(4)]
    x = ANCHO / 2 - (sum(anchos) + 3 * 14) / 2
    capa = Image.new('RGBA', (ANCHO, 40), (0, 0, 0, 0))
    for i, w in enumerate(anchos):
        color = COLORES[i] if i == escena else LINEA
        p = aa((w, 14), lambda d, e, c=color, w=w: d.rounded_rectangle((0, 0, w * e - 1, 14 * e - 1), 7 * e, fill=c + (255,)))
        capa.alpha_composite(p, (int(x), 13))
        x += w + 14
    lienzo.alpha_composite(con_alfa(capa, a), (0, cy - 20))


def puntos_marca(lienzo, cx, cy, t0, t):
    """Los cuatro puntos de color que aparecen de a uno (portada y cierre)."""
    for i, color in enumerate(COLORES):
        p = limitar((t - t0 - i * 0.12) / 0.35)
        if p <= 0:
            continue
        r = 15 * (1 + 2.70158 * (p - 1) ** 3 + 1.70158 * (p - 1) ** 2)  # ease-out con rebote
        punto = aa((40, 40), lambda d, e, r=r, c=color: d.ellipse((20 * e - r * e, 20 * e - r * e, 20 * e + r * e, 20 * e + r * e),
                                                                     fill=c + (255,)))
        lienzo.alpha_composite(punto, (int(cx + (i - 1.5) * 52 - 20), int(cy - 20)))


PORTADA = [texto_img('Bodega local-first', F_TITULO, TINTA),
           texto_img('Vende sin conexión. Sincroniza al volver.', F_SUBTITULO, GRIS)]
CIERRE = [texto_img('Los CRDTs juntan los cambios.', F_CIERRE, TINTA),
          texto_img('Las reglas duras necesitan otra cosa.', F_CIERRE, TINTA),
          texto_img('github.com/SantiiRepair/bodega-local-first', F_CODIGO, (25, 103, 210)),
          texto_img('Demo de la charla «Local-First y CRDTs» · DevFest GDG Caracas 2026', F_PIE, GRIS)]


def cuadro(t):
    lienzo = Image.new('RGBA', (ANCHO, ALTO), FONDO + (255,))

    # Portada
    salida_portada = 1 - limitar((t - 2.6) / 0.4)
    if t < 3.0:
        puntos_marca(lienzo, ANCHO / 2, 360, 0.15, t)
        pegar_centrado(lienzo, PORTADA[0], ANCHO / 2, 480, entrada(t, 0.5) * salida_portada, 24 * (1 - entrada(t, 0.5)))
        pegar_centrado(lienzo, PORTADA[1], ANCHO / 2, 590, entrada(t, 0.85) * salida_portada, 24 * (1 - entrada(t, 0.85)))
        if salida_portada < 1:  # los puntos también se van
            lienzo = Image.blend(Image.new('RGBA', (ANCHO, ALTO), FONDO + (255,)), lienzo, salida_portada)

    # Ventanas
    a_ventanas = entrada(t, INICIO_ESCENAS, 0.6) * (1 - limitar((t - INICIO_CIERRE) / 0.4))
    if a_ventanas > 0:
        capa = Image.new('RGBA', (ANCHO, ALTO), (0, 0, 0, 0))
        dy = 30 * (1 - entrada(t, INICIO_ESCENAS, 0.6))
        for i in range(2):
            x, y = VENTANAS_X[i], int(VENTANAS_Y + dy)
            capa.alpha_composite(sombra, (x - 60, y - 60))
            ventana = MARCOS[i].copy()
            ventana.paste(pantalla(i, t).convert('RGB'), (0, BARRA), mascara_pantalla)
            capa.alpha_composite(ventana, (x, y))
        for momento, id_ in CLICS:
            p = (t - momento) / 0.7
            if 0 <= p < 1 and PASOS[id_]['boton']:
                i = PASOS[id_]['caja'] - 1
                bx, by, bw, bh = PASOS[id_]['boton']
                toque(capa, *a_video(i, bx + bw / 2, by + bh / 2), p)
        a_anillo = entrada(t, 20.25, 0.4)
        if a_anillo > 0:
            pulso = (1 + math.sin((t - 20.25) * 5)) / 2
            for i in range(2):
                px, py, pw, ph = PASOS['conecta-2']['filas'][i]['pan']
                x0, y0 = a_video(i, px, py)
                x1, y1 = a_video(i, px + pw, py + ph)
                anillo(capa, (x0, y0, x1, y1), a_anillo, pulso)
        lienzo.alpha_composite(con_alfa(capa, a_ventanas))

        # Leyendas y puntos de escena
        for n, (inicio, _, escena) in enumerate(LEYENDAS):
            fin = LEYENDAS[n + 1][0] if n + 1 < len(LEYENDAS) else INICIO_CIERRE + 0.25
            a = entrada(t, inicio, 0.4) * limitar((fin - t) / 0.25)
            pegar_centrado(lienzo, leyendas_img[n], ANCHO / 2, 92, a * a_ventanas, 18 * (1 - entrada(t, inicio, 0.4)))
        escena = max((e for inicio, _, e in LEYENDAS if t >= inicio), default=0)
        puntos(lienzo, escena, a_ventanas)

    # Cierre
    if t >= INICIO_CIERRE:
        puntos_marca(lienzo, ANCHO / 2, 300, INICIO_CIERRE + 0.2, t)
        for img, (y, t0) in zip(CIERRE, [(420, 23.35), (510, 23.65), (660, 24.0), (760, 24.3)]):
            if img is CIERRE[2]:
                a = entrada(t, t0)
                fondo = aa((img.width + 64, img.height + 30), lambda d, e, w=img.width + 64, h=img.height + 30:
                           d.rounded_rectangle((0, 0, w * e - 1, h * e - 1), (h // 2) * e, fill=(232, 240, 254, 255)))
                pegar_centrado(lienzo, fondo, ANCHO / 2, y, a, 20 * (1 - a))
            pegar_centrado(lienzo, img, ANCHO / 2, y, entrada(t, t0), 20 * (1 - entrada(t, t0)))

    return lienzo.convert('RGB')


# --- Render -------------------------------------------------------------------------------------

ffmpeg = shutil.which('ffmpeg')
if not ffmpeg:
    sys.exit('Falta ffmpeg en el PATH.')
SALIDA.mkdir(parents=True, exist_ok=True)
mp4, gif = SALIDA / 'bodega-local-first.mp4', SALIDA / 'bodega-local-first.gif'

if len(sys.argv) > 4:  # vista previa: python componer.py ... <salida> 4.9 12.0 20.8
    for t in map(float, sys.argv[4:]):
        cuadro(t).save(SALIDA / f'cuadro-{t:05.2f}.png')
    sys.exit()

proceso = subprocess.Popen([ffmpeg, '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24',
                            '-s', f'{ANCHO}x{ALTO}', '-r', str(FPS), '-i', '-',
                            '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p',
                            '-movflags', '+faststart', str(mp4)], stdin=subprocess.PIPE)
total = int(DURACION * FPS)
for n in range(total):
    proceso.stdin.write(cuadro(n / FPS).tobytes())
    if n % FPS == 0:
        print(f'\r{n // FPS:>2}/{int(DURACION)} s', end='', flush=True)
proceso.stdin.close()
if proceso.wait() != 0:
    sys.exit('ffmpeg falló al generar el MP4.')
print(f'\n{mp4}')

subprocess.run([ffmpeg, '-y', '-loglevel', 'error', '-i', str(mp4), '-vf',
                'fps=15,scale=1200:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];'
                '[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle', str(gif)], check=True)
print(gif)
