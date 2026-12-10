(() => {
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  let choice = 'system';
  try { choice = JSON.parse(localStorage.getItem('pb-theme')) || 'system'; } catch {}
  if (!['light', 'dark', 'system'].includes(choice)) choice = 'system';
  function apply() {
    document.documentElement.dataset.theme = choice === 'system' ? (system.matches ? 'dark' : 'light') : choice;
    const control = document.getElementById('theme');
    if (control) control.value = choice;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = document.documentElement.dataset.theme === 'dark' ? '#171c19' : '#faf7ef';
  }
  apply();
  system.addEventListener('change', apply);
  function mount() {
    apply();
    document.getElementById('theme')?.addEventListener('change', event => {
      choice = event.target.value;
      try { localStorage.setItem('pb-theme', JSON.stringify(choice)); } catch {}
      apply();
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, {once: true});
  else mount();
  window.addEventListener('storage', event => {
    if (event.key !== 'pb-theme') return;
    try { choice = JSON.parse(event.newValue) || 'system'; } catch { choice = 'system'; }
    if (!['light','dark','system'].includes(choice)) choice = 'system';
    apply();
  });
})();
