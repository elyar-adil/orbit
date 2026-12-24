'use strict';

// The static Chinese URL is meaningful on its own. Only the root English page
// auto-selects a language; the explicit switch also works when storage is off.
(() => {
  const key = 'uwa-site-language';
  const doc = document.documentElement;
  const pageLang = doc.lang;
  const url = new URL(location.href);
  const explicit = url.searchParams.get('lang');
  const valid = (value) => value === 'en' || value === 'zh-CN';
  const read = () => { try { return localStorage.getItem(key); } catch { return null; } };
  const write = (lang) => { try { localStorage.setItem(key, lang); } catch {} };
  const preferred = valid(explicit) ? explicit : (valid(read()) ? read() : (String(navigator.language || '').toLowerCase().startsWith('zh') ? 'zh-CN' : 'en'));
  if (valid(explicit)) write(explicit);
  if (pageLang === 'en' && preferred === 'zh-CN') {
    const zh = new URL('./zh/', url);
    zh.search = url.search;
    zh.hash = url.hash;
    location.replace(zh.href);
    return;
  }
  if (valid(explicit) && explicit === pageLang) {
    url.searchParams.delete('lang');
    history.replaceState(null, '', url.href);
  }
  // True perspective depth follows pointer position. No animation work on
  // touch devices or when the user requests reduced motion.
  const flight = document.querySelector('[data-flight]');
  const motion = matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)');
  if (flight) {
    let frame = 0;
    const reset = () => {
      cancelAnimationFrame(frame);
      flight.style.removeProperty('--pitch');
      flight.style.removeProperty('--yaw');
      flight.style.removeProperty('--light-x');
      flight.style.removeProperty('--light-y');
    };
    flight.addEventListener('pointermove', (event) => {
      if (!motion.matches) return;
      const bounds = flight.getBoundingClientRect();
      const x = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
      const y = Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height));
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        flight.style.setProperty('--pitch', `${(0.5 - y) * 11}deg`);
        flight.style.setProperty('--yaw', `${(x - 0.5) * 11}deg`);
        flight.style.setProperty('--light-x', `${x * 100}%`);
        flight.style.setProperty('--light-y', `${y * 100}%`);
      });
    }, {passive: true});
    flight.addEventListener('pointerleave', reset);
    motion.addEventListener('change', reset);
    if ('IntersectionObserver' in window) {
      const visibility = new IntersectionObserver(([entry]) => {
        flight.classList.toggle('flight-paused', !entry.isIntersecting);
      });
      visibility.observe(flight);
    }
  }
  const tabs = [...document.querySelectorAll('[data-demo-tabs] [role="tab"]')];
  const panels = [...document.querySelectorAll('[data-panel]')];
  const activate = (tab, focus = false) => {
    for (const item of tabs) {
      const active = item === tab;
      item.setAttribute('aria-selected', String(active));
      item.tabIndex = active ? 0 : -1;
    }
    for (const panel of panels) {
      panel.hidden = panel.dataset.panel !== tab.dataset.step;
      panel.classList.remove('is-switching');
      if (!panel.hidden) {
        requestAnimationFrame(() => panel.classList.add('is-switching'));
      }
    }
    if (focus) tab.focus({preventScroll:true});
  };
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => activate(tab));
    tab.addEventListener('keydown', (event) => {
      let next;
      if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
      else if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = tabs.length - 1;
      else return;
      event.preventDefault();
      activate(tabs[next], true);
    });
  });
})();
