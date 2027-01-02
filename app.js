import * as gmail from './gmail.js';
import * as demo from './demo.js';
import { stillSending, DAY } from './core.js';
import { EXT, WEB, PRESET, local, redirectUri } from './platform.js';

const $ = id => document.getElementById(id);
const h = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props))
    if (v == null || v === false) continue;
    else if (k.startsWith('on')) e[k] = v;
    else if (k === 'class') e.className = v;
    else if (k === 'checked') e.checked = v;
    else e.setAttribute(k, v === true ? '' : v);
  e.append(...kids.flat().filter(x => x != null && x !== false));
  return e;
};
const n = (x, one, many) => `${x.toLocaleString('el')} ${x === 1 ? one : many}`;
const day = t => new Date(t).toLocaleDateString('el', { day: 'numeric', month: 'short' });
const fold = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/ς/g, 'σ');
const perMonth = s => Math.max(1, Math.round(s.rate));
const unreadPct = s => Math.round(s.unread / s.count * 100);

let live = false, api = demo, busy = false;
let clientId = '', scan = { senders: [] }, recs = {};
let view = 'active', sel = new Set(), cur = null, waiting = null;
const errors = {};

/* ---------- αποθήκευση: μόνο τοπικά, μόνο για τον πραγματικό λογαριασμό ---------- */
const save = () => live ? local.set({ scan, recs }) : undefined;

/* ---------- κατάσταση ---------- */
const stateOf = s => {
  if (waiting?.kind !== 'trash' && waiting?.emails.has(s.email)) return waiting.kind === 'keep' ? 'kept' : 'done';
  const r = recs[s.email];
  if (stillSending(s, r)) return 'active';
  return r?.state === 'done' || r?.state === 'kept' ? r.state : 'active';
};
// Όσοι τελείωσαν παραμένουν ορατοί ακόμη κι αν βγήκαν από την περίοδο σάρωσης.
const everyone = () => {
  const seen = new Set(scan.senders.map(s => s.email));
  const old = Object.entries(recs).filter(([e, r]) => !seen.has(e) && r.state !== 'page')
    .map(([email, r]) => ({ email, name: r.name, ids: [], count: 0, unread: 0, rate: 0, last: 0, hist: [], subjects: [], how: { kind: 'none' } }));
  return [...scan.senders, ...old];
};
function visible() {
  const q = fold($('search').value.trim()), by = $('sort').value;
  const key = { rate: s => s.rate, last: s => s.last, unread: s => s.count ? s.unread / s.count : 0 }[by];
  return everyone().filter(s => stateOf(s) === view && fold(s.name + ' ' + s.email).includes(q))
    .sort((a, b) => key(b) - key(a) || b.rate - a.rate);
}

