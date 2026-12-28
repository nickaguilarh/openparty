"""Draws the OpenParty logo files. Run: python3 brand/build.py"""
import json
from pathlib import Path

HERE = Path(__file__).parent
COLORS = dict(sala='#2B4562', noche='#14212F', pantalla='#BFE1F6', papel='#F3F5F8', linterna='#FFD84A')
PEOPLE = ['#E8CFA6', '#C6A6FF', '#8FE388', '#7AA7FF', '#A3B5CC', '#4FD6C1', '#D9E88A', '#35BDEB']
# Darker figures, for the logo on light backgrounds.
ON_LIGHT = ['#7A5BC7', '#1F7F76']


def person(cx, r, top, bottom=226, q=6):
    return (f'M{cx-r} {top+r}A{r} {r} 0 0 1 {cx+r} {top+r}V{bottom-q}A{q} {q} 0 0 1 {cx+r-q} {bottom}'
            f'H{cx-r+q}A{q} {q} 0 0 1 {cx-r} {bottom-q}Z')


def screen(people, gap, left=18, right=238, top=30, bottom=184, radius=34, corner=6):
    d = f'M{left+radius} {top}H{right-radius}A{radius} {radius} 0 0 1 {right} {top+radius}V{bottom-corner}A{corner} {corner} 0 0 1 {right-corner} {bottom}'
    for cx, r, y in reversed(people):
        a = r + gap
        d += f'H{cx+a}V{y+r}A{a} {a} 0 0 0 {cx-a} {y+r}V{bottom}'
    return d + f'H{left+corner}A{corner} {corner} 0 0 1 {left} {bottom-corner}V{top+radius}A{radius} {radius} 0 0 1 {left+radius} {top}Z'


FULL = ([(80, 28, 138), (176, 28, 106)], 10)
SMALL = ([(76, 30, 140), (180, 30, 100)], 16)


def symbol(cut=FULL, colors=('#000',) * 3):
    people, gap = cut
    shapes = [screen(people, gap)] + [person(*p) for p in people]
    return ''.join(f'<path fill="{c}" d="{d}"/>' for c, d in zip(colors, shapes))


def svg(body, w=256, h=256, title='OpenParty'):
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}"><title>{title}</title>{body}</svg>\n'


WORD = json.loads((HERE / 'logo/wordmark.json').read_text())


def lockup(colors=('#000',) * 3, text='#000'):
    # The tails of the two p's reach the same floor as the people.
    word = f'<path fill="{text}" transform="translate(272 188)" d="{WORD["d"]}"/>'
    return symbol(FULL, colors) + word, round(272 + WORD['w'] + 18)


def main():
    out = HERE / 'logo'
    dark = (COLORS['pantalla'], PEOPLE[0], PEOPLE[1])
    light = (COLORS['sala'], *ON_LIGHT)
    for name, c, t in [('black', ('#000',) * 3, '#000'), ('white', ('#fff',) * 3, '#fff'),
                       ('on-dark', dark, COLORS['pantalla']), ('on-light', light, COLORS['sala'])]:
        (out / f'symbol-{name}.svg').write_text(svg(symbol(FULL, c)))
        body, width = lockup(c, t)
        (out / f'lockup-{name}.svg').write_text(svg(body, width))
    tile = f'<rect width="256" height="256" rx="58" fill="{COLORS["sala"]}"/>'
    (out / 'app-icon.svg').write_text(svg(tile + f'<g transform="translate(26 26) scale(.797)">{symbol(FULL, dark)}</g>'))
    (out / 'app-icon-small.svg').write_text(svg(tile + f'<g transform="translate(13 13) scale(.898)">{symbol(SMALL, dark)}</g>'))


if __name__ == '__main__':
    main()
