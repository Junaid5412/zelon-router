(() => {
  const root = document.documentElement;
  const body = document.body;
  const sidebar = document.getElementById('sidebar');
  const menuToggle = document.getElementById('menuToggle');
  const overlay = document.getElementById('mobileOverlay');
  const themeToggle = document.getElementById('themeToggle');
  const searchInput = document.getElementById('docSearch');
  const searchEmpty = document.getElementById('searchEmpty');
  const navLinks = Array.from(document.querySelectorAll('.nav-link'));
  const sections = navLinks
    .map((link) => document.querySelector(link.getAttribute('href')))
    .filter(Boolean);

  const setTheme = (theme) => {
    root.dataset.theme = theme;
    try {
      localStorage.setItem('zelon-docs-theme', theme);
    } catch {
      // Storage can be disabled.
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'light' ? '#f7f8fb' : '#070a0f');
    themeToggle?.setAttribute('aria-label', theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme');
  };

  let storedTheme = null;
  try {
    storedTheme = localStorage.getItem('zelon-docs-theme');
  } catch {
    storedTheme = null;
  }
  if (storedTheme === 'light' || storedTheme === 'dark') {
    setTheme(storedTheme);
  } else if (window.matchMedia?.('(prefers-color-scheme: light)').matches) {
    setTheme('light');
  } else {
    setTheme('dark');
  }

  themeToggle?.addEventListener('click', () => {
    setTheme(root.dataset.theme === 'light' ? 'dark' : 'light');
  });

  const closeNav = () => {
    body.classList.remove('nav-open');
    menuToggle?.setAttribute('aria-expanded', 'false');
    if (overlay) overlay.hidden = true;
  };

  const openNav = () => {
    body.classList.add('nav-open');
    menuToggle?.setAttribute('aria-expanded', 'true');
    if (overlay) overlay.hidden = false;
  };

  menuToggle?.addEventListener('click', () => {
    if (body.classList.contains('nav-open')) closeNav();
    else openNav();
  });
  overlay?.addEventListener('click', closeNav);
  sidebar?.addEventListener('click', (event) => {
    if (event.target.closest('a')) closeNav();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeNav();
    if (event.key === '/' && document.activeElement !== searchInput) {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      event.preventDefault();
      searchInput?.focus();
    }
  });

  const normalize = (value) => String(value || '').toLowerCase().replace(/\s+/g, ' ').trim();

  const filterNav = () => {
    const query = normalize(searchInput?.value);
    let visible = 0;
    for (const link of navLinks) {
      const haystack = normalize(`${link.textContent} ${link.getAttribute('href')}`);
      const show = !query || haystack.includes(query);
      link.hidden = !show;
      if (show) visible += 1;
    }
    for (const group of document.querySelectorAll('.nav-group')) {
      const links = Array.from(group.querySelectorAll('.nav-link'));
      group.hidden = links.every((link) => link.hidden);
    }
    if (searchEmpty) searchEmpty.hidden = visible > 0;
  };

  searchInput?.addEventListener('input', filterNav);

  const copyText = async (text) => {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  };

  for (const button of document.querySelectorAll('[data-copy]')) {
    button.addEventListener('click', async () => {
      const code = button.closest('.code')?.querySelector('pre code');
      if (!code) return;
      const original = button.textContent;
      try {
        await copyText(code.textContent);
        button.textContent = 'Copied';
        button.classList.add('copied');
      } catch {
        button.textContent = 'Failed';
      }
      setTimeout(() => {
        button.textContent = original;
        button.classList.remove('copied');
      }, 1600);
    });
  }

  if ('IntersectionObserver' in window && sections.length) {
    const byId = new Map();
    for (const link of navLinks) {
      const id = link.getAttribute('href')?.slice(1);
      if (id) byId.set(id, link);
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (!visible.length) return;
        const id = visible[0].target.id;
        for (const link of navLinks) link.classList.toggle('active', link === byId.get(id));
      },
      { rootMargin: '-18% 0px -70% 0px', threshold: 0 },
    );

    for (const section of sections) observer.observe(section);
  }

  if (window.matchMedia) {
    const mobile = window.matchMedia('(min-width: 1025px)');
    mobile.addEventListener?.('change', (event) => {
      if (event.matches) closeNav();
    });
  }
})();