/* ---------- ενέργειες: 5 δευτερόλεπτα περιθώριο πριν σταλεί οτιδήποτε ---------- */
const WORDS = {
  unsub: k => `Απεγγραφή από ${n(k, 'αποστολέα', 'αποστολείς')}`, keep: k => `Κρατάς ${n(k, 'αποστολέα', 'αποστολείς')}`,
  block: k => `Αποκλεισμός: ${n(k, 'αποστολέας', 'αποστολείς')}`, trash: (k, m) => `${n(m, 'email', 'email')} στον κάδο`,
};
async function act(kind, list) {
  if (busy || !list.length) return;
  if (live && kind !== 'keep' && !await gmail.ready()) return expired();
  flush();
  const mails = list.reduce((a, s) => a + s.ids.length, 0);
  if (kind === 'trash' && !mails) return;
  waiting = { kind, list, emails: new Set(list.map(s => s.email)) };
  waiting.timer = setTimeout(flush, 5000);
  list.forEach(s => { sel.delete(s.email); delete errors[s.email]; });
  $('detail').classList.remove('open');
  toast(WORDS[kind](list.length, mails), 'Αναίρεση', () => { clearTimeout(waiting?.timer); waiting = null; toast(''); render(); }, 0);
  render();
}
const expired = () => toast('Η σύνδεση με την Google έληξε.', 'Σύνδεση', gmail.goLogin, 0);
let chain = Promise.resolve();
function flush() {
  if (!waiting) return;
  const { kind, list, timer } = waiting;
  clearTimeout(timer);
  waiting = null;
  toast('');
  const a = api, account = recs;
  // Το αποτέλεσμα φαίνεται αμέσως· αν κάτι αποτύχει, ο αποστολέας γυρίζει στη λίστα με το σφάλμα.
  const before = new Map(list.map(s => [s.email, account[s.email]]));
  if (kind === 'keep') list.forEach(s => { account[s.email] = { ...account[s.email], state: 'kept', at: Date.now(), name: s.name }; });
  else if (kind !== 'trash') list.forEach(s => { account[s.email] = { ...account[s.email], state: 'done', at: Date.now(), name: s.name, sending: true }; });
  render();
  if (kind === 'keep') return save();
  chain = chain.then(async () => {
    let failed = 0;
    for (const s of list) {
      try {
        if (kind === 'trash') { await a.trash(s.ids); s.ids = []; continue; }
        const r = { ...before.get(s.email), state: 'done', at: Date.now(), name: s.name };
        if (kind === 'block') r.blocked = await a.block(s.email);
        else {
          r.how = await a.unsubscribe(s);
          if (r.how === 'page' || r.how === 'none') r.state = r.how;
        }
        account[s.email] = r;
      } catch (e) {
        failed++;
        errors[s.email] = e.message;
        if (kind !== 'trash') { const old = before.get(s.email); if (old) account[s.email] = old; else delete account[s.email]; }
      }
      if (account === recs) { await save(); render(); }
    }
    if (account !== recs) return;
    render();
    const left = list.filter(s => ['page', 'none'].includes(recs[s.email]?.state)).length;
    if (failed) toast(`Απέτυχε για ${n(failed, 'αποστολέα', 'αποστολείς')}. Δες τη λίστα.`);
    else if (kind === 'unsub' && left) toast(`${n(left, 'αποστολέας θέλει', 'αποστολείς θέλουν')} ένα βήμα από εσένα.`);
  });
}
async function restore(s) {
  const r = recs[s.email];
  if (live && r?.blocked && !await gmail.ready()) return expired();
  try { if (r?.blocked) await api.unblock(r.blocked); } catch (e) { return toast('Δεν έγινε: ' + e.message); }
  delete recs[s.email];
  await save(); render();
}
const finish = s => { recs[s.email] = { ...recs[s.email], state: 'done', at: Date.now(), name: s.name, how: 'page' }; save(); render(); };

let toastTimer;
function toast(text, label, fn, ms = 6000) {
  clearTimeout(toastTimer);
  $('toast').replaceChildren(...(text ? [h('span', {}, text), h('button', { onclick: fn || (() => toast('')) }, label || 'Εντάξει')] : []));
  if (text && ms) toastTimer = setTimeout(() => toast(''), ms);
}

/* ---------- σχεδίαση ---------- */
const svg = (tag, props, ...kids) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in props) e.setAttribute(k, props[k]); e.append(...kids); return e; };
const hist = s => {
  const m = Math.max(...s.hist, 1), step = 100 / Math.max(1, s.hist.length - 1), y = v => 38 - v / m * 34;
  const d = s.hist.map((v, i) => i ? `C${(i - .5) * step},${y(s.hist[i - 1])} ${(i - .5) * step},${y(v)} ${i * step},${y(v)}` : `M0,${y(v)}`).join('');
  return svg('svg', { class: 'hist', viewBox: '0 0 100 40', preserveAspectRatio: 'none', 'aria-hidden': 'true' }, svg('path', { class: 'fill', d: d + 'V40H0Z' }), svg('path', { class: 'line', d }));
};
const hash = t => [...t].reduce((a, c) => (a * 31 + c.codePointAt(0)) >>> 0, 7);
const avatar = (s, box) => h(box ? 'label' : 'span', { class: 'pick p' + hash(s.email) % 4, onclick: box && (e => e.stopPropagation()) },
  h('span', { 'aria-hidden': 'true' }, [...(s.name.match(/[\p{L}\p{N}]/u)?.[0] || '@')][0].toLocaleUpperCase('el')), box);
