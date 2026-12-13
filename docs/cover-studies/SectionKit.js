// SectionKit
// Shared behaviour for the sections (see docs/SectionsSpec.md): tap-to-copy words.
// Runs as a plain <script> or through new Function(code)(); a second run in the same document does nothing.
(() => {
  const KIT_FLAG = 'sectionKit';
  const COPIED_LABEL = '복사했어요';
  const COPY_FAILED_LABEL = '복사하지 못했어요';
  const COPIED_MS = 1600;
  const root = document.documentElement;

  // Guest links (docs/SectionsSpec.md 2-0): ?k=<key> looks the guest's name up in guests.json (key → name), so the
  // name itself never sits in the address. Read on each call, so it always matches the address bar. Defined before
  // the run-once check below, so the cover and the sections can rely on it whichever script reaches it first.
  const GUEST_KEY_PARAM = 'k';
  const GUESTS_URL = 'guests.json';
  const GUEST_KEY_PATTERN = /^[a-z0-9]{4,16}$/;
  const GUEST_NAME_MAX_LETTERS = 12;

  const normalizeGuestName = (raw) => {
    const name = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : '';

    return Array.from(name).slice(0, GUEST_NAME_MAX_LETTERS).join('');
  };

  // Resolves to the guest's name, or '' with no key, an unknown key, or no guests.json (e.g. offline).
  const loadGuestName = async () => {
    const key = (new URLSearchParams(window.location.search).get(GUEST_KEY_PARAM) ?? '').trim().toLowerCase();

    if (!GUEST_KEY_PATTERN.test(key)) {
      return '';
    }

    try {
      const response = await fetch(GUESTS_URL);

      if (!response.ok) {
        return '';
      }

      const guests = await response.json();

      // Own keys only, so a key like "constructor" never reads something off the prototype.
      if (!guests || typeof guests !== 'object' || !Object.prototype.hasOwnProperty.call(guests, key)) {
        return '';
      }

      return normalizeGuestName(guests[key]);
    } catch {
      return '';
    }
  };

  // The address to pass on: without the guest's key, so a forwarded link does not greet someone else by name.
  const getShareUrl = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete(GUEST_KEY_PARAM);

    return url.href;
  };

  window.InvitationKit = { loadGuestName, getShareUrl };

  if (root.dataset[KIT_FLAG] === 'ready') {
    return;
  }

  root.dataset[KIT_FLAG] = 'ready';

  // Per button: its original child nodes and the pending restore timer, so a second tap keeps the original.
  const copyStates = new WeakMap();

  // A button's aria-label hides its changed text from screen readers, so one shared live region
  // announces the copy. It sits at the end of <body>, outside every section. It is made when the kit
  // starts (a live region added at the moment of the change often misses that first change),
  // and made again on the next copy if something removed it.
  const getAnnouncer = () => {
    const existing = document.querySelector('[data-kit-announcer]');

    if (existing) {
      return existing;
    }

    const announcer = document.createElement('div');

    announcer.className = 'visually-hidden';
    announcer.setAttribute('aria-live', 'polite');
    announcer.setAttribute('data-kit-announcer', '');
    document.body.appendChild(announcer);

    return announcer;
  };

  // Clear first so repeating the same words is announced again.
  const announce = (message) => {
    const announcer = getAnnouncer();

    announcer.textContent = '';
    setTimeout(() => {
      announcer.textContent = message;
    }, 50);
  };

  // Old browsers and non-secure pages: copy through a temporary, off-screen textarea.
  // Returns whether the browser says it copied; execCommand may also throw or be missing.
  const copyWithTextarea = (text) => {
    const textarea = document.createElement('textarea');
    const activeElement = document.activeElement;

    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '0';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    // 16px keeps iOS from zooming in when the textarea is selected.
    textarea.style.fontSize = '16px';
    document.body.appendChild(textarea);

    try {
      textarea.select();
      // iOS selects nothing with select() alone on a readonly field.
      textarea.setSelectionRange(0, text.length);

      return document.execCommand('copy') === true;
    } catch {
      return false;
    } finally {
      textarea.remove();

      if (activeElement instanceof HTMLElement) {
        activeElement.focus();
      }
    }
  };

  // Resolves to whether the text reached the clipboard: the clipboard API first, the textarea if it fails.
  const writeClipboard = async (text) => {
    const clipboard = navigator.clipboard;

    if (clipboard && typeof clipboard.writeText === 'function') {
      try {
        await clipboard.writeText(text);

        return true;
      } catch {
        return copyWithTextarea(text);
      }
    }

    return copyWithTextarea(text);
  };

  // Shows the result in place of the button's words for a moment, then puts the words back.
  const showFeedback = (button, label) => {
    const saved = copyStates.get(button);
    const originalNodes = saved ? saved.nodes : [...button.childNodes];

    if (saved) {
      clearTimeout(saved.timer);
    }

    button.textContent = label;
    announce(label);

    const timer = setTimeout(() => {
      // Not replaceChildren: iOS 13 does not have it.
      button.textContent = '';
      button.append(...originalNodes);
      copyStates.delete(button);
    }, COPIED_MS);

    copyStates.set(button, { nodes: originalNodes, timer });
  };

  const copyFrom = async (button, text) => {
    const isCopied = await writeClipboard(text);

    showFeedback(button, isCopied ? COPIED_LABEL : COPY_FAILED_LABEL);
  };

  const handleDocumentClick = (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const copyButton = target ? target.closest('button[data-copy]') : null;
    const urlButton = target ? target.closest('button[data-copy-url]') : null;

    if (copyButton) {
      copyFrom(copyButton, copyButton.dataset.copy ?? '');

      return;
    }

    if (urlButton) {
      copyFrom(urlButton, getShareUrl());
    }
  };

  getAnnouncer();
  document.addEventListener('click', handleDocumentClick);
})();
