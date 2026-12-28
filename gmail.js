import { group, rawMail, DAY } from './core.js';
import { EXT, local, session, redirectUri } from './platform.js';

const API = 'https://gmail.googleapis.com/gmail/v1/users/me/';
const SCOPES = ['https://www.googleapis.com/auth/gmail.modify', 'https://www.googleapis.com/auth/gmail.settings.basic'];
const CAP = 3000;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let clientId = '';

export const setClient = id => { clientId = id; };

function authUrl(state, extra) {
  const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  u.search = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri(), response_type: 'token', scope: SCOPES.join(' '), state, ...extra });
  return u.href;
}
async function accept(hash, state) {
  const p = new URLSearchParams(hash.slice(1));
  if (!state || p.get('state') !== state) throw Error('Η σύνδεση δεν επαληθεύτηκε. Δοκίμασε ξανά.');
  if (!p.get('access_token')) throw Error('Η Google δεν έδωσε πρόσβαση (' + (p.get('error') || 'άγνωστο') + ').');
  const got = (p.get('scope') || '').split(' ');
  if (!SCOPES.every(s => got.includes(s))) throw Error('Τσέκαρε και τις δύο άδειες στο παράθυρο της Google και δοκίμασε ξανά.');
  const token = { value: p.get('access_token'), until: Date.now() + (+p.get('expires_in') - 60) * 1000 };
  await session.set({ token });
  return token.value;
}
async function login(interactive) {
  const state = crypto.randomUUID();
  const back = await chrome.identity.launchWebAuthFlow({ url: authUrl(state, interactive ? {} : { prompt: 'none' }), interactive });
  return accept(new URL(back).hash, state);
}