const tag = s => {
  const r = recs[s.email];
  if (errors[s.email]) return h('span', { class: 'tag' }, errors[s.email]);
  if (stillSending(s, r)) return h('span', { class: 'tag' }, 'Στέλνει ακόμα, παρά την απεγγραφή');
  if (r?.state === 'page') return h('span', { class: 'tag b' }, 'Θέλει ένα κλικ στη σελίδα του');
  if (r?.state === 'none') return h('span', { class: 'tag' }, 'Δεν δίνει τρόπο απεγγραφής');
};
function mainAction(s, wide) {
  const st = stateOf(s), r = recs[s.email], stop = f => e => { e.stopPropagation(); f(); };
  const id = (wide ? 'dm-' : 'm-') + s.email, cls = wide ? 'main' : null;
  if (st !== 'active') return h('button', { id, class: cls, disabled: !r || r.sending, onclick: stop(() => restore(s)) }, r?.blocked ? 'Ξεμπλόκαρε' : 'Επαναφορά');
  if (stillSending(s, r) || r?.state === 'none' || s.how.kind === 'none') return h('button', { id, class: cls, onclick: stop(() => act('block', [s])) }, 'Μπλόκαρε');
  if (r?.state === 'page') return h('a', { id, class: 'btn ' + (cls || ''), href: s.how.url, target: '_blank', rel: 'noopener noreferrer', onclick: stop(() => setTimeout(() => toast(`Ολοκλήρωσες την απεγγραφή από ${s.name};`, 'Ναι, έγινε', () => { toast(''); finish(s); }, 0))) }, 'Άνοιγμα σελίδας');
  return h('button', { id, class: cls, onclick: stop(() => act('unsub', [s])) }, 'Απεγγραφή');
}
const doneText = s => {
  const r = recs[s.email];
  if (!r || r.sending) return 'Σε εξέλιξη…';
  if (r.state === 'kept') return 'Τον κρατάς';
  if (r.blocked) return 'Μπλοκαρισμένος από ' + day(r.at);
  return { post: 'Στάλθηκε αίτημα ', mail: 'Στάλθηκε email απεγγραφής ', page: 'Έγινε στη σελίδα του ' }[r.how] + day(r.at);
};
function row(s) {
  const pick = view === 'active';
  return h('div', { class: 'row' + (cur === s.email ? ' on' : ''), onclick: () => open(s) },
    avatar(s, pick && h('input', { type: 'checkbox', id: 'c-' + s.email, 'aria-label': 'Επιλογή ' + s.name, checked: sel.has(s.email), onclick: e => { e.stopPropagation(); sel[e.target.checked ? 'add' : 'delete'](s.email); render(); } })),
    h('button', { class: 'who', id: 'w-' + s.email }, h('b', {}, s.name), ...(pick ? [tag(s)].filter(Boolean).concat(tag(s) ? [] : [h('span', { class: 'topic' }, s.subjects[0]?.text || s.email), h('span', { class: 'often' }, `${perMonth(s)} τον μήνα`)]) : [h('span', {}, doneText(s))])),
    h('div', { class: 'rate' }, s.count ? [h('b', {}, perMonth(s)), ' τον μήνα'] : ''), mainAction(s));
}
function open(s) { cur = s.email; $('detail').classList.add('open'); render(); }

function renderDetail(list) {
  const s = everyone().find(x => x.email === cur) || list[0];
  if (!s) return $('detail').replaceChildren();
  const active = stateOf(s) === 'active';
  $('detail').replaceChildren(...[
    h('button', { id: 'close', onclick: () => { $('detail').classList.remove('open'); } }, 'Κλείσιμο'),
    h('h2', {}, s.name), h('p', { class: 'mail' }, s.email), active && tag(s),
    s.count > 0 && hist(s), s.count > 0 && h('div', { class: 'ends' }, h('span', {}, day(scan.start)), h('span', {}, day(scan.at))),
    s.count > 0 && h('p', {}, `${n(s.count, 'email', 'email')} στην περίοδο. ${unreadPct(s) ? `Δεν άνοιξες το ${unreadPct(s)}%.` : 'Τα άνοιξες όλα.'}`),
    h('ul', {}, s.subjects.slice(0, 4).map(m => h('li', {}, h('span', {}, m.text), h('time', {}, day(m.date))))),
    h('div', { class: 'acts' }, mainAction(s, true),
      h('button', { id: 'd-trash', class: 'red', disabled: !s.ids.length || waiting?.emails.has(s.email), onclick: () => act('trash', [s]) }, s.ids.length ? `Διαγραφή ${s.ids.length}` : 'Χωρίς παλιά email'),
      active && !stillSending(s, recs[s.email]) && s.how.kind !== 'none' && h('button', { id: 'd-block', onclick: () => act('block', [s]) }, 'Μπλόκαρε'),
      active && h('button', { id: 'd-keep', onclick: () => act('keep', [s]) }, 'Κράτησέ τον')),
  ].filter(Boolean));
}

