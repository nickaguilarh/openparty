// Draws every view with sample data: node design/build.mjs, then open design/index.html.
// Visual only. Nothing here runs in the extension yet.
import { writeFileSync } from 'node:fs';

const ICONS = {
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  micOff:
    '<path d="M9 9v2a3 3 0 0 0 5 2M15 10V6a3 3 0 0 0-6-1M5 11a7 7 0 0 0 11 6M19 11l-.5 3M12 18v3M4 4l16 16"/>',
  camera: '<rect x="3" y="6" width="12" height="12" rx="3"/><path d="M15 11l6-4v10l-6-4"/>',
  pip: '<path d="M21 11V7a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h5"/><rect x="13" y="14" width="8" height="6" rx="1.5"/>',
  back: '<path d="M10 5H5v5M5 5l7 7M19 12v5a2 2 0 0 1-2 2H9"/>',
  leave: '<path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4M15 8l4 4-4 4M19 12H9"/>',
  hang: '<path d="M3 15v-2c5-5 13-5 18 0v2l-5 1v-3c-3-1-5-1-8 0v3z"/>',
  gear: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  send: '<path d="M4 12l16-7-6 15-3-6z"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  chat: '<path d="M4 5h16v11H10l-5 4v-4H4z"/>',
  plus: '<path d="M12 6v12M6 12h12"/>',
  alert: '<path d="M12 4l9 16H3zM12 10v4M12 17v.5"/>',
};
const icon = (name) =>
  `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
const button = (text, name = '', cls = '', extra = '') =>
  `<button type="button" class="${cls}" ${extra}>${name && icon(name)}${text}</button>`;
const iconButton = (label, name, extra = '') =>
  `<button type="button" aria-label="${label}" title="${label}" ${extra}>${icon(name)}</button>`;

const ME = { name: 'Tú', c: 'arena', h: 112 };
const MARA = { name: 'Mara', c: 'violeta', h: 128 };
const LEO = { name: 'Leo', c: 'verde', h: 118 };
const SOL = { name: 'Sol', c: 'azul', h: 132 };
const EIGHT = [
  ME,
  MARA,
  LEO,
  SOL,
  { name: 'Iris', c: 'acero' },
  { name: 'Teo', c: 'turquesa' },
  { name: 'Luz', c: 'lima' },
  { name: 'Bruno', c: 'cian' },
];
const FREE = { name: 'Invitar', empty: true };

// Stands in for a camera picture. The real view puts the person's video here.
const LOOKS = {
  arena: ['#c99673', '#14212f'],
  violeta: ['#8a5a3f', '#1c1512'],
  verde: ['#e3b796', '#6b4a32'],
};
const face = (
  c,
) => `<svg class="face" viewBox="0 0 78 128" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <rect width="78" height="128" fill="#2b4562"/><path d="M4 128c0-28 14-42 35-42s35 14 35 42" fill="var(--c)"/>
  <path d="M31 70h16v20H31z" fill="${LOOKS[c][0]}"/><ellipse cx="39" cy="54" rx="18" ry="23" fill="${LOOKS[c][0]}"/>
  <path d="M19 52c-2-20 8-28 20-28s22 8 20 28c-4-10-10-13-20-13s-16 3-20 13" fill="${LOOKS[c][1]}"/></svg>`;

function person(p) {
  const cls = [
    'person',
    p.empty && 'empty',
    p.cam && 'cam',
    p.speaking && 'speaking',
    p.loading && 'loading',
  ];
  const height = p.h && !p.cam ? `--tall:${p.h}px;` : '';
  const inside = p.empty ? icon('plus') : p.cam ? face(p.c) : `<b>${p.name[0]}</b>`;
  const label = p.empty ? 'Invitar' : `Opciones de ${p.name}`;
  return `<li class="${cls.filter(Boolean).join(' ')}" style="${height}--c:var(--${p.c ?? 'pantalla'})">
    <button type="button" class="figure" aria-label="${label}">${inside}</button>
    <span class="name">${p.name}</span>${p.state === undefined ? '' : `<span class="state">${p.state}</span>`}</li>`;
}
const people = (list, cls = '') => `<ul class="people ${cls}">${list.map(person).join('')}</ul>`;
const plain = (list) => list.map((p) => ({ ...p, h: undefined }));

const corner = `<div class="corner">${iconButton('Picture in Picture', 'pip')}${iconButton('Ajustes', 'gear')}</div>`;
const screen = (title, text, extra = '', top = corner) =>
  `<header class="screen">${top}<h1>${title}</h1><p>${text}</p>${extra}</header>`;
const LINES = [
  [ME, '¿listos?'],
  [MARA, 'sí, ya tengo canchita'],
  [LEO, 'dame un segundo'],
  [MARA, 'nadie cuente el final'],
];
const chat = (lines = LINES) => `<section class="chat" aria-label="Chat">
  <div class="lines">${lines.map(([p, t]) => `<p><b style="--c:var(--${p.c})">${p.name}</b> ${t}</p>`).join('') || '<p class="hint">Aquí aparecerá la conversación.</p>'}</div>
  <div class="write"><input aria-label="Escribe un mensaje" placeholder="Escribe un mensaje">${iconButton('Enviar', 'send')}</div></section>`;
const callBar = (cam) => `<nav class="bar" aria-label="Llamada">
  ${button('Micrófono', 'mic', '', 'aria-pressed="true"')}${button('Cámara', 'camera', '', `aria-pressed="${cam}"`)}
  ${button('Colgar', 'hang')}${button('Salir', 'leave')}</nav>`;
const quietBar = `<nav class="bar single" aria-label="Fiesta">${button('Entrar a la llamada', 'mic', 'main')}${button('Salir', 'leave')}</nav>`;
const area = (id, label, value, rows = 3) => `<div class="field"><label for="${id}">${label}</label>
  <textarea id="${id}" rows="${rows}" spellcheck="false">${value}</textarea></div>`;
const toggle = (label, on) =>
  `<label class="switch">${label}<input type="checkbox" ${on ? 'checked' : ''}></label>`;

const CODE = 'op1.r.Zm9ybWF0by1kZS1lamVtcGxvLW5vLWVzLXVuLWNvZGlnby1yZWFs';
const COLORS = ['arena', 'violeta', 'verde', 'azul', 'acero', 'turquesa', 'lima', 'cian'];
const profile = (id) => `<fieldset class="panel"><legend class="only-read">Tu perfil</legend>
  <div class="field"><label for="${id}-name">Apodo</label><div class="inline"><input id="${id}-name" value="Nico">${button('Elegir foto')}</div></div>
  <div class="field"><span>Tu lugar en la fila</span><div class="seats">${COLORS.map(
    (c, i) =>
      `<input type="radio" name="${id}-c" aria-label="${c}" style="--c:var(--${c})" ${i ? '' : 'checked'}>`,
  ).join('')}</div></div>
  <p class="hint">Se guarda solo en este dispositivo. Lo ven las personas de tu fiesta.</p></fieldset>`;
const privacy = `<details><summary>Quién puede ver tu dirección IP</summary><p class="hint">Las personas de la fiesta, los relays públicos y el servidor STUN. Los relays y el servidor no pueden ver tu chat, tus videos ni tus llamadas.</p></details>`;

const film = (
  inside,
) => `<div class="film"><svg viewBox="0 0 960 540" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <rect width="960" height="540" fill="#51677d"/><circle cx="640" cy="210" r="62" fill="#e9dcc0"/>
  <path d="M0 330l170-120 150 110 190-160 210 180 110-80 130 100v180H0z" fill="#33485c"/>
  <path d="M0 420c200-60 380 20 560-10s280-30 400 10v120H0z" fill="#1f2f3e"/></svg>${inside}</div>`;
const pip = (
  list,
  top = '',
  cls = '',
  cam = false,
) => `<div class="op pip ${cls}">${top && `<div class="top"><p>${top}</p></div>`}
  ${people(list)}<div class="tools">${iconButton('Micrófono', 'mic', 'aria-pressed="true"')}${iconButton('Cámara', 'camera', `aria-pressed="${cam}"`)}${iconButton('Volver a la ventana', 'back')}</div></div>`;
const said = (p, text) => `<b style="--c:var(--${p.c})">${p.name}</b> ${text}`;

const view = (
  title,
  w,
  h,
  html,
  note = '',
) => `<figure class="view" style="width:${w}px"><figcaption><h3>${title}</h3>${note && `<p>${note}</p>`}</figcaption>
  <div class="frame" style="height:${h ? `${h}px` : 'auto'}">${html}</div></figure>`;
const room = (title, html, note) =>
  view(title, 400, 760, `<div class="op window">${html}</div>`, note);
const popup = (title, html) => view(title, 300, 0, `<div class="op popup">${html}</div>`);
const group = (id, title, views) =>
  `<section id="${id}"><h2>${title}</h2><div class="views">${views.join('')}</div></section>`;

const logo = '<img src="../brand/logo/lockup-on-dark.svg" alt="OpenParty" height="30">';
const cams = [
  { ...ME, cam: true },
  { ...MARA, cam: true, speaking: true },
  { ...LEO, cam: true },
];

const groups = [
  [
    'pip',
    'Picture in Picture',
    [
      view(
        'Sobre la película',
        960,
        540,
        film(
          `<div class="float">${pip(cams, said(MARA, 'nadie cuente el final'), '', true)}</div>`,
        ),
        'Tus amigos flotan delante de la película. El último mensaje aparece arriba.',
      ),
      view('Con cámaras', 360, 220, pip(cams, said(MARA, 'nadie cuente el final'), '', true)),
      view('Solo voz', 360, 220, pip(plain([ME, { ...MARA, speaking: true }, LEO, SOL]))),
      view(
        'Alguien carga',
        360,
        220,
        pip(plain([ME, MARA, { ...LEO, loading: true }]), 'Esperando a Leo'),
      ),
      view('Al pasar el cursor', 360, 220, pip(cams, said(LEO, 'jajaja'), 'active', true)),
    ],
  ],
  [
    'sala',
    'Ventana de la fiesta',
    [
      room(
        'Esperando amigos',
        screen(
          'Guarda un lugar a tus amigos',
          'Envía la invitación en privado. Quien la tenga puede entrar.',
          button('Copiar invitación', '', 'main'),
        ) +
          people([ME, FREE, FREE, FREE]) +
          chat([]) +
          quietBar,
      ),
      room(
        'Reproduciendo',
        screen('Viendo juntos', 'Todos van en el mismo segundo.') +
          people([ME, MARA, LEO, FREE]) +
          chat() +
          quietBar,
      ),
      room(
        'Llamada con cámaras',
        screen('Viendo juntos', 'Habla Mara. La película baja de volumen.') +
          people(cams) +
          chat() +
          callBar(true),
      ),
      room(
        'Alguien carga',
        screen(
          'Esperando a Leo',
          'Seguimos en cuanto cargue.',
          button('Continuar igual', '', 'main'),
        ) +
          people([
            { ...ME, state: 'Listo' },
            { ...MARA, state: 'Lista' },
            { ...LEO, loading: true, state: 'Cargando' },
            { ...FREE, state: '' },
          ]) +
          chat() +
          callBar(false),
      ),
      room(
        'Ocho personas',
        screen('Fila completa', 'Viendo juntos.') +
          people(plain(EIGHT), 'rows') +
          chat() +
          callBar(false),
      ),
      room(
        'Opciones de una persona',
        screen('En pausa', 'Leo pausó en 24:08.') +
          people([ME, MARA, LEO, FREE]) +
          `<section class="panel" aria-label="Leo"><h2>Leo</h2><div class="field"><label for="vol">Volumen de Leo</label><input id="vol" type="range" value="80"></div><div class="pair">${button('Silenciar', 'micOff', '')}${button('Sacar de la fiesta')}</div></section>` +
          chat(LINES.slice(0, 2)) +
          callBar(false),
      ),
      room(
        'Falta abrir el video',
        screen(
          'La fiesta ya empezó',
          'Están viendo un video en YouTube.',
          button('Abrir el video', '', 'main'),
        ) +
          people([
            { ...ME, loading: true, state: 'Sin video' },
            { ...MARA, state: 'Lista' },
            { ...LEO, state: 'Listo' },
            { ...FREE, state: '' },
          ]) +
          chat(LINES.slice(0, 2)) +
          quietBar,
      ),
      room(
        'Falla la conexión',
        screen('No pudimos conectarte', 'Una de las redes bloquea la conexión directa.') +
          people([ME, { ...FREE, name: 'Mara' }]) +
          `<p class="alert" role="alert">${icon('alert')}<span>Prueba con otra red, como la de tu celular. También puedes agregar un servidor TURN en Ajustes.</span></p><div class="push"></div>${button('Intentar de nuevo', '', 'main wide')}${button('Abrir Ajustes', 'gear', 'wide')}`,
      ),
    ],
  ],
  [
    'entrar',
    'Entrar y configurar',
    [
      room(
        'Iniciar una fiesta',
        screen('Elige tu lugar', 'Así te verán tus amigos.', '', '') +
          people([
            { ...ME, name: 'Nico' },
            { ...FREE, name: 'Libre' },
            { ...FREE, name: 'Libre' },
          ]) +
          profile('a') +
          privacy +
          `<div class="push"></div>${button('Iniciar fiesta', '', 'main wide')}${button('Usar códigos manuales', '', 'plain wide')}`,
      ),
      room(
        'Unirme',
        screen('Te guardaron un lugar', 'Pega la invitación que recibiste.', '', '') +
          people([
            { ...ME, name: 'Nico' },
            { ...FREE, name: 'Libre' },
          ]) +
          area('join', 'Enlace o código de invitación', CODE, 2) +
          profile('b') +
          `<div class="push"></div>${button('Unirme', '', 'main wide')}`,
      ),
      room(
        'Códigos manuales',
        screen('Invita con códigos', 'Intercambias dos códigos con cada amigo.') +
          people([ME, FREE]) +
          `<ol class="steps panel"><li>${area('m1', '1. Envía este código a tu amigo', CODE)}${button('Copiar código', '', 'main')}</li><li>${area('m2', '2. Pega el código que te devuelva', '')}${button('Conectar')}</li></ol>`,
      ),
      room(
        'Código de respuesta',
        screen('Devuelve este código', 'Tu anfitrión lo pega para dejarte entrar.') +
          people([ME, { ...FREE, name: 'Anfitrión' }]) +
          `<section class="panel">${area('r1', 'Tu código. Funciona una sola vez', CODE, 4)}${button('Copiar código', '', 'main')}</section>`,
      ),
      view(
        'Ajustes',
        400,
        0,
        `<div class="op window"><div class="title"><h1>Ajustes</h1>${iconButton('Cerrar ajustes', 'close')}</div>
      <section class="panel"><h2>Fiesta</h2>${toggle('Solo el anfitrión controla el video')}${toggle('Mostrar el chat sobre el video', true)}${toggle('Bajar la película cuando alguien habla', true)}${toggle('Pulsar Espacio para hablar')}</section>
      <section class="panel"><h2>Dispositivos</h2><div class="field"><label for="d1">Micrófono</label><select id="d1"><option>Micrófono del equipo</option></select></div><div class="field"><label for="d2">Cámara</label><select id="d2"><option>Cámara del equipo</option></select></div></section>
      <details class="panel" open><summary>Red</summary><p class="hint">Déjalo vacío para usar los valores predeterminados. Se aplica en tu próxima fiesta.</p>${area('n1', 'Relays, uno por línea', '', 2)}
      <div class="field"><label for="n2">Servidor STUN</label><input id="n2" placeholder="stun:"></div><div class="field"><label for="n3">Servidor TURN, para redes estrictas</label><input id="n3" placeholder="turn:"></div>
      <div class="pair"><div class="field"><label for="n4">Usuario TURN</label><input id="n4"></div><div class="field"><label for="n5">Contraseña TURN</label><input id="n5" type="password"></div></div></details>
      ${button('Guardar', '', 'main wide')}</div>`,
      ),
    ],
  ],
  [
    'popup',
    'Menú de la extensión',
    [
      popup(
        'Con un video',
        `${logo}<p>Hay un video en YouTube.</p>${button('Iniciar una fiesta aquí', '', 'main')}${button('Unirme a una fiesta')}`,
      ),
      popup(
        'Con una invitación',
        `${logo}<h2>Te guardaron un lugar</h2>${button('Unirme a la fiesta', '', 'main')}`,
      ),
      popup(
        'Sin video',
        `${logo}<p>Abre una página con un video para iniciar una fiesta.</p>${button('Unirme a una fiesta', '', 'main')}`,
      ),
    ],
  ],
  [
    'chat',
    'Chat sobre el video',
    [
      view(
        'Abierto',
        960,
        540,
        film(`<section class="op over side" aria-label="OpenParty"><header><h2>Esperando a Leo</h2>${iconButton('Cerrar chat', 'close')}</header>
      <div class="mini" role="img" aria-label="Tú y Mara están listos. Leo está cargando.">${[ME, MARA, LEO].map((p, i) => `<i class="${i === 2 ? 'low' : ''}" style="--c:var(--${p.c})">${p.name[0]}</i>`).join('')}</div>${chat()}</section>`),
      ),
      view(
        'Cerrado, con dos mensajes sin leer',
        960,
        540,
        film(
          `<div class="op bubble corner-spot">${iconButton('Abrir chat, 2 sin leer', 'chat')}<span aria-hidden="true">2</span></div>`,
        ),
      ),
    ],
  ],
  [
    'invitacion',
    'Página de invitación',
    ['Escritorio', 'Celular'].map((t, i) =>
      view(
        t,
        i ? 390 : 1100,
        0,
        `<div class="op join ${i ? 'narrow' : ''}">
    <div><h1>Te guardaron un lugar</h1><ol><li>Instala la extensión OpenParty en tu computadora, si no la tienes.</li><li>Quédate en esta página y haz clic en el icono de OpenParty.</li><li>Elige Unirme a la fiesta.</li></ol></div>
    <div><div class="screen"></div>${people([
      { ...ME, h: 150, name: 'Mara', c: 'violeta' },
      { ...FREE, name: 'Tú' },
      { ...LEO, h: 162 },
    ])}</div></div>`,
      ),
    ),
  ],
];

const page = `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>OpenParty, vistas</title>
<link rel="stylesheet" href="../apps/extension/src/ui/style.css"><link rel="stylesheet" href="gallery.css"></head><body>
<header class="head"><img src="../brand/logo/lockup-on-light.svg" alt="OpenParty" height="44"><nav>${groups.map(([id, t]) => `<a href="#${id}">${t}</a>`).join('')}</nav></header>
<main>${groups.map((g) => group(...g)).join('')}</main></body></html>`;
writeFileSync(new URL('index.html', import.meta.url), page.replace(/[ \t]+$/gm, ''));
