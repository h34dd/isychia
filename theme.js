// Φορτώνει πριν από τη σελίδα, ώστε να μην αναβοσβήνει λάθος θέμα.
// light = Αιγαίο, dark = Νύχτα. Χωρίς επιλογή ακολουθεί τη συσκευή.
(() => {
  const KEY = 'isychia.theme', HEAD = { light: '#0f4c6e', dark: '#1e1b45' };
  const root = document.documentElement, device = matchMedia('(prefers-color-scheme: dark)');
  const auto = () => device.matches ? 'dark' : 'light';
  const now = () => root.dataset.theme || auto();
  const show = () => {
    document.querySelector('meta[name=theme-color]').content = HEAD[now()];
    const b = document.getElementById('theme');
    if (b) b.title = now() === 'dark' ? 'Θέμα Αιγαίο' : 'Θέμα Νύχτα', b.setAttribute('aria-label', b.title);
  };
  try { const t = localStorage.getItem(KEY); if (t in HEAD) root.dataset.theme = t; } catch {}
  show();
  device.addEventListener('change', show);
  addEventListener('DOMContentLoaded', () => {
    show();
    document.getElementById('theme').onclick = () => {
      const next = now() === 'dark' ? 'light' : 'dark';
      // Αν η επιλογή συμπίπτει με τη συσκευή, ξαναγίνεται αυτόματη.
      if (next === auto()) delete root.dataset.theme; else root.dataset.theme = next;
      try { if (next === auto()) localStorage.removeItem(KEY); else localStorage.setItem(KEY, next); } catch {}
      show();
    };
  });
})();
