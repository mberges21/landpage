// Technical rider generator: the gear chosen for a show (?set=…) rebuilds the whole rider: requirements,
// input list, cables, power, stage plot, signal flow and (in the editor) the load-out checklist.
// Public pages have no setup panel or checklist; those live only in the unlinked editor page, so a missing
// element is a quiet no-op instead of an error. No inline scripts (CSP).
const es = document.documentElement.lang === 'es';
const t = (a, b) => (es ? a : b);
const NOOP = { innerHTML: '', textContent: '', value: '', hidden: true, style: {}, addEventListener() {}, setAttribute() {}, select() {} };
const $ = s => document.querySelector(s) || NOOP;
const $$ = s => [...document.querySelectorAll(s)];
const EDIT = document.body.dataset.mode === 'edit';
const SKEY = 'rider-setup-v1';

// ── the gear (?set= codes) ─────────────────────────────────────────────────────
const KEYS = ['gt', 'ro', 'rv', 'nd', 'mt', 'hy', 'bf', 'dt', 'p2', 'x1', 'ks', 'am'];
const FULL = { fl: 3, gt: 1, ro: 0, rv: 1, nd: 1, mt: 1, hy: 0, bf: 0, dt: 1, p2: 1, x1: 1, ks: 1, am: 1 };
const MIN = { fl: 0, gt: 0, ro: 0, rv: 0, nd: 0, mt: 0, hy: 0, bf: 0, dt: 0, p2: 1, x1: 0, ks: 0, am: 0 };
const NAME = {
  gt: t('Guitarra Godin', 'Godin guitar'), ro: 'Ronroco', rv: 'Prophet Rev2', nd: 'Nord Drum 3P', mt: 'Moog Minitaur',
  hy: 'ASM Hydrasynth', bf: 'Waldorf Blofeld', dt: 'Digitakt', p2: 'Push 2', x1: 'Traktor X1 MK3', ks: 'KeyStep 37', am: 'Ampero Control',
};
const SHORT = { rv: 'Rev2', nd: 'Nord Drum 3P', mt: 'Minitaur', hy: 'Hydrasynth', bf: 'Blofeld' };
const SYNTHS = ['rv', 'nd', 'mt', 'hy', 'bf'];          // MIDI DIN from the splitter, audio into the OctoPre
const flName = n => (n === 1 ? t('1 flauta', '1 flute') : t(n + ' flautas', n + ' flutes'));
const WORD = es ? ['', 'una', 'dos', 'tres'] : ['', 'one', 'two', 'three'];

function readSet() {
  let p = new URLSearchParams(location.search).get('set');
  if (p === null && EDIT) { try { p = localStorage.getItem(SKEY); } catch { p = null; } }
  if (p === null) return { ...FULL };
  const s = { fl: 0 };
  KEYS.forEach(k => { s[k] = 0; });
  p.split('.').forEach(c => {
    const m = /^fl([0-3])$/.exec(c);
    if (m) s.fl = Number(m[1]);
    else if (KEYS.includes(c)) s[c] = 1;
  });
  return s;
}
const setString = s => [s.fl ? 'fl' + s.fl : '', ...KEYS.filter(k => s[k])].filter(Boolean).join('.') || 'none';

// ── what the choice implies ────────────────────────────────────────────────────
function derive(s) {
  const d = {};
  d.din = SYNTHS.filter(k => s[k]);
  d.ks = !!(s.ks || d.din.length);                // the KeyStep is the MIDI interface for the synths
  d.ksForced = !s.ks && d.din.length > 0;
  d.op = d.din.length > 0;
  d.sp = d.din.length >= 2;
  d.ab = !!(s.gt && s.ro);                         // guitar + ronroco share the Hi-Z input through an A/B pedal
  d.usb = [['ks', d.ks], ['x1', s.x1], ['p2', s.p2], ['dt', s.dt]].filter(x => x[1]).map(x => x[0]);
  d.hub = d.usb.length >= 2;
  d.sideN = ['rv', 'mt', 'hy', 'bf'].filter(k => s[k]).length;
  d.side = d.sideN > 0;
  d.sideSize = d.sideN > 2 ? '120 × 60' : '60 × 60';
  d.micIn = s.gt || s.ro ? 2 : 1;
  // OctoPre: 8 line inputs; if the stereo synths overflow it, the Blofeld goes mono
  const w = { rv: 2, nd: 2, mt: 1, hy: 2, bf: 2 };
  if (d.din.reduce((a, k) => a + w[k], 0) > 8) { w.bf = 1; d.bfMono = true; }
  d.w = w;
  d.oct = {};
  let ch = 1;
  d.din.forEach(k => { d.oct[k] = w[k] === 1 ? 'In ' + ch : 'In ' + ch + '–' + (ch + 1); ch += w[k]; });
  d.adat = ch - 1;
  d.onTable = 2 + ['p2', 'x1', 'dt', 'nd'].filter(k => s[k]).length + (d.ks ? 1 : 0);
  d.small = d.onTable <= 3 && !d.op;
  d.sockets = 2 + ['rv', 'nd', 'dt', 'mt', 'hy', 'bf', 'p2'].filter(k => s[k]).length + (d.op ? 1 : 0) + (d.hub ? 1 : 0) + (d.sp ? 1 : 0);
  d.strip = Math.max(4, d.sockets + 2);
  d.extras = (s.fl ? 1 : 0) + KEYS.filter(k => s[k]).length;
  return d;
}

const join = arr => (arr.length < 2 ? arr.join('') : arr.slice(0, -1).join(', ') + t(' y ', ' and ') + arr[arr.length - 1]);
const TRS = t('TRS 1/4" balanceado', 'Balanced 1/4" TRS');
const row = cells => '<tr>' + cells.map((c, i) => (i === 0 ? '<td class="n">' + c + '</td>' : '<td>' + c + '</td>')).join('') + '</tr>';
const plain = cells => '<tr>' + cells.map(c => '<td>' + c + '</td>').join('') + '</tr>';
const opt = w => ' <span class="opt">' + w + '</span>';
const chip = (cls, w) => '<span class="chip c-' + cls + '">' + w + '</span>';

