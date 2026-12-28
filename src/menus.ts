import type { ModelView } from './camera';

type DesktopWindow = { isFullscreen(): Promise<boolean>; setFullscreen(value: boolean): Promise<void> };
type DesktopAPI = { window: { getCurrentWindow(): DesktopWindow } };

export function initializeMenus(onView: (view: ModelView) => void, onError: (error: unknown) => void) {
  const toolbar = document.querySelector<HTMLElement>('#toolbar')!;
  const menus = document.querySelector<HTMLElement>('#menus')!;
  const status = document.querySelector<HTMLElement>('#status')!;
  const toggle = document.querySelector<HTMLButtonElement>('#menu-toggle')!;
  const groups = Array.from(menus.querySelectorAll<HTMLDetailsElement>(':scope > details'));
  const fullscreen = document.querySelector<HTMLButtonElement>('#fullscreen')!;
  const desktop = (window as Window & { __TAURI__?: DesktopAPI }).__TAURI__?.window.getCurrentWindow();
  let desktopFullscreen = false;

  function fitDropdowns() {
    const viewport = window.visualViewport;
    const bottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
    for (const group of groups) {
      if (!group.open) continue;
      const panel = group.querySelector<HTMLElement>(':scope > .menu-items')!;
      panel.style.setProperty('--menu-max-height', `${Math.max(0, bottom - panel.getBoundingClientRect().top - 8)}px`);
    }
  }
  new ResizeObserver(fitDropdowns).observe(toolbar);
  window.addEventListener('resize', fitDropdowns);
  window.visualViewport?.addEventListener('resize', fitDropdowns);
  window.visualViewport?.addEventListener('scroll', fitDropdowns);

  function closeDropdowns() {
    menus.querySelectorAll<HTMLDetailsElement>('details').forEach(group => { group.open = false; });
  }

  function close() {
    closeDropdowns();
    if (toolbar.classList.contains('compact')) {
      menus.hidden = true;
      toolbar.classList.add('collapsed');
    }
    status.hidden = menus.hidden;
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-label', 'Open menu');
  }

  function collapse() {
    toolbar.classList.add('compact');
    toggle.hidden = false;
    close();
  }

  toggle.addEventListener('click', () => {
    if (!menus.hidden) { close(); return; }
    menus.hidden = false; status.hidden = false;
    toolbar.classList.remove('collapsed');
    toggle.setAttribute('aria-expanded', 'true');
    toggle.setAttribute('aria-label', 'Close menu');
  });
  for (const group of groups) {
    group.addEventListener('toggle', () => {
      if (group.open) for (const other of groups) if (other !== group) other.open = false;
      fitDropdowns();
    });
  }
  document.addEventListener('pointerdown', event => {
    if (!toolbar.contains(event.target as Node)) close();
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
    if (groups.some(group => group.open) || (!toggle.hidden && !menus.hidden)) {
      close();
      if (!toggle.hidden) toggle.focus();
    } else if (desktopFullscreen) {
      void setDesktopFullscreen(false).catch(onError);
    }
  });

  const chooser = document.querySelector<HTMLInputElement>('#file')!;
  document.querySelector('#open')!.addEventListener('click', () => {
    closeDropdowns();
    chooser.value = '';
    chooser.click();
  });
  for (const id of ['#save-image', '#save-animation']) document.querySelector(id)!.addEventListener('click', collapse);
  document.querySelector('#animation-editor')!.addEventListener('click', closeDropdowns);
  for (const id of ['#open-url', '#share-url']) document.querySelector(id)!.addEventListener('click', closeDropdowns);
  for (const button of Array.from(menus.querySelectorAll<HTMLButtonElement>('[data-view]'))) {
    button.addEventListener('click', () => {
      onView(button.dataset.view as ModelView);
      closeDropdowns();
    });
  }

  async function setDesktopFullscreen(value: boolean) {
    await desktop!.setFullscreen(value);
    desktopFullscreen = value;
    fullscreen.textContent = value ? 'Exit full screen' : 'Full screen';
  }
  fullscreen.disabled = !desktop && !document.fullscreenEnabled;
  fullscreen.addEventListener('click', () => {
    closeDropdowns();
    const change = desktop
      ? desktop.isFullscreen().then(value => setDesktopFullscreen(!value))
      : document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
    void change.catch(onError);
  });
  document.addEventListener('fullscreenchange', () => {
    fullscreen.textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen';
  });

  return {
    expand() {
      toolbar.classList.remove('compact', 'collapsed');
      menus.hidden = false; status.hidden = false; toggle.hidden = true;
      close();
    },
    collapse,
  };
}
