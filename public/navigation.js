const mobile = window.matchMedia('(max-width: 940px)');
const sidebar = document.querySelector('#sidebar');
const main = document.querySelector('#main');
const toggle = document.querySelector('#menuToggle');
const shade = document.querySelector('.drawer-shade');
let open = false;
let compact = localStorage.getItem('zr_sidebar') === 'compact';

function sync() {
  const drawer = mobile.matches;
  document.body.classList.toggle('drawer-open', drawer && open);
  document.body.classList.toggle('sidebar-compact', !drawer && compact);
  shade.hidden = !drawer || !open;
  sidebar.inert = drawer && !open;
  main.inert = drawer && open;
  toggle.setAttribute('aria-expanded', String(drawer ? open : !compact));
  toggle.setAttribute('aria-label', drawer ? 'Open navigation' : compact ? 'Expand sidebar' : 'Collapse sidebar');
  if (drawer && open) {
    sidebar.setAttribute('role', 'dialog');
    sidebar.setAttribute('aria-modal', 'true');
  } else {
    sidebar.removeAttribute('role');
    sidebar.removeAttribute('aria-modal');
  }
}

export function closeDrawer() {
  if (!open) return;
  open = false;
  sync();
  toggle.focus();
}

export function initializeNavigation() {
  sidebar.querySelectorAll('[data-nav]').forEach(button => {
    button.title = button.textContent.trim();
    button.setAttribute('aria-label', button.title);
  });
  toggle.addEventListener('click', () => {
    if (mobile.matches) {
      open = true;
      sync();
      sidebar.querySelector('.active').focus();
    } else {
      compact = !compact;
      localStorage.setItem('zr_sidebar', compact ? 'compact' : 'expanded');
      sync();
    }
  });
  sidebar.querySelector('.drawer-close').addEventListener('click', closeDrawer);
  shade.addEventListener('click', closeDrawer);
  document.addEventListener('keydown', event => {
    if (!open) return;
    if (event.key === 'Escape') closeDrawer();
    if (event.key !== 'Tab') return;
    const items = [...sidebar.querySelectorAll('a,button')].filter(element => element.getClientRects().length);
    const first = items[0];
    const last = items.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });
  mobile.addEventListener('change', () => {
    open = false;
    sync();
  });
  sync();
}
