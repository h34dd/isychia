// Καθαρή λογική, χωρίς δίκτυο και χωρίς DOM.
export const DAY = 864e5;

export function parseFrom(v = '') {
  const m = v.match(/^\s*(.*?)\s*<([^<>\s]+@[^<>\s]+)>\s*$/);
  const email = (m ? m[2] : v.trim()).toLowerCase();
  if (!/^[^\s@<>"(),;:]+@[^\s@<>"(),;:]+$/.test(email)) return null;
  const name = (m ? m[1] : '').replace(/^"(.*)"$/, '$1').replace(/\\(.)/g, '$1').trim();
  return { email, name: name || email.split('@')[1] };
}

function publicHttps(s) {
  let u;
  try { u = new URL(s); } catch { return null; }
  const h = u.hostname;
  if (u.protocol !== 'https:' || u.username || u.password) return null;
  // Όχι IP διευθύνσεις ή ονόματα τοπικού δικτύου: ο σύνδεσμος έρχεται από ξένο email.
  if (h.startsWith('[') || /^[\d.]+$/.test(h) || !h.includes('.') || /\.(local|internal|lan|home|localhost)\.?$/.test(h)) return null;
  return u.href;
}

function parseMailto(s) {
  let u;
  try { u = new URL(s); } catch { return null; }
  let to;
  try { to = decodeURIComponent(u.pathname); } catch { return null; }
  if (!/^[^\s@<>,;:"()]+@[^\s@<>,;:"()]+$/.test(to)) return null;
  const q = {};
  // Στα mailto το + είναι κυριολεκτικό, όχι κενό.
  for (const [k, v] of new URLSearchParams(u.search.replace(/\+/g, '%2B'))) q[k.toLowerCase()] = v;
  return { to, subject: (q.subject || 'unsubscribe').replace(/[\r\n]+/g, ' '), body: q.body || 'unsubscribe' };
}

// Σειρά προτίμησης: one-click (RFC 8058), email, σελίδα που θέλει άνθρωπο.
export function parseUnsub(header = '', post = '') {
  const links = [...header.matchAll(/<([^<>]+)>/g)].map(m => m[1].replace(/\s+/g, ''));
  const url = links.filter(l => /^https:/i.test(l)).map(publicHttps).find(Boolean) || null;
  const mail = links.filter(l => /^mailto:/i.test(l)).map(parseMailto).find(Boolean) || null;
  if (url && /List-Unsubscribe\s*=\s*One-Click/i.test(post)) return { kind: 'post', url };
  if (mail) return { kind: 'mail', mail };
  if (url) return { kind: 'page', url };
  return { kind: 'none' };
}

const b64 = s => { let o = ''; for (const c of new TextEncoder().encode(s)) o += String.fromCharCode(c); return btoa(o); };
export function rawMail({ to, subject, body }) {
  const text = `To: ${to}\r\nSubject: =?UTF-8?B?${b64(subject)}?=\r\nMIME-Version: 1.0\r\n` +
    `Content-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(body)}`;
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// messages: {id, from, subject, date, labels, unsub, post}
export function group(messages, start, now) {
  const by = new Map(), span = Math.max(now - start, DAY), months = Math.max(span / (30 * DAY), 1);
  for (const m of [...messages].sort((a, b) => b.date - a.date)) {
    const f = m.unsub && parseFrom(m.from);
    if (!f) continue;
    let s = by.get(f.email);
    // Το πιο πρόσφατο μήνυμα δίνει όνομα και σύνδεσμο απεγγραφής: οι παλιοί σύνδεσμοι λήγουν.
    if (!s) by.set(f.email, s = { ...f, ids: [], count: 0, unread: 0, last: m.date, hist: Array(12).fill(0), subjects: [], how: parseUnsub(m.unsub, m.post) });
    s.count++;
    if (m.labels.includes('UNREAD')) s.unread++;
    if (!m.labels.includes('STARRED')) s.ids.push(m.id);
    if (s.subjects.length < 5) s.subjects.push({ text: m.subject || '(χωρίς θέμα)', date: m.date });
    s.hist[Math.max(0, Math.min(11, Math.floor((m.date - start) / span * 12)))]++;
  }
  return [...by.values()].map(s => ({ ...s, rate: s.count / months }));
}

// Δίνουμε 3 μέρες περιθώριο πριν πούμε ότι κάποιος αγνόησε την απεγγραφή.
export const stillSending = (s, r) => r?.state === 'done' && !r.blocked && s.last > r.at + 3 * DAY;