/* Η θάλασσα: οι αποστολείς μοιράζονται σε κύματα και κάθε απεγγραφή τα χαμηλώνει. */
let swell = [], seaFrame;
function renderSea() {
  const waves = Math.max(5, Math.min(16, Math.round(innerWidth / 80))), full = Array(waves).fill(0), loud = Array(waves).fill(0);
  [...scan.senders].sort((a, b) => hash(a.email) - hash(b.email)).forEach((s, i) => {
    full[i % waves] += s.rate;
    if (stateOf(s) === 'active') loud[i % waves] += s.rate;
  });
  const top = Math.max(...full) || 1, goal = loud.map(v => v / top), still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const from = swell.length === waves ? swell : Array(waves).fill(0), t0 = performance.now();
  cancelAnimationFrame(seaFrame);
  const frame = t => {
    const p = still ? 1 : Math.min(1, Math.max(0, (t - t0) / 1100)), ease = 1 - (1 - p) ** 3;
    swell = goal.map((g, i) => from[i] + (g - from[i]) * ease);
    drawSea();
    if (p < 1) seaFrame = requestAnimationFrame(frame);
  };
  if (still || goal.some((g, i) => Math.abs(g - from[i]) > .001)) frame(t0);
}
function drawSea() {
  const k = swell.length, N = 160;
  // [ύψος επιφάνειας, ένταση, μετατόπιση] από το βάθος προς τα εμπρός
  [[46, 42, .62], [56, 36, .3], [70, 32, 0]].forEach(([base, gain, shift], layer) => {
    let d = 'M0,100';
    for (let j = 0; j <= N; j++) {
      const x = j / N * k + shift - .5;
      let y = .035 * Math.sin(x * 2.3 + layer * 2);
      for (let i = -1; i <= k; i++) y += swell[(i + k) % k] * Math.exp(-(((x - i) / .48) ** 2));
      d += `L${(j / N * 1000).toFixed(1)},${(base - gain * Math.min(1, y)).toFixed(2)}`;
    }
    $('sea').children[layer].setAttribute('d', d + 'L1000,100Z');
  });
}

function render() {
  const focus = document.activeElement?.id;
  const all = everyone(), count = v => all.filter(s => stateOf(s) === v).length;
  const noisy = scan.senders.filter(s => stateOf(s) === 'active'), quiet = scan.senders.filter(s => stateOf(s) === 'done');
  const sum = l => Math.round(l.reduce((a, s) => a + s.rate, 0));
  if (!busy) {
    $('title').textContent = noisy.length ? `${n(noisy.length, 'αποστολέας', 'αποστολείς')} σου ${noisy.length === 1 ? 'στέλνει' : 'στέλνουν'} ${sum(noisy)} email τον μήνα` : scan.at ? 'Ησυχία. Κανείς δεν σε ενοχλεί.' : 'Δες ποιος γεμίζει το Gmail σου';
    $('sub').textContent = quiet.length ? `Γλίτωσες ήδη περίπου ${sum(quiet)} τον μήνα.` : noisy.length ? 'Με κάθε απεγγραφή η θάλασσα ηρεμεί.' : '';
    if (scan.capped) $('sub').textContent += ' Σαρώθηκαν τα 3.000 πιο πρόσφατα email.';
  }
  $('mode').textContent = live ? 'Συνδεδεμένο Gmail' : 'Demo, φανταστικά δεδομένα';
  $('connect').textContent = live ? 'Λογαριασμός' : 'Σύνδεση Gmail';
  $('tabs').replaceChildren(...[['active', 'Ενεργοί'], ['done', 'Ησύχασαν'], ['kept', 'Κρατάω']].map(([v, t]) =>
    h('button', { id: 't-' + v, 'aria-current': v === view && 'true', onclick: () => { view = v; sel.clear(); cur = null; render(); } }, `${t} ${count(v)}`)));
  for (const id of ['rescan', 'months', 'connect']) $(id).disabled = busy;

  const list = visible(), chosen = list.filter(s => sel.has(s.email));
  const all_ = h('input', { type: 'checkbox', id: 'c-all', checked: list.length > 0 && chosen.length === list.length, onclick: e => { sel = new Set(e.target.checked ? list.map(s => s.email) : []); render(); } });
  all_.indeterminate = chosen.length > 0 && chosen.length < list.length;
  const never = list.filter(s => unreadPct(s) >= 90), mails = chosen.reduce((a, s) => a + s.ids.length, 0);
  $('bulk').hidden = view !== 'active' || !list.length;
  $('bulk').replaceChildren(h('label', {}, all_, chosen.length ? n(chosen.length, 'επιλεγμένος', 'επιλεγμένοι') : 'Επιλογή όλων'),
    ...(chosen.length ? [h('div', { class: 'dock', role: 'group', 'aria-label': 'Ενέργειες για τους επιλεγμένους' },
      h('button', { id: 'b-unsub', class: 'main', onclick: () => act('unsub', chosen) }, 'Απεγγραφή'),
      h('button', { id: 'b-trash', class: 'red', disabled: !mails, onclick: () => act('trash', chosen) }, `Διαγραφή ${mails}`),
      h('button', { id: 'b-block', onclick: () => act('block', chosen) }, 'Μπλόκαρε'),
      h('button', { id: 'b-keep', onclick: () => act('keep', chosen) }, 'Κράτα')),
    ] : never.length ? [h('button', { id: 'b-never', onclick: () => { sel = new Set(never.map(s => s.email)); render(); } }, `Διάλεξε όσους δεν ανοίγω (${never.length})`)] : []));

  const empty = { active: ['Τίποτα εδώ', 'Δεν υπάρχει ενεργός αποστολέας σε αυτή την περίοδο.'], done: ['Κανείς ακόμα', 'Όσοι απεγγράφεις ή μπλοκάρεις εμφανίζονται εδώ.'], kept: ['Κανείς ακόμα', 'Κράτησε όσους σου αρέσουν και δεν θα τους ξαναδείς στους ενεργούς.'] }[view];
  const searching = $('search').value.trim();
  $('list').replaceChildren(...(list.length ? list.map(row) : [h('div', { class: 'empty' },
    h('h2', {}, busy ? 'Σάρωση…' : searching ? 'Δεν βρέθηκε αποστολέας' : empty[0]), h('p', {}, busy ? 'Οι αποστολείς εμφανίζονται μόλις τελειώσει.' : searching ? 'Δοκίμασε άλλο όνομα ή διεύθυνση.' : empty[1]))]));
  renderDetail(list);
  renderSea();
  if (focus && document.activeElement?.id !== focus) $(focus)?.focus({ preventScroll: true });
}

