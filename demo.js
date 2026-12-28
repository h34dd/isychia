import { group, DAY } from './core.js';
// Φανταστικοί αποστολείς. Όνομα, διεύθυνση, email/μήνα, % αδιάβαστα, τρόπος, θέματα.
const D = [
  ['Ράφι & Σπίτι', 'news@rafi-spiti.example', 31, .97, 'post', ['Μόνο σήμερα: -40% στα χαλιά', 'Ξέχασες κάτι στο καλάθι σου', 'Νέες παραλαβές για το σαλόνι']],
  ['Πτήσεις Τώρα', 'deals@ptiseis-tora.example', 26, .92, 'post', ['Ρώμη από 29 €', 'Οι τιμές για Παρίσι έπεσαν', 'Τελευταίες θέσεις για το ΣΚ']],
  ['Moda Nove', 'hello@modanove.example', 22, .99, 'mail', ['Το sale ξεκίνησε', 'Σου κρατήσαμε το μέγεθός σου', 'Έξτρα -20% με κωδικό']],
  ['Agora Deals', 'offers@agoradeals.example', 19, .95, 'post', ['12 προσφορές κοντά σου', 'Λήγει στις 23:59', 'Διάλεξαν για σένα']],
  ['Δουλειές Αθήνα', 'alerts@douleies.example', 17, .71, 'post', ['8 νέες αγγελίες για εσένα', 'Μια εταιρεία είδε το προφίλ σου']],
  ['FitPoint', 'club@fitpoint.example', 13, .9, 'page', ['Γύρνα με 1 μήνα δώρο', 'Το πρόγραμμα της εβδομάδας']],
  ['Kosmos Gadgets', 'news@kosmosgadgets.example', 12, .88, 'mail', ['Τα ακουστικά που περίμενες', 'Επιστροφή σε απόθεμα']],
  ['Το Πρωινό Δελτίο', 'proino@deltio.example', 21, .18, 'post', ['Τι να ξέρεις σήμερα', 'Η εβδομάδα σε πέντε λεπτά']],
  ['Pizza Strada', 'yum@pizzastrada.example', 9, .94, 'post', ['1+1 κάθε Τρίτη', 'Πεινάς;']],
  ['Βιβλιοπωλείο Άνεμος', 'grammata@anemos-books.example', 4, .2, 'mail', ['Νέες κυκλοφορίες του μήνα', 'Βραδιά ποίησης την Πέμπτη']],
  ['Cloudbase', 'updates@cloudbase.example', 6, .83, 'post', ['Your weekly usage report', 'What’s new this month']],
  ['Πάρκο Θεάτρου', 'tickets@parkotheatrou.example', 5, .55, 'page', ['Προπώληση για τη νέα σεζόν', 'Δύο παραστάσεις που ίσως σου αρέσουν']],
  ['Petit Animal', 'woof@petitanimal.example', 8, .93, 'post', ['Ώρα για νέα τροφή;', 'Χειμερινά για μικρούς φίλους']],
  ['Ενοίκια Express', 'new@enoikia.example', 15, .98, 'post', ['5 νέα ακίνητα στην Κυψέλη', 'Η αναζήτησή σου έχει νέα αποτελέσματα']],
  ['Studio Yoga Λευκό', 'info@yogalefko.example', 3, .4, 'mail', ['Το ωράριο των γιορτών']],
  ['Survey Panel GR', 'panel@surveypanel.example', 11, 1, 'none', ['Κέρδισε 2 € σε 5 λεπτά', 'Η γνώμη σου μετράει']],
];
const LINK = { post: ['<https://lists.example.com/u>', 'List-Unsubscribe=One-Click'], mail: ['<mailto:leave@lists.example.com>', ''], page: ['<https://example.com/>', ''], none: ['<http://old.example.com/>', ''] };
const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function scan(months, progress) {
  let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const now = Date.now(), start = now - months * 30 * DAY, out = [];
  for (const [name, mail, rate, unread, how, subj] of D)
    for (let i = 0, n = rate * months; i < n; i++)
      out.push({ id: mail + i, from: `${name} <${mail}>`, subject: subj[i % subj.length], date: now - (i + rnd()) / n * (now - start), labels: rnd() < unread ? ['UNREAD'] : [], unsub: LINK[how][0], post: LINK[how][1] });
  if (progress) for (let i = 1; i <= 12; i++) { progress(Math.round(out.length * i / 12), out.length); await sleep(90); }
  return { senders: group(out, start, now), at: now, start, capped: false };
}
export const unsubscribe = async s => { await sleep(250); return s.how.kind; };
export const trash = () => sleep(250);
export const block = async () => { await sleep(250); return 'demo'; };
export const unblock = () => sleep(250);