/* Web app: ολόκληρη η σελίδα πάει στην Google και επιστρέφει με το κλειδί στο #. */
export async function goLogin() {
  const state = crypto.randomUUID(), { account } = await local.get('account');
  await local.set({ oauth: { state, at: Date.now() } });
  location.assign(authUrl(state, account ? { login_hint: account } : {}));
}
export async function finishLogin() {
  const hash = location.hash;
  if (!/[#&](access_token|error)=/.test(hash)) return false;
  // Το κλειδί φεύγει αμέσως από τη διεύθυνση και το ιστορικό.
  history.replaceState(null, '', redirectUri());
  const { oauth } = await local.get('oauth');
  await local.remove('oauth');
  await accept(hash, oauth && Date.now() - oauth.at < 15 * 6e4 ? oauth.state : null);
  // Άλλος λογαριασμός από πριν: τα παλιά δεδομένα δεν του ανήκουν.
  const { emailAddress } = await call('profile'), { account } = await local.get('account');
  if (account && account !== emailAddress) await local.remove(['scan', 'recs']);
  await local.set({ account: emailAddress });
  return true;
}
// Αρκεί για την αναμονή των 5 δευτερολέπτων και την ίδια την ενέργεια;
export async function ready() {
  if (EXT) return true;
  const { token } = await session.get('token');
  return token?.until > Date.now() + 12e4;
}

let renewing = null;
async function getToken(fresh) {
  const { token } = await session.get('token');
  if (!fresh && token?.until > Date.now()) return token.value;
  if (!EXT) { await session.remove('token'); throw Error('Η σύνδεση με την Google έληξε. Συνδέσου ξανά.'); }
  // Πολλά αιτήματα μαζί μοιράζονται μία ανανέωση.
  renewing ??= login(false).catch(() => login(true)).finally(() => { renewing = null; });
  return renewing;
}
export const connect = () => login(true);

export async function disconnect() {
  const { token } = await session.get('token');
  await session.remove('token');
  if (token) await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', mode: 'no-cors', body: new URLSearchParams({ token: token.value }) }).catch(() => {});
}

async function call(path, { method = 'GET', body } = {}) {
  let fresh = false;
  for (let i = 0; ; i++) {
    const r = await fetch(API + path, {
      method, headers: { Authorization: 'Bearer ' + await getToken(fresh), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body && JSON.stringify(body),
    });
    if (r.ok) { const t = await r.text(); return t ? JSON.parse(t) : null; }
    const e = (await r.json().catch(() => ({}))).error || {};
    if (r.status === 401 && !fresh) { fresh = true; continue; }
    fresh = false;
    const limited = r.status === 429 || (r.status === 403 && /rate|quota/i.test(e.errors?.[0]?.reason || ''));
    // Μια αποστολή δεν επαναλαμβάνεται σε 5xx: μπορεί να έχει ήδη φύγει.
    if (i < 6 && (limited || (r.status >= 500 && method === 'GET'))) { await sleep(2 ** i * 1000 + Math.random() * 500); continue; }
    throw Object.assign(Error(e.message || 'Σφάλμα Gmail ' + r.status), { status: r.status });
  }
}

export async function scan(months, progress) {
  const now = Date.now();
  const q = `newer_than:${months}m {category:promotions category:updates category:forums category:social unsubscribe "απεγγραφή" "κατάργηση εγγραφής" "διαγραφή από τη λίστα"}`;
  const ids = [];
  let page = '', more = false;
  do {
    const r = await call('messages?' + new URLSearchParams({ q, maxResults: 500, ...(page && { pageToken: page }) }));
    ids.push(...(r.messages || []).map(m => m.id));
    page = r.nextPageToken || '';
    progress(0, ids.length);
    if (ids.length >= CAP) { more = !!page || ids.length > CAP; ids.length = CAP; break; }
  } while (page);

  const want = ['From', 'Subject', 'List-Unsubscribe', 'List-Unsubscribe-Post'].map(h => '&metadataHeaders=' + h).join('');
  const out = [];
  let next = 0, done = 0;
  const worker = async () => {
    while (next < ids.length) {
      const id = ids[next++];
      try {
        const m = await call(`messages/${id}?format=metadata${want}`);
        const h = Object.fromEntries((m.payload?.headers || []).map(x => [x.name.toLowerCase(), x.value]));
        out.push({ id, from: h.from, subject: h.subject, date: +m.internalDate, labels: m.labelIds || [], unsub: h['list-unsubscribe'], post: h['list-unsubscribe-post'] });
      } catch (e) { if (e.status !== 404) { next = ids.length; throw e; } }
      progress(++done, ids.length);
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  const start = more ? out.reduce((a, m) => Math.min(a, m.date), now) : now - months * 30 * DAY;
  return { senders: group(out, start, now), at: now, start, capped: more };
}

// Επιστρέφει πώς έγινε. Το 'page' σημαίνει ότι ΔΕΝ έγινε ακόμα: θέλει τον άνθρωπο.
export async function unsubscribe(s) {
  const { how } = s;
  if (how.kind === 'post') {
    // no-cors: στέλνουμε χωρίς άδεια για όλα τα sites, άρα δεν βλέπουμε την απάντηση.
    // Αν δεν έπιασε, το δείχνει η επόμενη σάρωση (stillSending).
    await fetch(how.url, { method: 'POST', mode: 'no-cors', credentials: 'omit', referrerPolicy: 'no-referrer', body: new URLSearchParams({ 'List-Unsubscribe': 'One-Click' }) });
  } else if (how.kind === 'mail') {
    await call('messages/send', { method: 'POST', body: { raw: rawMail(how.mail) } });
  }
  return how.kind;
}

export async function trash(ids) {
  for (let i = 0; i < ids.length; i += 1000)
    await call('messages/batchModify', { method: 'POST', body: { ids: ids.slice(i, i + 1000), addLabelIds: ['TRASH'], removeLabelIds: ['INBOX'] } });
}
export const block = async email =>
  (await call('settings/filters', { method: 'POST', body: { criteria: { from: email }, action: { addLabelIds: ['TRASH'], removeLabelIds: ['INBOX'] } } })).id;
export const unblock = id => call('settings/filters/' + encodeURIComponent(id), { method: 'DELETE' }).catch(e => { if (e.status !== 404) throw e; });