// ── signal-flow diagram, drawn for exactly the gear on stage ──────────────────
function flowSVG(s, d) {
  const o = [];
  const MONO = 'DM Mono, monospace';
  const box = (x, y, w, h, title, subs, o2 = {}) => {
    o.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="3" fill="var(--card)" stroke="${o2.stroke || 'currentColor'}" stroke-width="${o2.bold ? 2.5 : 1.5}"/>`);
    const ty = o2.top ? y + 26 : y + h / 2 - (subs.length ? 4 + 7 * (subs.length - 1) : -5);
    o.push(`<text x="${x + w / 2}" y="${ty}" text-anchor="middle" font-weight="600" font-size="${o2.bold ? 15 : 13}">${title}</text>`);
    subs.forEach((sub, i) => o.push(`<text x="${x + w / 2}" y="${ty + 16 + 14 * i}" text-anchor="middle" font-size="11" fill="var(--clay)">${sub}</text>`));
  };
  const path = (pts, color, mk, kind) => {
    const style = kind === 'adat' ? ' stroke-width="3" stroke-dasharray="2 4" stroke-linecap="round"'
      : kind === 'usb' ? ' stroke-width="2" stroke-dasharray="6 4"'
      : kind === 'bt' ? ' stroke-width="2" stroke-dasharray="1 5" stroke-linecap="round"' : ' stroke-width="2.5"';
    o.push(`<polyline points="${pts.map(p => p.join(',')).join(' ')}" fill="none" stroke="${color}"${style}${mk ? ` marker-end="url(#f${mk})"` : ''}/>`);
  };
  const lab = (x, y, txt, color, anchor = 'middle') => o.push(`<text x="${x}" y="${y}" text-anchor="${anchor}" font-size="11" fill="${color}" font-family="${MONO}">${txt}</text>`);
  const A = 'var(--audio)', M = 'var(--midi)', U = 'var(--usb)';

  // left column: what plugs into the Apollo or the OctoPre
  const midiSub = k => (k === 'nd' ? 'MIDI Ch. 15' : d.sp ? t('MIDI por splitter', 'MIDI via splitter') : t('MIDI directo', 'direct MIDI'));
  const rows = [];
  if (s.gt) rows.push({ k: 'gt', title: NAME.gt, subs: [t('jack de instrumento', 'instrument jack')] });
  if (s.ro) rows.push({ k: 'ro', title: 'Ronroco', subs: [t('jack de instrumento', 'instrument jack')] });
  if (s.fl) rows.push({ k: 'fl', title: flName(s.fl), subs: [t('Shure MV7 · sin phantom', 'Shure MV7 · no phantom')] });
  d.din.forEach(k => rows.push({ k, title: k === 'rv' ? 'Prophet Rev2' : SHORT[k], subs: [(d.w[k] === 1 ? 'mono · ' : '') + midiSub(k)] }));
  const Y = {};
  rows.forEach((r, i) => { r.y = 30 + i * 80; Y[r.k] = r.y + 25; box(30, r.y, 160, 50, r.title, r.subs); });
  const lastBottom = rows.length ? rows[rows.length - 1].y + 50 : 30;
  const apTop = 30, apBot = Math.max(lastBottom, 300), apMid = (apTop + apBot) / 2;

  // guitar / ronroco → Hi-Z (through the A/B pedal when both come)
  if (d.ab) {
    const cy = (Y.gt + Y.ro) / 2;
    box(280, cy - 25, 140, 50, t('Pedal A/B', 'A/B pedal'), [t('elige instrumento', 'picks the instrument')], { stroke: A });
    path([[190, Y.gt], [240, Y.gt], [240, cy - 8], [278, cy - 8]], A, 'A');
    path([[190, Y.ro], [240, Y.ro], [240, cy + 8], [278, cy + 8]], A, 'A');
    path([[420, cy], [498, cy]], A, 'A');
    lab(459, cy - 8, 'Hi-Z', A);
    lab(215, Y.gt - 8, 'A', A); lab(215, Y.ro - 8, 'B', A);
  } else {
    ['gt', 'ro'].forEach(k => { if (s[k]) { path([[190, Y[k]], [498, Y[k]]], A, 'A'); lab(345, Y[k] - 8, 'TS · Apollo Hi-Z (In 1)', A); } });
  }
  if (s.fl) { path([[190, Y.fl], [498, Y.fl]], A, 'A'); lab(345, Y.fl - 8, 'XLR · Apollo In ' + d.micIn, A); }

  // synths → OctoPre → ADAT → Apollo
  if (d.op) {
    const top = Y[d.din[0]] - 25, bot = Math.max(Y[d.din[d.din.length - 1]] + 25, top + 150);
    box(280, top, 140, bot - top, 'OctoPre', [t('8 entradas de línea', '8 line inputs'), d.adat + ' ' + t('en uso', 'in use') + ' · ADAT out'], { bold: true, top: true });
    lab(350, bot - 14, t('reloj maestro', 'clock master'), 'var(--clay)');
    d.din.forEach(k => { path([[190, Y[k]], [278, Y[k]]], A, 'A'); lab(234, Y[k] - 8, d.oct[k], A); });
    const ay = (top + bot) / 2;
    path([[420, ay], [498, ay]], A, 'A', 'adat');
    lab(459, ay - 9, 'ADAT', A); lab(459, ay + 19, t('óptico', 'optical'), A);
  }

  // Apollo, Mac, outputs
  const con = (s.fl || s.gt || s.ro) ? join([s.fl ? t('flautas', 'flutes') : '', s.gt ? t('guitarra', 'guitar') : '', s.ro ? 'ronroco' : ''].filter(Boolean)) : t('Live + sintes', 'Live + synths');
  box(500, apTop, 150, apBot - apTop, 'UA Apollo', ['UA Console:', con, t('sin latencia', 'zero latency')], { bold: true, top: true });
  if (d.op) { lab(575, apBot - 30, '+ ADAT ' + (d.adat > 1 ? '1–' + d.adat : '1'), 'var(--clay)'); lab(575, apBot - 14, t('reloj: ADAT', 'clock: ADAT'), 'var(--clay)'); }
  const macTop = apMid - 50, macBot = apMid + 50;
  box(720, macTop, 130, 100, 'Mac M1', ['Ableton Live 12', 'Serum · M4L · ALQUIMIA'].concat(s.dt ? ['Overbridge (Digitakt)'] : []), { bold: true });
  path([[650, apMid], [718, apMid]], U, 'U', 'usb'); lab(684, apMid - 8, 'TB', U);
  box(880, apTop + 20, 110, 56, 'FOH', ['2 × TRS 1/4"']);
  path([[650, apTop + 48], [878, apTop + 48]], A, 'A'); lab(764, apTop + 40, 'Monitor L/R · TRS 1/4"', A);
  const hpY = apBot - 76;
  box(880, hpY, 110, 56, t('Audífonos', 'Headphones'), ['AIAIAI · W+ Link']);
  path([[650, hpY + 28], [878, hpY + 28]], A, 'A'); lab(764, hpY + 20, t('mezcla de escucha', 'monitor mix'), A);

  // controllers row, hub, Ampero, MIDI
  const ctrlY = apBot + 150;
  const CT = { ks: ['KeyStep 37', 'MIDI Thru = On'], x1: ['Traktor X1 MK3', 'FX · RESCUE'], p2: ['Push 2', 'encoders · clips'], dt: ['Digitakt', t('audio + MIDI por USB', 'audio + MIDI over USB')] };
  const CX = {};
  d.usb.forEach((k, i) => { const x = 30 + i * 190; CX[k] = x + 80; box(x, ctrlY, 160, 56, CT[k][0], [CT[k][1]]); });
  if (d.usb.length) {
    const hubY = ctrlY - 110, busY = ctrlY - 25, x0 = Math.min(...d.usb.map(k => CX[k]));
    box(705, hubY, 160, 44, d.hub ? t('Hub USB 3', 'USB 3 hub') : t('USB directo', 'Direct USB'), []);
    path([[785, hubY], [785, macBot + 2]], U, 'U', 'usb'); lab(793, (hubY + macBot) / 2, 'USB', U, 'start');
    d.usb.forEach(k => path([[CX[k], ctrlY], [CX[k], busY]], U, null, 'usb'));
    path([[x0, busY], [785, busY], [785, hubY + 46]], U, 'U', 'usb');
    lab((x0 + 785) / 2, busY - 8, 'USB', U);
  }
  if (s.am) {
    const amY = ctrlY - 110;
    box(880, amY, 110, 56, 'Ampero Ctrl', [t('pedales + exp.', 'pedals + exp.')]);
    path([[935, amY], [935, amY - 28], [830, amY - 28], [830, macBot + 2]], U, 'U', 'bt');
    lab(884, amY - 36, 'Bluetooth MIDI', U);
  }
  if (d.din.length) {
    const lanes = d.din.map((k, i) => -14 - 14 * i);
    if (d.sp) {
      const spY = ctrlY - 110;
      box(30, spY, 160, 44, 'MIDI Splitter', [t('1 entrada → ' + d.din.length + ' salidas', '1 in → ' + d.din.length + ' outs')], { stroke: M });
      path([[60, ctrlY], [60, spY + 46]], M, 'M'); lab(66, ctrlY - 12, 'DIN', M, 'start');
      d.din.forEach((k, i) => { const yy = spY + 8 + (28 / Math.max(1, d.din.length - 1)) * i; path([[30, yy], [lanes[i], yy], [lanes[i], Y[k]], [28, Y[k]]], M, 'M'); });
    } else {
      const k = d.din[0];
      path([[30, ctrlY + 28], [lanes[0], ctrlY + 28], [lanes[0], Y[k]], [28, Y[k]]], M, 'M');
      lab(lanes[0] - 6, (Y[k] + ctrlY) / 2, 'DIN', M, 'end');
    }
  }
  const H = ctrlY + (d.usb.length ? 76 : 20);
  const left = -40 - 14 * Math.max(1, d.din.length);
  const defs = '<defs>' + [['A', A], ['M', M], ['U', U]].map(([n, c]) => `<marker id="f${n}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="${c}"/></marker>`).join('') + '</defs>';
  return { viewBox: `${left} 0 ${1000 - left} ${H}`, html: defs + `<g font-family="Outfit, sans-serif" font-size="13" fill="currentColor">${o.join('')}</g>` };
}

// ── render ─────────────────────────────────────────────────────────────────────
function render(s) {
  const d = derive(s);

  // cover lead
  const live = [];
  if (s.fl) live.push(s.fl === 1 ? t('una flauta', 'one flute') : t(WORD[s.fl] + ' flautas (con un solo micrófono)', WORD[s.fl] + ' flutes (on a single mic)'));
  if (s.gt) live.push(t('una guitarra Godin', 'a Godin guitar'));
  if (s.ro) live.push(t('un ronroco', 'a ronroco'));
  const hw = ['rv', 'nd', 'mt', 'hy', 'bf', 'dt'].filter(k => s[k]).map(k => NAME[k]);
  $('#rd-lead').innerHTML =
    t('Un solo artista', 'One artist') + (live.length ? ': ' + join(live) + t(' en vivo', ' played live') : '') +
    t(' sobre Ableton Live', ' over Ableton Live') + (hw.length ? t(', con ', ', with ') + join(hw) + t(' en el escenario', ' on stage') : '') + '. ' +
    t('Todo se mezcla en el escenario dentro de un UA Apollo; a la mesa de FOH le llega una <b>salida estéreo L/R</b>.',
      'Everything is mixed on stage inside a UA Apollo; front of house receives one <b>stereo L/R feed</b>.');

  // facts
  const table = d.small ? '120 × 60 cm' : '180 × 80 cm';
  const setup = d.extras <= 3 ? [15, 30] : [30, 45];
  $('#rd-facts').innerHTML = [
    [t('Artistas', 'Performers'), '1'],
    [t('A FOH', 'To FOH'), t('2 × TRS 1/4" balanceado (L/R)', '2 × balanced 1/4" TRS (L/R)')],
    [t('Corriente', 'Power'), t('Regleta de ' + d.strip + ' tomas con tierra', d.strip + '-socket grounded power strip')],
    [t('Mesas', 'Tables'), table + (d.side ? t(' + lateral ' + d.sideSize + ' cm', ' + ' + d.sideSize + ' cm side table') : '')],
    [t('Prueba de sonido', 'Soundcheck'), t(setup[0] + ' min de montaje + ' + setup[1] + ' min', setup[0] + ' min set-up + ' + setup[1] + ' min')],
  ].map(f => '<div><small>' + f[0] + '</small><b>' + f[1] + '</b></div>').join('');

  // summary of the setup
  const chosen = ['Mac M1', 'UA Apollo'];
  if (s.fl) chosen.push(flName(s.fl) + ' + Shure MV7');
  KEYS.forEach(k => { if (s[k]) chosen.push(NAME[k]); });
  if (d.ksForced) chosen.push(NAME.ks + t(' (interfaz MIDI)', ' (MIDI interface)'));
  $('#rd-summary').textContent = chosen.join(' · ');
  const auto = [];
  if (d.op) auto.push(t('OctoPre (' + d.adat + ' de 8 entradas)', 'OctoPre (' + d.adat + ' of 8 inputs)'));
  if (d.ksForced) auto.push(t('KeyStep 37 como interfaz MIDI', 'KeyStep 37 as MIDI interface'));
  if (d.sp) auto.push(t('MIDI splitter (' + d.din.length + ' salidas)', 'MIDI splitter (' + d.din.length + ' outs)'));
  if (d.ab) auto.push(t('pedal A/B para guitarra y ronroco', 'A/B pedal for guitar and ronroco'));
  if (d.hub) auto.push(t('hub USB 3', 'USB 3 hub'));
  if (d.side) auto.push(t('mesa lateral ' + d.sideSize, d.sideSize + ' side table'));
  $('#rd-auto').textContent = (auto.length ? t('Se añade solo: ', 'Added automatically: ') + auto.join(' · ') + '.' : t('Nada extra que añadir.', 'Nothing extra needed.')) +
    (d.bfMono ? t(' El OctoPre se llena: el Blofeld va en mono.', ' The OctoPre is full: the Blofeld goes mono.') : '');

  // venue requirements
  const stage = [t('<b>Mesa firme de ' + table + '</b>, de 90 a 100 cm de alto (toco de pie)', '<b>Sturdy ' + table + ' table</b>, 90–100 cm high (I play standing)')];
  if (d.side) stage.push(t('<b>Mesa lateral</b> de unos ' + d.sideSize + ' cm a la misma altura, para sintetizadores de mesa', '<b>Side table</b>, about ' + d.sideSize + ' cm at the same height, for desktop synths'));
  if (s.fl) stage.push(t('<b>Pie de micrófono con boom</b>, firme (el Shure MV7 pesa 0,55 kg)', '<b>Boom mic stand</b>, sturdy (the Shure MV7 weighs 0.55 kg)'));
  stage.push(t('<b>Regleta de ' + d.strip + ' tomas con tierra</b> detrás de la mesa, en un circuito separado de las luces', '<b>' + d.strip + '-socket grounded power strip</b> behind the table, on a circuit separate from lighting'));
  stage.push(t('<b>Sin cuña:</b> me monitoreo con audífonos inalámbricos desde el Apollo', '<b>No wedge:</b> I monitor on wireless headphones from the Apollo'));
  stage.push(t('Luz de trabajo suave sobre la mesa', 'Soft work light over the table'));
  const strings = s.gt || s.ro;
  const strName = s.gt && s.ro ? t('guitarra/ronroco', 'guitar/ronroco') : s.ro ? 'ronroco' : t('guitarra', 'guitar');
  const dryN = (s.fl ? 1 : 0) + (strings ? 1 : 0);
  const dryWhat = join([s.fl ? t('flauta', 'flute') : '', strings ? strName : ''].filter(Boolean));
  const sound = [
    t('<b>2 canales de línea</b> en el multipar', '<b>2 line channels</b> on the stage box') +
      (dryN ? t(' (hasta ' + (2 + dryN) + ' si FOH quiere ' + dryWhat + ' aparte)', ' (up to ' + (2 + dryN) + ' if FOH wants ' + dryWhat + ' separately)') : ''),
    t('Mis salidas son <b>TRS 1/4" balanceadas</b>; llevo cables TRS → XLR macho', 'My outputs are <b>balanced 1/4" TRS</b>; I bring TRS → male XLR cables'),
    t('2 cajas DI, solo si el multipar está a más de 10 m o hay zumbido', '2 DI boxes, only if the stage box is more than 10 m away or there is hum'),
    t('Técnico de FOH durante la prueba de sonido y el show', 'FOH engineer during soundcheck and show'),
    t('PA estéreo con subgraves: el set es electrónico, de 104 BPM en adelante', 'Stereo PA with subs: the set is electronic, 104 BPM and up'),
    t(setup[0] + ' min de montaje en el escenario y ' + setup[1] + ' min de prueba de sonido', setup[0] + ' min on-stage set-up and ' + setup[1] + ' min soundcheck'),
  ];
  $('#rd-req-stage').innerHTML = stage.map(x => '<li>' + x + '</li>').join('');
  $('#rd-req-sound').innerHTML = sound.map(x => '<li>' + x + '</li>').join('');

  // input list
  const line = t('Nivel de línea, +4 dBu. Sin phantom.', 'Line level, +4 dBu. No phantom.');
  const ins = [row(['1', 'Main L (Apollo Monitor L)', TRS, line]), row(['2', 'Main R (Apollo Monitor R)', TRS, line])];
  let c = 3;
  if (s.fl) { ins.push(row([c + opt(t('opcional', 'optional')), t('Flauta seca (Apollo Line Out ' + c + ')', 'Dry flute (Apollo Line Out ' + c + ')'), TRS, t('Solo si FOH quiere la flauta aparte.', 'Only if FOH wants the flute separately.')])); c++; }
  if (strings) { ins.push(row([c + opt(t('opcional', 'optional')), t(strName.charAt(0).toUpperCase() + strName.slice(1) + ' seca (Apollo Line Out ' + c + ')', 'Dry ' + strName + ' (Apollo Line Out ' + c + ')'), TRS, t('Solo si FOH la quiere aparte.', 'Only if FOH wants it separately.')])); c++; }
  $('#rd-inputs').innerHTML = ins.join('');
  const on = [];
  if (d.ab) on.push(t('Apollo Hi-Z (In 1) guitarra Godin y ronroco por pedal A/B', 'Apollo Hi-Z (In 1) Godin guitar and ronroco via A/B pedal'));
  else if (s.gt) on.push(t('Apollo Hi-Z (In 1) guitarra Godin', 'Apollo Hi-Z (In 1) Godin guitar'));
  else if (s.ro) on.push(t('Apollo Hi-Z (In 1) ronroco', 'Apollo Hi-Z (In 1) ronroco'));
  if (s.fl) on.push(t('Apollo In ' + d.micIn + ' flautas (Shure MV7 por XLR, sin phantom)', 'Apollo In ' + d.micIn + ' flutes (Shure MV7 over XLR, no phantom)'));
  if (d.op) on.push('OctoPre ' + d.din.map(k => d.oct[k] + ' ' + SHORT[k] + (k === 'bf' && d.bfMono ? ' (mono)' : '')).join(' · ') + ' → ADAT → Apollo');
  if (s.dt) on.push(t('Digitakt por USB dentro de Live', 'Digitakt over USB inside Live'));
  if (!on.length) on.push(t('todo el sonido sale de Ableton Live a través del Apollo', 'all sound comes from Ableton Live through the Apollo'));
  $('#rd-onstage').textContent = t('En el escenario: ', 'On stage: ') + on.join(' · ') + '.';

  // cables
  const grp = (title, rows) => (rows.length ? '<tr class="group"><td colspan="4">' + title + '</td></tr>' + rows.join('') : '');
  const audio = [];
  if (s.fl) audio.push(row(['1', t('XLR hembra–macho, 5 m', 'XLR female–male, 5 m'), t('Shure MV7 (salida XLR) → Apollo In ' + d.micIn, 'Shure MV7 (XLR out) → Apollo In ' + d.micIn), chip('audio', 'audio')]));
  if (d.ab) {
    audio.push(row(['2', t('Cable de instrumento TS, 3–5 m', 'TS instrument cable, 3–5 m'), t('Guitarra Godin → pedal A/B (A) · ronroco → pedal A/B (B)', 'Godin guitar → A/B pedal (A) · ronroco → A/B pedal (B)'), chip('audio', 'audio')]));
    audio.push(row(['1', t('Cable de instrumento TS, 1 m', 'TS instrument cable, 1 m'), t('Pedal A/B (salida) → Apollo Hi-Z (frente)', 'A/B pedal (out) → Apollo Hi-Z (front)'), chip('audio', 'audio')]));
  } else if (s.gt || s.ro) {
    audio.push(row(['1', t('Cable de instrumento TS, 3–5 m', 'TS instrument cable, 3–5 m'), (s.gt ? NAME.gt : 'Ronroco') + t(' → Apollo Hi-Z (frente)', ' → Apollo Hi-Z (front)'), chip('audio', 'audio')]));
  }
  d.din.forEach(k => {
    const n = d.w[k];
    audio.push(row([String(n), t('Jack 6,35 mm TS–TS, ' + (k === 'rv' ? '2 m' : '1,5 m'), '1/4" TS–TS jack, ' + (k === 'rv' ? '2 m' : '1.5 m')),
      SHORT[k] + (n === 1 ? (k === 'mt' ? ' Out (mono)' : ' L (mono)') : ' L/R') + ' → OctoPre ' + d.oct[k], chip('audio', 'audio')]));
  });
  if (d.op) audio.push(row(['1', t('Óptico TOSLINK, 1 m', 'TOSLINK optical, 1 m'), 'OctoPre ADAT OUT → Apollo ADAT IN', chip('audio', 'ADAT')]));
  audio.push(row(['2', t('TRS 1/4" → XLR macho, 3 m', '1/4" TRS → male XLR, 3 m'), t('Apollo Monitor L/R → multipar / FOH', 'Apollo Monitor L/R → stage box / FOH'), chip('audio', 'audio')]));
  audio.push(row(['1', t('Cable del transmisor W+ Link + adaptador 6,35 mm', 'W+ Link transmitter cable + 1/4" adapter'), t('Salida de audífonos del Apollo → transmisor AIAIAI', 'Apollo headphone out → AIAIAI transmitter'), chip('audio', 'audio')]));
  const midi = [];
  const dinNames = d.din.map(k => SHORT[k]);
  if (d.din.length === 1) midi.push(row(['1', t('MIDI DIN 5 pines, 1–2 m', '5-pin MIDI DIN, 1–2 m'), 'KeyStep 37 MIDI OUT → ' + dinNames[0] + ' MIDI IN', chip('midi', 'MIDI')]));
  if (d.sp) {
    midi.push(row(['1', t('MIDI DIN 5 pines, 1 m', '5-pin MIDI DIN, 1 m'), 'KeyStep 37 MIDI OUT → splitter IN', chip('midi', 'MIDI')]));
    midi.push(row([String(d.din.length), t('MIDI DIN 5 pines, 1–2 m', '5-pin MIDI DIN, 1–2 m'), 'Splitter → ' + join(dinNames) + ' (MIDI IN)', chip('midi', 'MIDI')]));
  }
  if (s.am) midi.push(row(['1', t('Jack TRS, 1 m', 'TRS jack, 1 m'), t('Pedal de expresión → Ampero Control EXP', 'Expression pedal → Ampero Control EXP'), chip('midi', 'control')]));
  const comp = [row(['1', t('Thunderbolt + adaptador Thunderbolt 3 → 2', 'Thunderbolt + Thunderbolt 3 → 2 adapter'), t('Apollo → Mac M1 (puerto TB 1)', 'Apollo → Mac M1 (TB port 1)'), chip('usb', 'TB')])];
  const usbNames = d.usb.map(k => NAME[k] + (k === 'dt' ? ' (audio + MIDI)' : ''));
  if (d.hub) {
    comp.push(row(['1', t('USB-C, 0,5 m', 'USB-C, 0.5 m'), t('Hub USB 3 → Mac (puerto TB 2)', 'USB 3 hub → Mac (TB port 2)'), chip('usb', 'USB')]));
    comp.push(row([String(d.usb.length), t('USB, según el puerto de cada equipo', 'USB, to match each device'), join(usbNames) + ' → hub', chip('usb', 'USB')]));
  } else if (d.usb.length === 1) {
    comp.push(row(['1', t('USB a USB-C, 1,5 m', 'USB to USB-C, 1.5 m'), usbNames[0] + t(' → Mac (puerto TB 2, sin hub)', ' → Mac (TB port 2, no hub)'), chip('usb', 'USB')]));
  }
  if (s.am) {
    comp.push(row(['—', t('Sin cable: Bluetooth MIDI', 'No cable: Bluetooth MIDI'), 'Ampero Control → Mac', chip('usb', 'BT')]));
    comp.push(row(['1' + opt(t('respaldo', 'backup')), t('USB largo, ≥ 3 m', 'Long USB, ≥ 3 m'), t('Ampero Control → ' + (d.hub ? 'hub' : 'Mac') + ', por si falla el Bluetooth', 'Ampero Control → ' + (d.hub ? 'hub' : 'Mac') + ', in case Bluetooth drops'), chip('usb', 'USB')]));
  }
  $('#rd-cables').innerHTML = grp('Audio', audio) + grp(t('MIDI y control', 'MIDI and control'), midi) + grp(t('Computadora: Thunderbolt, USB y Bluetooth', 'Computer: Thunderbolt, USB and Bluetooth'), comp);

  // power
  const psu = t('Fuente externa', 'External PSU'), iec = t('Cable IEC (fuente interna)', 'IEC cable (internal PSU)');
  const pw = [['UA Apollo', psu], ['Mac M1', t('Cargador', 'Charger')]];
  if (d.op) pw.push(['Focusrite OctoPre', iec]);
  if (s.rv) pw.push(['Prophet Rev2 (desktop)', iec]);
  if (s.nd) pw.push(['Nord Drum 3P', psu]);
  if (s.dt) pw.push(['Digitakt', psu]);
  if (s.mt) pw.push(['Moog Minitaur', psu]);
  if (s.hy) pw.push(['ASM Hydrasynth', t('Fuente / cable de corriente', 'PSU / power cable')]);
  if (s.bf) pw.push(['Waldorf Blofeld', psu]);
  if (s.p2) pw.push(['Push 2', t('Fuente externa (necesaria para el brillo completo)', 'External PSU (needed for full brightness)')]);
  if (d.hub) pw.push([t('Hub USB 3', 'USB 3 hub'), psu]);
  if (d.sp) pw.push(['MIDI splitter', t('Fuente o USB, según el modelo', 'PSU or USB, depending on model')]);
  if (d.ab) pw.push([t('Pedal A/B', 'A/B pedal'), t('Pasivo, o fuente de 9 V según el modelo', 'Passive, or 9 V PSU depending on model')]);
  const byUsb = [d.ks ? 'KeyStep 37' : '', s.x1 ? 'X1 MK3' : '', t('transmisor W+ Link', 'W+ Link transmitter')].filter(Boolean);
  pw.push([byUsb.join(' · '), t('Por USB', 'USB powered')]);
  pw.push([(s.am ? 'Ampero Control · ' : '') + t('audífonos AIAIAI', 'AIAIAI headphones'), t('Batería: cargar antes del show', 'Battery: charge before the show')]);
  if (s.gt || s.ro) pw.push([join([s.gt ? NAME.gt : '', s.ro ? 'Ronroco' : ''].filter(Boolean)), t('Pila de 9 V si tiene preamp activo (llevar repuesto)', '9 V battery if the preamp is active (carry a spare)')]);
  $('#rd-power').innerHTML = pw.map(plain).join('');
  $('#rd-power-title').innerHTML = t(d.sockets + ' enchufes, <em>una regleta.</em>', d.sockets + ' plugs, <em>one power strip.</em>');

  // checklist (stable ids so ticks survive a change of setup)
  const ck = { inst: [], ctrl: [], comp: [], cab: [] };
  const add = (g, id, a, b) => ck[g].push([id, t(a, b)]);
  if (s.fl) { add('inst', 'k1', flName(s.fl) + ' + soporte', flName(s.fl) + ' + stand'); add('inst', 'k23', 'Shure MV7', 'Shure MV7'); }
  if (s.gt) add('inst', 'k24', 'Guitarra Godin + soporte + cable + pila 9 V', 'Godin guitar + stand + cable + 9 V battery');
  if (s.ro) add('inst', 'k25', 'Ronroco + soporte + cable', 'Ronroco + stand + cable');
  if (d.ab) add('inst', 'k26', 'Pedal A/B + cable corto', 'A/B pedal + short cable');
  if (s.rv) add('inst', 'k2', 'Prophet Rev2 desktop + cable IEC', 'Prophet Rev2 desktop + IEC cable');
  if (s.nd) add('inst', 'k3', 'Nord Drum 3P + fuente', 'Nord Drum 3P + PSU');
  if (s.dt) add('inst', 'k4', 'Digitakt + fuente', 'Digitakt + PSU');
  if (s.mt) add('inst', 'k21', 'Minitaur + fuente', 'Minitaur + PSU');
  if (s.hy) add('inst', 'k27', 'Hydrasynth + fuente', 'Hydrasynth + PSU');
  if (s.bf) add('inst', 'k28', 'Blofeld + fuente', 'Blofeld + PSU');
  if (s.p2) add('ctrl', 'k5', 'Push 2 + fuente', 'Push 2 + PSU');
  if (s.x1) add('ctrl', 'k6', 'Traktor X1 MK3', 'Traktor X1 MK3');
  if (d.ks) add('ctrl', 'k7', 'KeyStep 37', 'KeyStep 37');
  if (d.sp) add('ctrl', 'k22', 'MIDI splitter (+ fuente)', 'MIDI splitter (+ PSU)');
  if (s.am) add('ctrl', 'k8', 'Ampero Control (cargado) + pedal de expresión', 'Ampero Control (charged) + expression pedal');
  add('comp', 'k9', 'Mac M1 + cargador', 'Mac M1 + charger');
  add('comp', 'k10', 'UA Apollo + fuente', 'UA Apollo + PSU');
  if (d.op) add('comp', 'k19', 'OctoPre + cable IEC (en rack)', 'OctoPre + IEC cable (racked)');
  if (d.hub) add('comp', 'k11', 'Hub USB 3 + fuente', 'USB 3 hub + PSU');
  add('comp', 'k12', 'Set de Live + backup en USB', 'Live set + USB backup');
  add('comp', 'k13', 'Audífonos AIAIAI + W+ Link (cargados)', 'AIAIAI headphones + W+ Link (charged)');
  add('cab', 'k14', (s.fl ? '1 XLR + ' : '') + '2 TRS→XLR', (s.fl ? '1 XLR + ' : '') + '2 TRS→XLR');
  const jacks = d.din.reduce((a, k) => a + d.w[k], 0);
  const instC = d.ab ? 3 : (s.gt || s.ro) ? 1 : 0;
  if (jacks || instC) add('cab', 'k15', [jacks ? jacks + ' jacks de 6,35 mm' : '', instC ? instC + (instC > 1 ? ' cables de instrumento' : ' cable de instrumento') : ''].filter(Boolean).join(' + '), [jacks ? jacks + ' × 1/4" jacks' : '', instC ? instC + (instC > 1 ? ' instrument cables' : ' instrument cable') : ''].filter(Boolean).join(' + '));
  const dinN = d.din.length === 1 ? 1 : d.sp ? d.din.length + 1 : 0;
  if (dinN || s.am) add('cab', 'k16', [dinN ? dinN + ' MIDI DIN' : '', s.am ? '1 TRS de expresión' : ''].filter(Boolean).join(' + '), [dinN ? dinN + ' MIDI DIN' : '', s.am ? '1 TRS expression' : ''].filter(Boolean).join(' + '));
  if (d.op) add('cab', 'k20', 'Cable óptico TOSLINK', 'TOSLINK optical cable');
  const usbN = (d.hub ? 1 + d.usb.length : d.usb.length) + (s.am ? 1 : 0);
  add('cab', 'k17', 'Thunderbolt + adaptador TB3→TB2' + (usbN ? ' + ' + usbN + ' USB' : ''), 'Thunderbolt + TB3→TB2 adapter' + (usbN ? ' + ' + usbN + ' USB' : ''));
  add('cab', 'k18', 'Repuestos + gaffer (+ regleta propia por si el venue falla)', 'Spares + gaffer (+ own power strip in case)');
  const legend = { inst: t('Instrumentos', 'Instruments'), ctrl: 'Control', comp: t('Computadora', 'Computer'), cab: 'Cables' };
  $('#rd-checklist').innerHTML = Object.keys(ck).filter(g => ck[g].length).map(g =>
    '<fieldset><legend>' + legend[g] + '</legend>' +
    ck[g].map(([id, txt]) => '<label><input type="checkbox" id="' + id + '"><span>' + txt + '</span></label>').join('') +
    '</fieldset>').join('');
  bindChecklist();

  // signal flow: drawn for this setup
  const flow = document.querySelector('#rd-flow');
  if (flow) { const f = flowSVG(s, d); flow.setAttribute('viewBox', f.viewBox); flow.innerHTML = f.html; }

  // stage plot: show only the gear on stage
  const onSet = new Set(['always']);
  if (s.fl) onSet.add('fl');
  KEYS.forEach(k => { if (s[k]) onSet.add(k); });
  if (d.ks) onSet.add('ks');
  ['op', 'sp', 'hub', 'side', 'ab'].forEach(k => { if (d[k]) onSet.add(k); });
  $$('[data-g]').forEach(el => {
    el.style.display = el.getAttribute('data-g').split('|').some(c => onSet.has(c)) ? '' : 'none';
  });
  const T = {
    table: t('Mesa ', 'Table ') + table,
    sideT: t('Mesa lateral ', 'Side table ') + d.sideSize,
    perf: s.fl ? t('Flautas', 'Flutes') : s.gt ? t('Guitarra', 'Guitar') : s.ro ? 'Ronroco' : t('Artista', 'Artist'),
    fstand: s.fl === 1 ? t('Soporte de flauta', 'Flute stand') : t('Soporte ' + s.fl + ' flautas', s.fl + '-flute stand'),
  };
  $$('[data-t]').forEach(el => { const k = el.getAttribute('data-t'); if (k in T) el.textContent = T[k]; });

  // captions
  const cap = [];
  if (d.ab) cap.push(t('Guitarra y ronroco comparten la entrada Hi-Z del Apollo a través de un pedal A/B.', 'Guitar and ronroco share the Apollo\'s Hi-Z input through an A/B pedal.'));
  else if (s.gt || s.ro) cap.push(t((s.gt ? 'La Godin' : 'El ronroco') + ' entra por la entrada Hi-Z del frente del Apollo.', 'The ' + (s.gt ? 'Godin' : 'ronroco') + ' goes into the Apollo\'s front Hi-Z input.'));
  if (s.fl) cap.push((s.gt || s.ro)
    ? t('La Hi-Z toma el lugar del In 1, así que el Shure MV7 de las flautas va al In 2 por XLR.', 'The Hi-Z takes the place of In 1, so the flutes\' Shure MV7 goes into In 2 over XLR.')
    : t('Las flautas comparten el Shure MV7, que entra por XLR al In 1 del Apollo.', 'The flutes share the Shure MV7, which goes into Apollo In 1 over XLR.'));
  if (s.fl) cap.push(t('El MV7 es dinámico: va sin phantom y con bastante ganancia.', 'The MV7 is dynamic: no phantom and plenty of gain.'));
  if (d.op) cap.push(t(join(d.din.map(k => SHORT[k])) + ' entran al OctoPre y llegan al Apollo como ADAT por fibra óptica, con el <b>OctoPre como reloj maestro</b> (48 kHz) y el Apollo en reloj ADAT.', join(d.din.map(k => SHORT[k])) + ' go into the OctoPre and reach the Apollo as ADAT over optical, with the <b>OctoPre as clock master</b> (48 kHz) and the Apollo clocked to ADAT.'));
  if (d.bfMono) cap.push(t('Con todos los sintes el OctoPre se llena, así que el Blofeld va en mono.', 'With every synth the OctoPre is full, so the Blofeld goes mono.'));
  if (s.dt) cap.push(t('El Digitakt manda audio y MIDI por USB.', 'The Digitakt sends audio and MIDI over USB.'));
  if (d.sp) cap.push(t('La KeyStep 37 reparte el MIDI de Live a los sintes a través de un splitter.', 'The KeyStep 37 passes Live\'s MIDI to the synths through a splitter.'));
  else if (d.din.length) cap.push(t('La KeyStep 37 manda el MIDI de Live al sinte.', 'The KeyStep 37 passes Live\'s MIDI to the synth.'));
  if (s.am) cap.push(t('El Ampero Control va por Bluetooth.', 'The Ampero Control uses Bluetooth.'));
  cap.push(t('El Apollo sale en estéreo a FOH y a los audífonos inalámbricos.', 'The Apollo sends stereo to FOH and to the wireless headphones.'));
  $('#rd-flow-cap').innerHTML = cap.join(' ');
  const scap = [t('Toco de pie detrás de la mesa, mirando al público.', 'I play standing behind the table, facing the audience.')];
  const sideList = ['rv', 'mt', 'hy', 'bf'].filter(k => s[k]).map(k => SHORT[k]);
  const leftSide = [s.fl ? t('el micrófono y las flautas', 'the mic and the flutes') : '', sideList.length ? join(sideList) + t(' en una mesa lateral', ' on a side table') : ''].filter(Boolean);
  if (leftSide.length) scap.push(t('A mi izquierda: ', 'To my left: ') + join(leftSide) + '.');
  const right = [s.gt ? t('la guitarra', 'the guitar') : '', s.ro ? t('el ronroco', 'the ronroco') : ''].filter(Boolean);
  if (right.length) scap.push(t('A mi derecha, en sus soportes: ', 'To my right, on stands: ') + join(right) + '.');
  if (s.am || d.ab) scap.push(t('Los pedales van a mis pies.', 'The pedals are at my feet.'));
  scap.push(t('Corriente detrás de la mesa. Sin cuña.', 'Power behind the table. No wedge.'));
  $('#rd-stage-cap').textContent = scap.join(' ');

  // editor controls reflect the state
  $$('input[name="rd-fl"]').forEach(r => { r.checked = Number(r.value) === s.fl; });
  $$('input[data-k]').forEach(b => { b.checked = !!s[b.dataset.k]; });
  const ks = document.querySelector('input[data-k="ks"]');
  if (ks) { ks.disabled = d.din.length > 0; ks.checked = d.ks; }
  $$('[data-open-base]').forEach(a => { a.href = a.dataset.openBase + '?set=' + setString(s) + (a.dataset.openSuffix || ''); });
}

// ── checklist (editor only) ────────────────────────────────────────────────────
const CKEY = 'rider-checklist-v1';
function loadTicks() { try { return JSON.parse(localStorage.getItem(CKEY) || '{}') || {}; } catch { return {}; } }
function saveTicks(o) { try { localStorage.setItem(CKEY, JSON.stringify(o)); } catch { /* not saved in private mode */ } }
function bindChecklist() {
  const ticks = loadTicks();
  const boxes = $$('#rd-checklist input[type=checkbox]');
  const prog = $('#rd-progress');
  const upd = () => { prog.textContent = boxes.filter(b => b.checked).length + ' / ' + boxes.length + (es ? ' listo' : ' packed'); };
  boxes.forEach(b => {
    b.checked = !!ticks[b.id];
    b.addEventListener('change', () => { const o = loadTicks(); if (b.checked) o[b.id] = 1; else delete o[b.id]; saveTicks(o); upd(); });
  });
  upd();
}
$('#rd-reset').addEventListener('click', () => { saveTicks({}); bindChecklist(); });

// ── editor ─────────────────────────────────────────────────────────────────────
let state = readSet();
function apply(next) {
  state = next;
  const u = new URL(location.href);
  u.searchParams.set('set', setString(state));
  history.replaceState(null, '', u.pathname + u.search + u.hash);
  try { localStorage.setItem(SKEY, setString(state)); } catch { /* not saved in private mode */ }
  render(state);
}
$$('input[name="rd-fl"]').forEach(r => r.addEventListener('change', () => apply({ ...state, fl: Number(r.value) })));
$$('input[data-k]').forEach(b => b.addEventListener('change', () => apply({ ...state, [b.dataset.k]: b.checked ? 1 : 0 })));
$('#rd-full').addEventListener('click', () => apply({ ...FULL }));
$('#rd-min').addEventListener('click', () => apply({ ...MIN }));
$$('[data-copy-base]').forEach(btn => {
  const label = btn.textContent;
  btn.addEventListener('click', async () => {
    const link = location.origin + btn.dataset.copyBase + '?set=' + setString(state);
    const field = $('#rd-link');
    field.value = link;
    field.hidden = false;
    try { await navigator.clipboard.writeText(link); btn.textContent = t('Copiado ✓', 'Copied ✓'); }
    catch { field.select(); btn.textContent = t('Copia el enlace de abajo', 'Copy the link below'); }
    setTimeout(() => { btn.textContent = label; }, 2500);
  });
});
render(state);

// ── section index: highlight the section on screen ─────────────────────────────
const links = $$('.rd-toc a');
const secs = links.map(a => document.querySelector(a.getAttribute('href')));
function mark() {
  const y = window.scrollY + 140;
  let cur = -1;
  secs.forEach((s, i) => { if (s && s.offsetTop <= y) cur = i; });
  if (window.innerHeight + window.scrollY >= document.body.scrollHeight - 4) cur = secs.length - 1;
  links.forEach((a, i) => a.classList.toggle('on', i === cur));
}
window.addEventListener('scroll', mark, { passive: true });
mark();

$$('[data-print]').forEach(b => b.addEventListener('click', () => window.print()));
// ?print=1 (the editor's English PDF button): open the save-as-PDF dialog once fonts are in
if (new URLSearchParams(location.search).has('print')) {
  (document.fonts ? document.fonts.ready : Promise.resolve()).then(() => setTimeout(() => window.print(), 300));
}
// the PDF is the venue's rider, so it takes the rider's name, not the editor's
if (EDIT) {
  const editorTitle = document.title;
  window.addEventListener('beforeprint', () => { document.title = 'LIVE SET Marcelo Bergés 2026 — Rider técnico'; });
  window.addEventListener('afterprint', () => { document.title = editorTitle; });
}
$$('.yr').forEach(el => { el.textContent = new Date().getFullYear(); });
