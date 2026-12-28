// Οι διαφορές ανάμεσα σε επέκταση, web app και demo βρίσκονται μόνο εδώ.
import { CLIENT_ID } from './config.js';
export const EXT = !!globalThis.chrome?.identity;
export const WEB = !EXT && document.querySelector('meta[name=isychia-mode]')?.content === 'web';
export const PRESET = CLIENT_ID.trim();

// Το web app κρατά το κλειδί πρόσβασης μόνο όσο ζει η καρτέλα (sessionStorage).
const area = s => ({
  async get(keys) { const o = {}; for (const k of [keys].flat()) { const v = s().getItem('isychia.' + k); if (v != null) o[k] = JSON.parse(v); } return o; },
  async set(o) { for (const k in o) s().setItem('isychia.' + k, JSON.stringify(o[k])); },
  async remove(keys) { for (const k of [keys].flat()) s().removeItem('isychia.' + k); },
});
export const local = EXT ? chrome.storage.local : area(() => localStorage);
export const session = EXT ? chrome.storage.session : area(() => sessionStorage);
export const redirectUri = () => EXT ? chrome.identity.getRedirectURL() : location.origin + location.pathname.replace(/index\.html$/, '');