/* ---------- σάρωση και σύνδεση ---------- */
async function rescan() {
  if (busy) return;
  if (live && !await gmail.ready()) return expired();
  flush();
  busy = true; sel.clear(); render();
  try {
    await chain;
    $('title').textContent = 'Ψάχνω ποιος σου γράφει';
    const found = await api.scan(+$('months').value, (a, b) => { $('sub').textContent = a ? `${a.toLocaleString('el')} από ${b.toLocaleString('el')} email` : `Βρέθηκαν ${b.toLocaleString('el')} email`; });
    scan = found;
    for (const k in errors) delete errors[k];
    await save();
  } catch (e) { toast('Η σάρωση σταμάτησε: ' + e.message, null, null, 0); }
  busy = false; render();
}

const ID_RE = /^[\w-]+\.apps\.googleusercontent\.com$/;
function setup(error) {
  const close = h('button', { onclick: () => $('setup').close() }, 'Κλείσιμο');
  const link = (href, t) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, t);
  let body;
  if (!EXT && !WEB) body = [h('p', {}, 'Αυτή η σελίδα είναι το demo. Για το δικό σου Gmail χρειάζεται η επέκταση:'),
    h('ol', {}, h('li', {}, 'Αποσυμπίεσε το isychia.zip σε έναν φάκελο που θα κρατήσεις.'), h('li', {}, 'Άνοιξε το chrome://extensions και ενεργοποίησε τη «Λειτουργία για προγραμματιστές».'), h('li', {}, 'Πάτησε «Φόρτωση μη συσκευασμένης» και διάλεξε τον φάκελο.'), h('li', {}, 'Πάτησε το εικονίδιο της Ησυχίας και μετά «Σύνδεση Gmail».')),
    h('div', { class: 'foot' }, close)];
  else if (live) body = [h('p', {}, 'Η λίστα αποστολέων και τα θέματα των email μένουν μόνο σε αυτόν τον browser.'),
    h('div', { class: 'foot' }, h('button', { class: 'red', onclick: signOut }, 'Αποσύνδεση και διαγραφή τοπικών δεδομένων'), close)];
  else {
    const input = h('input', { type: 'text', id: 'client', value: clientId, placeholder: '….apps.googleusercontent.com', 'aria-label': 'Client ID', autocomplete: 'off', spellcheck: 'false' });
    const go = h('button', { class: 'main', onclick: async () => {
      const v = input.value.trim();
      if (!ID_RE.test(v)) return setup('Το Client ID τελειώνει σε .apps.googleusercontent.com');
      clientId = v; gmail.setClient(v); await local.set({ clientId });
      go.disabled = true;
      if (WEB) return gmail.goLogin();
      try { await gmail.connect(); } catch (e) { return setup(e.message); }
      $('setup').close();
      flush(); await chain;
      live = true; api = gmail; scan = { senders: [] }; recs = {}; cur = null; view = 'active';
      const old = await local.get('recs'); recs = old.recs || {};
      await local.set({ live: true });
      rescan();
    } }, 'Σύνδεση');
    const foot = [error && h('p', { class: 'err', role: 'alert' }, error), h('div', { class: 'foot' }, close, go)];
    if (PRESET) body = [h('p', {}, 'Θα ανοίξει η σελίδα της Google. Τα email σου πηγαίνουν από την Google κατευθείαν σε αυτόν τον browser.'),
      h('ol', {}, h('li', {}, 'Διάλεξε το Gmail σου.'), h('li', {}, 'Αν δεις «Google hasn’t verified this app», πάτησε Continue.'), h('li', {}, 'Τσέκαρε και τις δύο άδειες.')),
      h('p', {}, 'Αν δεις «access denied», ζήτησε από όποιον σου έστειλε την εφαρμογή να προσθέσει το Gmail σου.'), ...foot];
    else body = [h('p', {}, 'Χρειάζεται μία φορά ένα δικό σου, δωρεάν κλειδί της Google. Έτσι κανείς άλλος δεν μεσολαβεί στα email σου.'),
      h('ol', {}, h('li', {}, 'Φτιάξε ένα project και ενεργοποίησε το ', link('https://console.cloud.google.com/apis/library/gmail.googleapis.com', 'Gmail API'), '.'),
        h('li', {}, 'Στο ', link('https://console.cloud.google.com/auth/overview', 'Google Auth Platform'), ' διάλεξε External και πρόσθεσε το Gmail σου στους Test users.'),
        h('li', {}, 'Στο ', link('https://console.cloud.google.com/auth/clients', 'Clients'), ' φτιάξε ένα «Web application» με αυτό το Authorized redirect URI:', h('code', {}, redirectUri())),
        h('li', {}, 'Αντέγραψε εδώ το Client ID (όχι το secret):')),
      input, ...foot];
  }
  $('setup-body').replaceChildren(...body.filter(Boolean));
  if (!$('setup').open) $('setup').showModal();
}
async function signOut() {
  clearTimeout(waiting?.timer); waiting = null; toast('');
  await chain;
  await gmail.disconnect();
  await local.remove(['live', 'scan', 'recs', 'account']);
  $('setup').close();
  startDemo();
}
function startDemo() {
  live = false; api = demo; cur = null; sel.clear(); view = 'active';
  recs = { 'new@enoikia.example': { state: 'done', at: Date.now() - 20 * DAY, name: 'Ενοίκια Express', how: 'post' } };
  scan = { senders: [] };
  return demo.scan(+$('months').value).then(s => { scan = s; render(); });
}

