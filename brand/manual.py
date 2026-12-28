"""Creates brand/manual.html. Run: python3 brand/manual.py, then node brand/pdf.mjs"""
from build import COLORS, FULL, HERE, ON_LIGHT, PEOPLE, SMALL, lockup, main, person, screen, svg, symbol

main()
S, N, P, W, L = (COLORS[k] for k in ('sala', 'noche', 'pantalla', 'papel', 'linterna'))
DARK = (P, PEOPLE[0], PEOPLE[1])


def lum(c):
    v = [int(c[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    r, g, b = [x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4 for x in v]
    return .2126 * r + .7152 * g + .0722 * b


def contrast(a, b):
    x, y = sorted((lum(a), lum(b)), reverse=True)
    return (x + .05) / (y + .05)


# Text needs 4.5 : 1. Shapes need 3 : 1. The build stops if a color breaks this.
CHECKS = [(a, b, 4.5) for a, b in ((S, P), (S, W), (N, P), (N, W), (S, L))]
CHECKS += [(p, S, 3) for p in PEOPLE] + [(p, N, 4.5) for p in PEOPLE] + [(p, W, 3) for p in ON_LIGHT]
for a, b, least in CHECKS:
    print(f'{a} / {b}: {contrast(a, b):.1f} (min {least})')
    assert contrast(a, b) >= least, f'{a} on {b} is too weak'


def sym(cls='', colors=DARK, cut=FULL):
    return f'<svg class="{cls}" viewBox="0 0 256 256" aria-hidden="true">{symbol(cut, colors)}</svg>'


def lock(cls='', colors=DARK, text=P):
    body, w = lockup(colors, text)
    return f'<svg class="{cls}" viewBox="0 0 {w} 256" role="img" aria-label="openparty">{body}</svg>'


HEIGHTS = [0, 30, 12, 40, 6, 24, 36, 16]


def row(n, states=None, w=900, h=420, start=0, screen_color=P):
    """A party: one shared screen and one figure per person."""
    step = (w - 60) / n
    r, gap = min(46, step * .32), min(11, step * .1)
    bottom, edge = h - 6, h * .72
    shapes, bites = [], []
    for i in range(n):
        cx = 30 + step * (i + .5)
        state = (states or ['ready'] * n)[i]
        top = h * .5 + HEIGHTS[i % 8] * -.9 + 20
        color = PEOPLE[(i + start) % 8]
        if state == 'loading':
            top = edge + 6
        if state == 'empty':
            shapes.append(f'<path d="{person(cx, r, edge + 6, bottom)}" fill="none" stroke="{P}" stroke-width="4" stroke-dasharray="10 9"/>')
            continue
        if state != 'loading':
            bites.append((cx, r, top))
        shapes.append(f'<path d="{person(cx, r, top, bottom)}" fill="{color}"/>')
        if state == 'speaking':
            for k in (18, 32):
                a = r + k
                shapes.append(f'<path d="M{cx-a} {top+r}A{a} {a} 0 0 1 {cx+a} {top+r}" fill="none" stroke="{S}" stroke-width="5" stroke-linecap="round"/>')
    s = screen(bites, gap, 4, w - 4, 4, edge, 40, 8)
    return f'<svg viewBox="0 0 {w} {h}" aria-hidden="true"><path d="{s}" fill="{screen_color}"/>{"".join(shapes)}</svg>'


def page(body, bg='sala', cls=''):
    return f'<section class="page {bg} {cls}">{body}</section>'


def swatch(name, key, use):
    c = COLORS[key]
    rgb = ' '.join(str(int(c[i:i + 2], 16)) for i in (1, 3, 5))
    ink = S if lum(c) > .3 else W
    return f'<div class="sw {key}" style="background:{c};color:{ink}"><b>{name}</b><p>{use}</p><span>{c}<br>RGB {rgb}</span></div>'


def pair(bg, fg, label):
    c = contrast(bg, fg)
    level = 'AAA' if c >= 7 else 'AA' if c >= 4.5 else 'solo títulos' if c >= 3 else 'no usar'
    return f'<li style="background:{bg};color:{fg}"><b>{label}</b><span>{c:.1f} : 1, {level}</span></li>'


def bubble(i, name, text):
    return f'<p><b style="color:{PEOPLE[i]}">{name}</b> {text}</p>'


ui_people = row(4, ['speaking', 'ready', 'loading', 'empty'], 372, 250)
window = f'''<div class="win"><div class="stage"><div class="now"><b>Esperando a Leo</b><small>Volvemos en cuanto cargue</small></div>{ui_people}
<div class="names"><span>Tú</span><span>Mara</span><span>Leo</span><span>Invitar</span></div></div>
<div class="talk">{bubble(0, "Tú", "¿listos?")}{bubble(1, "Mara", "sí, ya tengo canchita")}{bubble(2, "Leo", "dame un segundo")}</div>
<div class="write">Escribe un mensaje</div>
<div class="bar"><i class="on">Micrófono</i><i>Cámara</i><i class="out">Salir</i></div></div>'''

pages = [
    page(f'<div class="cover">{row(5, None, 1480, 640)}</div><div class="covertext">{lock("lk")}<p>Manual de marca, versión 1</p></div>', 'noche'),
    page(f'''<div class="two"><div><h1>Ustedes son la primera fila</h1>
<p class="lead">OpenParty junta a personas que están lejos frente a la misma pantalla, en el mismo instante.</p>
<p>La marca no dibuja un botón de reproducir ni un televisor. Dibuja lo que uno ve al sentarse detrás de sus amigos: una pantalla encendida y sus cabezas delante.</p>
<p>Cada quien tiene su altura y su color. La pantalla es una sola.</p></div>{sym("big")}</div>'''),
    page(f'''<h2>De dónde sale cada decisión</h2><div class="why">
<div><h3>Personas, no servidores</h3><p>Los navegadores se conectan entre sí. Por eso las personas son la mitad del símbolo y no hay ningún elemento en el centro que las controle.</p></div>
<div><h3>Un mismo instante</h3><p>La pantalla es una sola pieza. Nadie tiene una propia.</p></div>
<div><h3>Abierto</h3><p>Las tipografías son libres, los archivos de la marca están en el repositorio y el símbolo se genera con código que cualquiera puede leer.</p></div>
<div><h3>Cercano</h3><p>Habla como alguien sentado a tu lado. Sin jerga, sin exclamaciones y sin vender.</p></div></div>
<p class="note">El azul es el de una sala con las luces bajas: apagado, para no competir con la película. El celeste es la luz de la pantalla. A OpenParty lo distingue la fila de personas, que lleva los colores vivos.</p>''', 'papel'),
    page(f'''<h2>Construcción del símbolo</h2><div class="two wide"><svg class="grid" viewBox="-6 -6 268 268">
<g stroke="{S}" stroke-opacity=".16" stroke-width=".7">{"".join(f'<path d="M{i*16} 0V256M0 {i*16}H256"/>' for i in range(17))}</g>
<g opacity=".92">{symbol(FULL, (S, *ON_LIGHT))}</g>
<g fill="none" stroke="{S}" stroke-width="1.2"><circle cx="80" cy="166" r="38" stroke-dasharray="4 3"/><circle cx="176" cy="134" r="38" stroke-dasharray="4 3"/><path d="M8 106H250M8 138H250" stroke-dasharray="2 3"/></g></svg>
<div><h3>Una pantalla, dos personas</h3><p>Las dos cabezas son iguales: radio 28 sobre un lienzo de 256. Solo cambia su altura, 32 unidades.</p>
<h3>El espacio que las separa</h3><p>10 unidades constantes alrededor de cada persona. Ese aire permite usar el símbolo en una sola tinta.</p>
<h3>Versión pequeña</h3><p>Por debajo de 32 px, usa la versión con más aire entre las piezas.</p>
<div class="sizes">{sym("s64", (S,)*3)}{sym("s32", (S,)*3)}{sym("s24", (S,)*3, SMALL)}{sym("s16", (S,)*3, SMALL)}</div></div></div>''', 'papel'),
    page(f'''<h2>Logotipo</h2><div class="locks"><div class="sala">{lock("", DARK, P)}</div><div class="papel line">{lock("", (S, *ON_LIGHT), S)}</div>
<div class="black">{lock("", ("#fff",)*3, "#fff")}</div><div class="white line">{lock("", ("#000",)*3, "#000")}</div></div>
<div class="three"><p><b>Espacio libre.</b> Deja alrededor, como mínimo, el ancho de una persona del símbolo.</p><p><b>Tamaño mínimo.</b> Logotipo: 96 px de ancho. Símbolo: 16 px con la versión pequeña.</p><p><b>El nombre.</b> En el logotipo va en minúsculas. En los textos se escribe OpenParty.</p></div>''', 'papel'),
    page(f'''<h2>La fila está viva</h2><p class="lead">El símbolo muestra dos personas. En el producto, la fila muestra a quienes están de verdad, de una a ocho.</p>
<div class="rows"><div>{row(1, None, 420, 300, 2)}<p>Una persona</p></div><div>{row(3, None, 420, 300)}<p>Tres personas</p></div><div>{row(8, None, 420, 300)}<p>Ocho, el máximo</p></div></div>'''),
    page(f'''<h2>Los estados se ven sin leer</h2><div class="rows four"><div>{row(3, ["ready"]*3, 420, 300)}<h3>Todos listos</h3><p>Las cabezas asoman frente a la pantalla.</p></div>
<div>{row(3, ["ready", "loading", "ready"], 420, 300)}<h3>Alguien carga</h3><p>Se agacha. Los demás esperan.</p></div>
<div>{row(3, ["speaking", "ready", "ready"], 420, 300)}<h3>Alguien habla</h3><p>Unos arcos marcan su voz.</p></div>
<div>{row(3, ["ready", "ready", "empty"], 420, 300)}<h3>Asiento libre</h3><p>Es el botón para invitar.</p></div></div>
<p class="note">Movimiento: al volver a estar todos listos, las cabezas se levantan a la vez, en 240 ms. Es el único gesto propio de la marca. Si alguien pidió menos movimiento, el cambio es inmediato. El estado siempre va también escrito, nunca solo dibujado.</p>'''),
    page(f'''<h2>Color</h2><div class="swatches">{swatch("Sala", "sala", "El color de la marca. Fondo principal.")}{swatch("Pantalla", "pantalla", "La luz. Lo compartido y la acción principal sobre fondo oscuro.")}{swatch("Noche", "noche", "Fondo junto a la película.")}{swatch("Papel", "papel", "Fondo claro y texto sobre oscuro.")}{swatch("Linterna", "linterna", "Solo para pedir atención.")}</div>
<div class="two wide low"><div><h3>Colores de las personas</h3><div class="dots">{"".join(f'<span style="background:{c}"></span>' for c in PEOPLE)}</div><p>Ocho colores, uno por asiento. Identifican personas y nunca indican éxito o error. Siempre van junto al nombre. Todos superan 3 : 1 sobre Sala, el mínimo para figuras. Como texto, solo sobre Noche.</p></div>
<ul class="pairs">{pair(S, P, "Pantalla sobre Sala")}{pair(S, W, "Papel sobre Sala")}{pair(N, P, "Pantalla sobre Noche")}{pair(W, S, "Sala sobre Papel")}{pair(P, S, "Sala sobre Pantalla")}{pair(L, S, "Sala sobre Linterna")}{pair(W, P, "Pantalla sobre Papel")}</ul></div>''', 'papel'),
    page(f'''<h2>Tipografía</h2><div class="type"><div><p class="gab">Nos vemos en la fila</p><h3>Gabarito</h3><p>Títulos, estados y botones. Peso 700 u 800, con interlineado corto. Sus curvas llenas repiten la forma de las cabezas.</p></div>
<div><p class="atk">Ana pausó en 1:24:08. Código 0O1lI.</p><h3>Atkinson Hyperlegible Next</h3><p>Chat, textos y códigos. La creó el Braille Institute para distinguir letras parecidas, algo útil desde el sofá y al copiar una invitación.</p></div></div>
<table><tr><th>Uso</th><th>Fuente</th><th>Tamaño</th><th>Interlineado</th></tr><tr><td>Estado de la fiesta</td><td>Gabarito 800</td><td>24 px</td><td>28 px</td></tr><tr><td>Título de sección</td><td>Gabarito 700</td><td>18 px</td><td>22 px</td></tr><tr><td>Botón</td><td>Gabarito 700</td><td>15 px</td><td>20 px</td></tr><tr><td>Chat y texto</td><td>Atkinson 400</td><td>15 px</td><td>22 px</td></tr><tr><td>Texto de apoyo</td><td>Atkinson 400</td><td>13 px</td><td>18 px</td></tr></table>'''),
    page(f'''<h2>Voz</h2><p class="lead">Dice qué pasa y qué puedes hacer. Nombra a las personas, no a los sistemas.</p><table class="voice"><tr><th>Así sí</th><th>Así no</th></tr>
<tr><td>Esperando a Leo</td><td>Sincronizando peers</td></tr><tr><td>Copiar invitación</td><td>Compartir</td></tr><tr><td>Leo salió. Ahora diriges tú.</td><td>Transferencia de host completada</td></tr>
<tr><td>Una de las redes bloquea la conexión directa. Un servidor TURN en Ajustes puede ayudar.</td><td>¡Ups! Algo salió mal</td></tr><tr><td>Tus amigos pueden ver tu dirección IP</td><td>Tu privacidad nos importa</td></tr></table>
<p class="note">Español e inglés tienen el mismo peso. Cada texto se escribe en ambos idiomas, no se traduce palabra por palabra.</p>''', 'papel'),
    page(f'''<h2>Lo que rompe la marca</h2><div class="donts">
<div><span class="papel">{sym("sq", (P, PEOPLE[0], PEOPLE[1]))}</span><p>Pantalla celeste sobre fondo claro. Usa la versión para fondos claros.</p></div>
<div><span class="papel">{sym("stretch", (S, *ON_LIGHT))}</span><p>Estirar o inclinar el símbolo.</p></div>
<div><span class="papel"><svg viewBox="0 0 256 256"><path fill="{S}" d="{screen([], 0)}"/><path fill="{P}" d="M104 72v72l62-36z"/></svg></span><p>Poner un botón de reproducir dentro de la pantalla.</p></div>
<div><span class="papel"><svg viewBox="0 0 256 256"><path fill="{S}" d="{screen([(80,28,122),(176,28,122)],10)}"/><path fill="{ON_LIGHT[0]}" d="{person(80,28,122)}"/><path fill="{ON_LIGHT[1]}" d="{person(176,28,122)}"/></svg></span><p>Igualar las alturas. Parece un enchufe.</p></div>
<div><span class="film">{sym("", ("#fff",)*3)}</span><p>Colocarlo sobre una imagen sin un fondo sólido detrás.</p></div></div>
<p class="note">Tampoco uses logotipos ni colores de los sitios de video como si fueran parte de OpenParty.</p>''', 'papel'),
    page(f'''<div class="two ui"><div><h2>Dirección para las interfaces</h2><p class="lead">La ventana de la fiesta es la sala.</p>
<h3>Arriba, la pantalla y la fila</h3><p>Muestra el estado en grande y quién está. Con la cámara encendida, el video de cada persona ocupa su figura.</p>
<h3>El asiento libre invita</h3><p>No hay una tarjeta aparte para invitar.</p>
<h3>En medio, la conversación</h3><p>El chat ocupa el espacio que queda, sobre fondo Noche.</p>
<h3>Abajo, tus controles</h3><p>Micrófono, cámara y salir, siempre en el mismo lugar. Lo demás va en Ajustes.</p></div>{window}</div>''', 'noche'),
]

css = f'''
@font-face{{font-family:Gab;src:url(fonts/gabarito.woff2);font-weight:400 900}}@font-face{{font-family:Atk;src:url(fonts/atkinson-next.woff2);font-weight:200 800}}
@page{{size:1600px 900px;margin:0}}*{{box-sizing:border-box}}body{{margin:0;font:400 24px/1.45 Atk,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}}
.page{{width:1600px;height:900px;padding:72px 90px;position:relative;overflow:hidden;break-after:page;display:flex;flex-direction:column}}
.sala{{background:{S};color:{W}}}.noche{{background:{N};color:{W}}}.papel{{background:{W};color:{S}}}.black{{background:#000}}.white{{background:#fff}}
h1,h2,h3,b,th{{font-family:Gab;margin:0}}h1{{font-size:96px;line-height:.98;font-weight:800;letter-spacing:-.02em;margin-bottom:36px}}h2{{font-size:60px;line-height:1.05;font-weight:800;letter-spacing:-.015em;margin-bottom:32px}}h3{{font-size:28px;line-height:1.2;font-weight:700;margin-bottom:6px}}
.sala h1,.sala h2,.noche h2{{color:{P}}}p{{margin:0 0 20px;max-width:34em}}.lead{{font-size:32px;line-height:1.35;max-width:27em}}.note{{margin:auto 0 0;max-width:52em}}
.cover{{position:absolute;inset:60px 60px auto}}.cover svg{{width:100%}}.covertext{{margin-top:auto;display:flex;justify-content:space-between;align-items:end}}.covertext p{{margin:0}}.lk{{height:118px;margin-left:-8px}}
.two{{display:grid;grid-template-columns:1fr 1fr;gap:80px;align-items:center;flex:1}}.big{{width:100%}}.wide{{gap:90px}}.low{{align-items:start;flex:none;margin-top:36px}}
.why h3{{font-size:36px}}.why{{font-size:28px;display:grid;grid-template-columns:1fr 1fr;gap:36px 80px}}.grid{{height:640px}}.sizes{{display:flex;gap:32px;align-items:end;margin-top:12px}}.s64{{width:64px}}.s32{{width:32px}}.s24{{width:24px}}.s16{{width:16px}}
.locks{{display:grid;grid-template-columns:1fr 1fr;gap:24px;margin-bottom:36px}}.locks>div{{padding:36px 50px;border-radius:24px;display:flex}}.locks svg{{width:100%;height:130px}}.line{{box-shadow:inset 0 0 0 2px {S}22}}.three{{display:grid;grid-template-columns:repeat(3,1fr);gap:50px}}
.rows{{display:grid;grid-template-columns:repeat(3,1fr);gap:60px;margin-top:40px}}.rows.four{{grid-template-columns:repeat(4,1fr);gap:44px;margin-top:30px}}.rows svg{{width:100%;margin-bottom:18px}}
.swatches{{display:grid;grid-template-columns:2.2fr 1.5fr 1fr 1fr .8fr;gap:0;border-radius:24px;overflow:hidden;box-shadow:0 0 0 2px {S}22}}.sw{{padding:24px;height:300px;display:flex;flex-direction:column}}.sw b{{font-size:32px;font-weight:800}}.sw p{{font-size:20px;line-height:1.3}}.sw span{{margin-top:auto;font-size:19px;line-height:1.35}}
.dots{{display:flex;gap:10px;margin:12px 0 18px}}.dots span{{width:56px;height:84px;border-radius:28px 28px 8px 8px}}.pairs{{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:1fr 1fr;gap:8px}}.pairs li{{padding:9px 16px;border-radius:12px;font-size:19px;line-height:1.3;box-shadow:inset 0 0 0 2px {S}22}}.pairs li b,.pairs li span{{display:block}}
.type{{display:grid;grid-template-columns:1fr 1fr;gap:80px;margin-bottom:0}}.gab{{font:800 76px/1 Gab;letter-spacing:-.02em;color:{P};min-height:124px}}.atk{{font-size:50px;line-height:1.2;min-height:124px}}
table{{border-collapse:collapse;width:100%}}td,th{{text-align:left;padding:7px 24px 7px 0;border-bottom:2px solid {P}33;font-size:22px}}.papel td,.papel th{{border-color:{S}22}}.voice td{{font-size:26px;width:50%;padding:14px 40px 14px 0;line-height:1.3}}.voice td:first-child{{font-family:Gab;font-weight:700}}
.donts{{display:grid;grid-template-columns:repeat(5,1fr);gap:28px}}.donts span{{display:grid;place-items:center;height:270px;border-radius:20px;margin-bottom:18px;box-shadow:inset 0 0 0 2px {S}22;overflow:hidden}}.donts svg{{width:180px;height:180px}}.donts .stretch{{transform:scaleX(1.25) rotate(-9deg)}}.donts p{{font-size:21px;line-height:1.35}}.film{{background:repeating-linear-gradient(35deg,#eee 0 26px,#8a9a94 26px 50px,#fff 50px 70px)}}
.ui{{grid-template-columns:1fr 420px;gap:120px;padding:0 60px 0 0}}.ui p{{margin-bottom:16px}}.ui .lead{{margin-bottom:26px}}.win{{width:420px;height:756px;background:{S};border-radius:22px;padding:24px;display:flex;flex-direction:column;font-size:17px}}.stage{{position:relative}}.stage svg{{width:100%;display:block}}.now{{position:absolute;top:22px;left:24px;color:{S}}}.now b{{display:block;font-size:27px;line-height:1.1;font-weight:800}}.now small{{font-size:16px}}
.names{{display:grid;grid-template-columns:repeat(4,1fr);text-align:center;font:700 16px Gab;padding:8px 26px 0}}.talk{{flex:1;display:flex;flex-direction:column;justify-content:end;padding:16px 16px 8px;margin-top:16px;background:{N};border-radius:14px 14px 0 0}}.talk p{{margin:0 0 8px}}.write{{background:{N};border-top:2px solid {S};border-radius:0 0 14px 14px;padding:13px 16px;color:{W}bb}}.bar{{display:flex;gap:8px;margin-top:12px}}.bar i{{font:700 16px Gab;padding:12px 16px;border-radius:14px;background:{N};flex:1;text-align:center}}.bar .on{{background:{P};color:{S}}}.bar .out{{flex:.7;color:{P}}}
'''
(HERE / 'manual.html').write_text(f'<!doctype html><html lang="es"><meta charset="utf-8"><title>OpenParty, manual de marca</title><style>{css}</style><body>{"".join(pages)}</body></html>')