$('connect').onclick = () => setup();
$('rescan').onclick = rescan;
$('months').onchange = rescan;
$('search').oninput = () => { sel.clear(); render(); };
$('sort').onchange = render;
addEventListener('resize', renderSea);
addEventListener('keydown', e => { if (e.key === 'Escape') $('detail').classList.remove('open'); });

if (EXT || WEB) {
  let fresh = false, problem = '';
  if (WEB) try { fresh = await gmail.finishLogin(); if (fresh) await local.set({ live: true }); } catch (e) { problem = e.message; }
  const st = await local.get(['live', 'scan', 'recs', 'clientId']);
  clientId = PRESET || st.clientId || ''; gmail.setClient(clientId);
  if (st.live && clientId) {
    live = true; api = gmail; scan = st.scan || scan; recs = st.recs || {};
    // Ό,τι έμεινε στη μέση όταν έκλεισε η καρτέλα δεν θεωρείται ολοκληρωμένο.
    for (const k in recs) if (recs[k].sending) delete recs[k];
    const from = (new URLSearchParams(location.search).get('from') || '').toLowerCase();
    const s = scan.senders.find(x => x.email === from);
    if (s) { cur = from; view = stateOf(s); $('detail').classList.add('open'); }
    else if (from) toast(`Το ${from} δεν είναι στη λίστα. Ίσως δεν είναι newsletter ή χρειάζεται νέα σάρωση.`);
    render();
    if (fresh) rescan();
  } else await startDemo();
  if (problem) setup(problem);
} else await startDemo();
