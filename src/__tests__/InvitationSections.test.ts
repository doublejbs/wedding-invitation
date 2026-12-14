import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// The invitation itself is plain HTML under docs/cover-studies (see docs/SectionsSpec.md).
// These tests read those files, mount one section at a time and run its scripts.
const STUDIES_DIR = resolve(process.cwd(), 'docs/cover-studies');

const BUILD_SCRIPT = resolve(process.cwd(), 'scripts/BuildInvitation.py');

const COPIED_LABEL = '복사했어요';

const COPY_FAILED_LABEL = '복사하지 못했어요';

const ANNOUNCE_DELAY_MS = 50;

// jsdom has no clipboard; whatever the tests put on navigator is put back after each test.
const ORIGINAL_CLIPBOARD = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

const COPY_FEEDBACK_MS = 2000;

const SECTION_ORDER = ['커버', '인사말', '두 사람', '사진', '예식 안내', '오시는 길', '마음 전하실 곳', '신청곡', '마무리'];

const TITLED_SECTIONS = ['오시는 길', '마음 전하실 곳', '신청곡'];

// Sections whose title is not their name: the song request asks its question as the title.
const SECTION_TITLES: Record<string, string> = { 신청곡: '예식에서 함께 듣고 싶은노래를 남겨 주세요' };

const CENTRED_SECTIONS = ['오시는 길', '마음 전하실 곳'];

const DARK_SECTIONS: string[] = [];

const readStudy = (fileName: string) => {
  return readFileSync(resolve(STUDIES_DIR, fileName), 'utf-8');
};

const runScript = (code: string) => {
  // Each script gets its own function scope, so top-level constants never collide between tests.
  new Function(code)();
};

// Mounts a section file into the test document: its <section> markup, then SectionKit.js, then its inline scripts.
const mountSection = (fileName: string) => {
  const source = readStudy(fileName);
  const markup = source.match(/<section[\s\S]*<\/section>/);

  if (!markup) {
    throw new Error(`${fileName} has no <section> element`);
  }

  document.body.innerHTML = markup[0];
  runScript(readStudy('SectionKit.js'));

  const inlineScripts = [...source.matchAll(/<script>([\s\S]*?)<\/script>/g)];

  inlineScripts.forEach((script) => {
    runScript(script[1]);
  });

  return document.body.firstElementChild as HTMLElement;
};

const query = <T extends HTMLElement>(selector: string) => {
  const element = document.querySelector<T>(selector);

  if (!element) {
    throw new Error(`${selector} not found`);
  }

  return element;
};

// The photo sections carry no words at all; only the enlarged-photo dialog may hold a label.
const expectNoTextOutsideViewer = (section: HTMLElement) => {
  const copy = section.cloneNode(true) as HTMLElement;

  copy.querySelectorAll('[role="dialog"]').forEach((dialog) => {
    dialog.remove();
  });

  expect(copy.textContent?.trim()).toBe('');
};

const stubClipboard = () => {
  const writeText = vi.fn(async (_text: string) => {});

  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

  return writeText;
};

const stubFailingClipboard = () => {
  const writeText = vi.fn(async (_text: string) => {
    throw new DOMException('Write permission denied.', 'NotAllowedError');
  });

  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

  return writeText;
};

const removeClipboard = () => {
  Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
};

// The textarea fallback: document.execCommand('copy') answers whether it copied.
const stubExecCommand = (isCopied: boolean) => {
  const execCommand = vi.fn((_command: string) => isCopied);

  Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true });

  return execCommand;
};

const restoreClipboard = () => {
  if (ORIGINAL_CLIPBOARD) {
    Object.defineProperty(navigator, 'clipboard', ORIGINAL_CLIPBOARD);

    return;
  }

  Reflect.deleteProperty(navigator, 'clipboard');
};

const flushPromises = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  restoreClipboard();
  Reflect.deleteProperty(document, 'execCommand');
  document.body.innerHTML = '';
});

describe('Invitation.html (built)', () => {
  let page = '';

  let builtDocument: Document;

  beforeAll(() => {
    execFileSync('python3', [BUILD_SCRIPT], { cwd: STUDIES_DIR });
    page = readStudy('Invitation.html');
    builtDocument = new DOMParser().parseFromString(page, 'text/html');
  });

  it('holds every section in the agreed order', () => {
    const labels = [...builtDocument.querySelectorAll('main > section')].map((section) => {
      return section.getAttribute('aria-label');
    });

    expect(labels).toEqual(SECTION_ORDER);
  });

  it('titles each detail section with its Korean name and uses no English titles', () => {
    TITLED_SECTIONS.forEach((label) => {
      const section = builtDocument.querySelector(`section[aria-label="${label}"]`);
      const titles = section?.querySelectorAll('h2') ?? [];

      expect(section?.classList.contains('section--detail'), label).toBe(true);
      expect(titles, label).toHaveLength(1);
      expect(titles[0]?.classList.contains('section-title'), label).toBe(true);
      expect(titles[0]?.textContent?.trim(), label).toBe(SECTION_TITLES[label] ?? label);
    });

    const headings = [...builtDocument.querySelectorAll('main > section h2')].map((heading) => heading.textContent?.trim());

    expect(headings).toEqual(TITLED_SECTIONS.map((label) => SECTION_TITLES[label] ?? label));
    expect(builtDocument.querySelector('.section-kicker')).toBeNull();
    expect(readStudy('SectionKit.css')).not.toContain('.section-kicker');
  });

  it('has no drawings in the sections', () => {
    const drawings = [...builtDocument.querySelectorAll('main > section svg, main > section .crayon-art')];

    expect(drawings).toHaveLength(0);
    expect(readStudy('SectionKit.css')).not.toContain('.crayon-art');
  });

  it('has no facing pairs in the sections after the ceremony', () => {
    CENTRED_SECTIONS.forEach((label) => {
      const section = builtDocument.querySelector(`section[aria-label="${label}"]`);

      expect(section, label).not.toBeNull();
      expect(section?.querySelector('.pair'), label).toBeNull();
    });
  });

  it('draws actions as pill buttons and keeps the underline for text that copies itself', () => {
    const kit = readStudy('SectionKit.css');
    const readClasses = (selector: string) => {
      return [...builtDocument.querySelectorAll(selector)].map((element) => [...element.classList].sort().join(' '));
    };

    expect(kit).toMatch(/\n\.pill \{[^}]*min-height: 46px;[^}]*background: var\(--ink\);[^}]*color: var\(--pill-text\);/);
    expect(kit).toMatch(/\n\.pill--line \{[^}]*min-height: 44px;[^}]*border: 1px solid var\(--ink\);/);
    expect(kit).toMatch(/\n\.pill:focus-visible \{[^}]*outline: 2px solid var\(--ink\);/);
    expect(kit).toMatch(/\n\.pill:disabled \{[^}]*opacity: 0\.35;/);
    expect(kit.indexOf('\n.pill--line {')).toBeGreaterThan(kit.indexOf('\n.pill {'));
    expect(kit).toMatch(/\n\.section--dark \{[^}]*--pill-text: #161616;/);
    expect(readClasses('a[data-add-calendar]')).toEqual(['pill']);
    expect(readClasses('button[data-share]')).toEqual(['closing__share pill']);
    expect(readClasses('button[data-copy-url]')).toEqual([]);
    expect(readClasses('form[data-songs] button[type="submit"]')).toEqual(['pill']);
    expect(readClasses('a[data-map]')).toEqual(['pill pill--line', 'pill pill--line', 'pill pill--line']);
    builtDocument.querySelectorAll('button[data-copy]').forEach((button) => {
      expect(button.classList.contains('crayon-link'), button.getAttribute('data-copy') ?? '').toBe(true);
    });
  });

  it('lays the photos out on a scrapbook page', () => {
    const photosSection = builtDocument.querySelector('section[aria-label="사진"]');

    expect(photosSection?.querySelector('[data-scrap]')).not.toBeNull();
    expect(photosSection?.querySelectorAll('button[data-photo]')).toHaveLength(18);
  });

  it('puts every section on the same paper: no black section', () => {
    const dark = [...builtDocument.querySelectorAll('main > section[data-tone="dark"]')].map((section) => {
      return section.getAttribute('aria-label');
    });

    expect(dark).toEqual(DARK_SECTIONS);
  });

  it('leaves the greeting and photos sections without a title', () => {
    expect(builtDocument.querySelector('section[aria-label="인사말"] .section-title')).toBeNull();
    expect(builtDocument.querySelector('section[aria-label="사진"] .section-title')).toBeNull();
  });

  it('puts the envelope layer after main, so the real cover comes first in the document', () => {
    const envelope = builtDocument.querySelector<HTMLElement>('body > [data-envelope]');
    const main = builtDocument.querySelector('body > main');

    expect(envelope).not.toBeNull();
    expect(envelope?.getAttribute('aria-label')).toBe('청첩장 봉투');
    expect(main?.querySelector('[data-envelope]')).toBeNull();
    expect((envelope?.compareDocumentPosition(main as Node) ?? 0) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(page.indexOf('const ENVELOPE')).toBeLessThan(page.indexOf('const CANVAS'));
  });

  it('inlines the shared kit exactly once and keeps no external kit references', () => {
    expect(page.split('/* SectionKit */').length - 1).toBe(1);
    expect(page.split('// SectionKit').length - 1).toBe(1);
    expect(page).not.toContain('SectionKit.css');
    expect(page).not.toContain('SectionKit.js');
  });

  it('stays in the cover tone: no tables, shadows or English venue name', () => {
    expect(builtDocument.querySelector('table')).toBeNull();
    expect(page).not.toContain('box-shadow');
    expect(page).not.toMatch(/Sikmulgwan/i);
  });
});

describe('site/ (deploy build)', () => {
  const SITE_URL = 'https://example.test';

  const SITE_DIR = resolve(process.cwd(), 'site');

  const SITE_SCRIPT = resolve(process.cwd(), 'scripts/BuildSite.py');

  let siteDocument: Document;

  // Width and height sit in the IHDR chunk, right after the 8-byte PNG signature.
  const readPngSize = (fileName: string) => {
    const bytes = readFileSync(resolve(SITE_DIR, fileName));

    expect(bytes.subarray(1, 4).toString('ascii')).toBe('PNG');

    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  };

  const readMeta = (selector: string) => {
    return siteDocument.querySelector(selector)?.getAttribute('content') ?? siteDocument.querySelector(selector)?.getAttribute('href');
  };

  beforeAll(() => {
    execFileSync('python3', [SITE_SCRIPT, SITE_URL], { cwd: process.cwd() });
    siteDocument = new DOMParser().parseFromString(readFileSync(resolve(SITE_DIR, 'index.html'), 'utf-8'), 'text/html');
  });

  it('ships the greenhouse drawing as the favicon in every size browsers ask for', () => {
    expect(readMeta('link[rel="icon"][type="image/svg+xml"]')).toBe('/favicon.svg');
    expect(readMeta('link[rel="icon"][sizes="32x32"]')).toBe('/favicon-32.png');
    expect(readMeta('link[rel="apple-touch-icon"]')).toBe('/apple-touch-icon.png');
    expect(readFileSync(resolve(SITE_DIR, 'favicon.svg'), 'utf-8')).toContain('<svg');
    expect(readPngSize('favicon-32.png')).toEqual({ width: 32, height: 32 });
    expect(readPngSize('apple-touch-icon.png')).toEqual({ width: 180, height: 180 });
  });

  it('shares the greenhouse card as the link preview, with absolute addresses for KakaoTalk', () => {
    expect(readMeta('meta[property="og:image"]')).toBe(`${SITE_URL}/og-image.png`);
    expect(readMeta('meta[property="og:image:width"]')).toBe('1200');
    expect(readMeta('meta[property="og:image:height"]')).toBe('630');
    expect(readMeta('meta[property="og:url"]')).toBe(`${SITE_URL}/`);
    expect(readMeta('meta[name="twitter:image"]')).toBe(`${SITE_URL}/og-image.png`);
    expect(readMeta('meta[property="og:title"]')).toBeTruthy();
    expect(readMeta('meta[property="og:description"]')).toBeTruthy();
    expect(readPngSize('og-image.png')).toEqual({ width: 1200, height: 630 });
  });

  it('ships no bundled web fonts', () => {
    expect(readFileSync(resolve(SITE_DIR, 'index.html'), 'utf-8')).not.toMatch(/fonts\/[\w.-]+\.woff2/);
    expect(existsSync(resolve(SITE_DIR, 'fonts'))).toBe(false);
  });

  it('ships every section illustration the page shows', () => {
    const page = readFileSync(resolve(SITE_DIR, 'index.html'), 'utf-8');
    const names = [...new Set([...page.matchAll(/illustrations\/([\w-]+\.png)/g)].map((match) => match[1]))];

    expect(names.sort()).toEqual(['arch.png', 'envelope.png', 'greenhouse.png', 'greeting.png', 'record.png', 'share.png']);
    names.forEach((name) => {
      expect(existsSync(resolve(SITE_DIR, 'illustrations', name)), name).toBe(true);
    });
  });

  it('ships the cut-out photos the families section shows', () => {
    const page = readFileSync(resolve(SITE_DIR, 'index.html'), 'utf-8');
    const cutNames = [...new Set([...page.matchAll(/photos\/(photo-\d{2}(?:-bouquet)?-cut\.webp)/g)].map((match) => match[1]))];

    expect(cutNames.sort()).toEqual(['photo-02-bouquet-cut.webp', 'photo-09-cut.webp', 'photo-10-cut.webp']);

    cutNames.forEach((name) => {
      expect(existsSync(resolve(SITE_DIR, 'photos', name)), name).toBe(true);
    });
  });

  it('ships both sizes of every photo the page shows', () => {
    const page = readFileSync(resolve(SITE_DIR, 'index.html'), 'utf-8');
    const smallNames = [...new Set([...page.matchAll(/photos\/(photo-\d{2})-sm\.jpg/g)].map((match) => match[1]))];

    expect(smallNames.length).toBeGreaterThanOrEqual(18);

    smallNames.forEach((name) => {
      expect(existsSync(resolve(SITE_DIR, 'photos', `${name}-sm.jpg`)), `${name}-sm.jpg`).toBe(true);
      expect(existsSync(resolve(SITE_DIR, 'photos', `${name}.jpg`)), `${name}.jpg`).toBe(true);
    });
  });

  it('shows the scrapbook page on the main page and ships no second page', () => {
    expect(siteDocument.querySelector('[data-scrap]')).not.toBeNull();
    expect(siteDocument.querySelectorAll('button[data-photo]')).toHaveLength(18);
    expect(readFileSync(resolve(SITE_DIR, 'index.html'), 'utf-8')).not.toContain('box-shadow');
    expect(existsSync(resolve(SITE_DIR, 'mosaic.html'))).toBe(false);
  });

  it('ships the calendar event next to the page', () => {
    expect(readFileSync(resolve(SITE_DIR, 'wedding.ics'), 'utf-8')).toContain('BEGIN:VEVENT');
  });

  it('ships the guest list as a key → name map next to the page', () => {
    const guests: unknown = JSON.parse(readFileSync(resolve(SITE_DIR, 'guests.json'), 'utf-8'));

    expect(guests).toEqual(JSON.parse(readStudy('share/guests.json')));
    expect(guests !== null && typeof guests === 'object' && !Array.isArray(guests)).toBe(true);
    Object.entries(guests as Record<string, unknown>).forEach(([key, name]) => {
      expect(key).toMatch(/^[a-z0-9]{4,16}$/);
      expect(typeof name).toBe('string');
    });
  });

  it('ships the stamp paper the envelope stamp sits in', () => {
    expect(readPngSize('textures/stamp-frame.png').width).toBeGreaterThan(400);
  });
});

describe('EnvelopeIntro.html', () => {
  const AUTO_OPEN_MS = 5000;

  // Pull (0.32s) plus grow (0.55s), with room to spare.
  const OPEN_ANIMATION_MS = 1300;

  const COVER_MARKUP = '<section class="card" aria-label="커버"><h1 id="title">WEDDING INVITATION</h1><canvas id="greenhouse"></canvas></section>';

  const stubReducedMotion = (matches: boolean) => {
    vi.stubGlobal('matchMedia', () => ({ matches, addEventListener: () => {}, removeEventListener: () => {} }));
  };

  // The envelope layer, then a stand-in cover inside main, then the envelope script, as the built page has them.
  const mountEnvelope = () => {
    const source = readStudy('EnvelopeIntro.html');
    const markup = source.match(/<div class="envelope"[\s\S]*<\/div>\s*(?=<script)/);
    const script = source.match(/<script>([\s\S]*?)<\/script>/);

    if (!markup || !script) {
      throw new Error('EnvelopeIntro.html has no envelope layer or script');
    }

    document.body.innerHTML = `<main>${COVER_MARKUP}</main>${markup[0]}`;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({ drawImage: () => {} }) as never);
    runScript(script[1]);

    return query('[data-envelope]');
  };

  const countOpenEvents = () => {
    const opened = vi.fn();

    document.addEventListener('envelopeopen', opened);

    return opened;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    stubReducedMotion(false);
  });

  afterEach(() => {
    document.documentElement.style.overflow = '';
  });

  it('shows a closed white envelope with only the stamp on it and locks the page behind it', () => {
    const envelope = mountEnvelope();
    const sleeve = query<HTMLButtonElement>('button.envelope__sleeve');
    const photos = [...envelope.querySelectorAll('.envelope__stamp img.envelope__photo')].map((photo) => photo.getAttribute('src'));

    expect(envelope.dataset.state).toBe('closed');
    expect(envelope.hasAttribute('data-ready')).toBe(true);
    expect(document.documentElement.style.overflow).toBe('hidden');
    expect(query('main').hasAttribute('inert')).toBe(true);
    expect(sleeve.getAttribute('aria-label')).toBe('봉투 열기');
    expect(query<HTMLImageElement>('.envelope__stamp img.envelope__frame').getAttribute('src')).toBe('textures/stamp-frame.png');
    expect(photos).toEqual(['photos/photo-12.jpg', 'photos/photo-04.jpg']);
    expect(sleeve.textContent?.trim()).toBe('');
    expect(envelope.textContent).not.toMatch(/소중한|JINYONG|HARIM/);
    expect(query('.envelope__hint').textContent?.trim()).toBe('봉투를 눌러 열어 보세요');
  });

  it('fills the insert with a copy of the real cover, hidden from screen readers and without duplicate ids', () => {
    mountEnvelope();
    const card = query('.envelope__card');

    expect(card.getAttribute('aria-hidden')).toBe('true');
    expect(card.querySelector('section.card h1')?.textContent).toBe('WEDDING INVITATION');
    expect(card.querySelector('canvas')).not.toBeNull();
    expect(card.querySelector('[id]')).toBeNull();
    expect(document.querySelectorAll('#greenhouse')).toHaveLength(1);
  });

  it('opens by itself after five seconds of nothing, then hands the page back', async () => {
    const opened = countOpenEvents();
    const envelope = mountEnvelope();

    await vi.advanceTimersByTimeAsync(AUTO_OPEN_MS - 1);

    expect(envelope.dataset.state).toBe('closed');

    await vi.advanceTimersByTimeAsync(1);

    expect(envelope.dataset.state).toBe('opening');

    await vi.advanceTimersByTimeAsync(OPEN_ANIMATION_MS);

    expect(envelope.dataset.state).toBe('open');
    expect(envelope.hidden).toBe(true);
    expect(document.documentElement.style.overflow).toBe('');
    expect(query('main').hasAttribute('inert')).toBe(false);
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it('opens on a tap before the five seconds are up, and only once', async () => {
    const opened = countOpenEvents();
    const envelope = mountEnvelope();

    await vi.advanceTimersByTimeAsync(1200);
    query<HTMLButtonElement>('button.envelope__sleeve').click();

    expect(envelope.dataset.state).toBe('opening');

    query<HTMLButtonElement>('button.envelope__sleeve').click();
    await vi.advanceTimersByTimeAsync(AUTO_OPEN_MS + OPEN_ANIMATION_MS);

    expect(envelope.dataset.state).toBe('open');
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it('opens at once, without the pull and grow, when motion is reduced', async () => {
    stubReducedMotion(true);
    const opened = countOpenEvents();
    const envelope = mountEnvelope();

    query<HTMLButtonElement>('button.envelope__sleeve').click();
    await vi.advanceTimersByTimeAsync(0);

    expect(envelope.dataset.state).toBe('open');
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it('sits on the page paper and rises in slowly, then opens in one unbroken motion that is still running at 1 second', async () => {
    const source = readStudy('EnvelopeIntro.html');

    expect(source).toMatch(/\.envelope::before \{[^}]*background: var\(--paper\) url\("textures\/paper\.png"\)/);
    expect(source).toMatch(/\.envelope__stage \{[^}]*animation: envelope-rise 1200ms/);
    expect(source).toMatch(/\.envelope__sleeve:active \{[^}]*scale\(0\.98\)/);
    expect(source).toMatch(/\.envelope__card \{[^}]*border: 1px solid rgba\(22, 22, 22, 0\.05\);/);
    expect(source).toContain('.animate(');

    const envelope = mountEnvelope();

    query<HTMLButtonElement>('button.envelope__sleeve').click();
    await vi.advanceTimersByTimeAsync(1000);

    expect(envelope.dataset.state).toBe('opening');

    await vi.advanceTimersByTimeAsync(OPEN_ANIMATION_MS - 1000);

    expect(envelope.dataset.state).toBe('open');
  });

  it('remembers nothing between visits and steps aside on its own if its script never runs', () => {
    const source = readStudy('EnvelopeIntro.html');

    expect(source).not.toMatch(/localStorage|sessionStorage|document\.cookie/);
    expect(source).toMatch(/\.envelope:not\(\[data-ready\]\) \{[^}]*animation: [^;]*6s/);
    expect(source).not.toContain('box-shadow');
  });
});

describe('GreenhouseCover.html', () => {
  const CANVAS_WIDTH = 350;

  const CANVAS_HEIGHT = 357;

  const RESIZE_SETTLE_MS = 400;

  // A 2D context that accepts every call, so the crayon drawing code can run in jsdom.
  const createContextStub = () => {
    const gradient = { addColorStop: () => {} };

    return new Proxy(
      {},
      {
        get: (_target, property) => {
          if (property === 'createLinearGradient' || property === 'createRadialGradient' || property === 'createPattern') {
            return () => gradient;
          }

          if (property === 'measureText') {
            return () => ({ width: 0 });
          }

          return () => {};
        },
        set: () => true,
      },
    );
  };

  const setVisibility = (state: 'visible' | 'hidden') => {
    Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  };

  // Mounts the cover markup and runs only its first script (the greenhouse); the second one is the weather layer.
  const mountCover = () => {
    const source = readStudy('GreenhouseCover.html');
    const markup = source.match(/<main[\s\S]*<\/main>/);
    const script = source.match(/<script>([\s\S]*?)<\/script>/);

    if (!markup || !script) {
      throw new Error('GreenhouseCover.html has no <main> or <script>');
    }

    document.body.innerHTML = markup[0];
    runScript(script[1]);

    return query<HTMLCanvasElement>('#greenhouse');
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => createContextStub() as never);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(CANVAS_WIDTH);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(CANVAS_HEIGHT);
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  });

  afterEach(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  });

  it('holds the greenhouse intro until the page is actually on screen', async () => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });

    const canvas = mountCover();

    await vi.advanceTimersByTimeAsync(3000);

    expect(canvas.dataset.intro).toBe('waiting');

    setVisibility('visible');
    await vi.advanceTimersByTimeAsync(100);

    expect(canvas.dataset.intro).toBe('playing');
  });

  it('starts the intro on its own once the page is loaded and visible, then finishes', async () => {
    const canvas = mountCover();

    await vi.advanceTimersByTimeAsync(2000);

    expect(['playing', 'done']).toContain(canvas.dataset.intro);

    await vi.advanceTimersByTimeAsync(20000);

    expect(canvas.dataset.intro).toBe('done');
  });

  it('waits for the envelope to open before the greenhouse grows, when the page has one', async () => {
    document.body.innerHTML = '<div data-envelope data-ready data-state="closed"></div>';

    const source = readStudy('GreenhouseCover.html');
    const markup = source.match(/<main[\s\S]*<\/main>/)?.[0] ?? '';
    const script = source.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? '';

    document.body.insertAdjacentHTML('beforeend', markup);
    runScript(script);
    const gated = query<HTMLCanvasElement>('#greenhouse');

    await vi.advanceTimersByTimeAsync(4000);

    expect(gated.dataset.intro).toBe('waiting');

    document.dispatchEvent(new Event('envelopeopen'));
    await vi.advanceTimersByTimeAsync(100);

    expect(gated.dataset.intro).toBe('playing');
  });

  it('keeps playing when the viewport only changes height, as mobile address bars do', async () => {
    const canvas = mountCover();

    await vi.advanceTimersByTimeAsync(300);

    expect(canvas.dataset.intro).toBe('playing');

    window.dispatchEvent(new Event('resize'));
    await vi.advanceTimersByTimeAsync(RESIZE_SETTLE_MS);

    expect(canvas.dataset.intro).toBe('playing');
  });
});

describe('GreenhouseCover.html weather', () => {
  const WEATHER_KINDS = ['clear', 'cloudy', 'rain', 'snow', 'fog', 'storm', 'night'];

  const SCENE_SIZE = 350;

  const WATCH_MS = 1200;

  // Every scene has to visibly move: something drawn must shift by at least this many pixels within a second.
  const MIN_SHIFT_PX = 6;

  const SHAPE_CALLS = ['arc', 'ellipse', 'moveTo', 'lineTo', 'fillRect', 'rect', 'translate'];

  type Frame = number[][];

  let frames: Frame[] = [];

  // How many times the weather layer painted a line or a fill, to tell outlined shapes from plain ones.
  let paints = { stroke: 0, fill: 0 };

  // Records the geometry the weather layer draws, one list of shapes per frame (a frame starts at clearRect).
  // Each recorder writes to the list it was made with, so a loop left over from an earlier test cannot leak in.
  const createRecorder = (target: Frame[]) => {
    const gradient = { addColorStop: () => {} };

    return new Proxy(
      {},
      {
        get: (_target, property) => {
          if (property === 'clearRect') {
            return () => {
              target.push([]);
            };
          }

          if (typeof property === 'string' && SHAPE_CALLS.includes(property)) {
            return (...values: number[]) => {
              target.at(-1)?.push(values);
            };
          }

          if (property === 'createLinearGradient' || property === 'createRadialGradient') {
            return () => gradient;
          }

          if (property === 'stroke' || property === 'fill') {
            return () => {
              paints[property] += 1;
            };
          }

          return () => {};
        },
        set: () => true,
      },
    );
  };

  const createSilentContext = () => {
    return new Proxy({}, { get: () => () => ({ addColorStop: () => {}, width: 0 }), set: () => true });
  };

  // Largest change of any number between the same shape in two frames.
  const measureShift = (before: Frame, after: Frame) => {
    let shift = 0;

    before.forEach((shape, index) => {
      const later = after[index];

      if (!later) {
        return;
      }

      shape.forEach((value, position) => {
        shift = Math.max(shift, Math.abs(value - (later[position] ?? value)));
      });
    });

    return shift;
  };

  // Both cover scripts share one scope on the real page, so they run here as one script too.
  const mountCoverWithWeather = (kind: string) => {
    const source = readStudy('GreenhouseCover.html');
    const markup = source.match(/<main[\s\S]*<\/main>/);
    const scripts = [...source.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((script) => script[1]);

    if (!markup || scripts.length < 2) {
      throw new Error('GreenhouseCover.html has no <main> or is missing its weather script');
    }

    window.location.hash = `#${kind}`;
    document.body.innerHTML = markup[0];
    runScript(scripts.join('\n'));
  };

  beforeEach(() => {
    const recorded: Frame[] = [];

    frames = recorded;
    paints = { stroke: 0, fill: 0 };
    vi.useFakeTimers();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      return (this.id === 'weather' ? createRecorder(recorded) : createSilentContext()) as never;
    });
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(SCENE_SIZE);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(SCENE_SIZE);
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('offline'))));
  });

  afterEach(() => {
    vi.clearAllTimers();
    window.location.hash = '';
    Reflect.deleteProperty(document, 'readyState');
  });

  const setReadyState = (state: DocumentReadyState) => {
    Object.defineProperty(document, 'readyState', { value: state, configurable: true });
  };

  it('waits for the page to finish loading, then starts the intro and shows the weather together', async () => {
    setReadyState('interactive');
    mountCoverWithWeather('snow');

    const greenhouse = query<HTMLCanvasElement>('#greenhouse');
    const weather = query<HTMLCanvasElement>('#weather');

    await vi.advanceTimersByTimeAsync(1000);

    expect(greenhouse.dataset.intro).toBe('waiting');
    expect(weather.dataset.weather).toBe('waiting');
    expect(frames.filter((frame) => frame.length > 0)).toHaveLength(0);

    setReadyState('complete');
    window.dispatchEvent(new Event('load'));
    await vi.advanceTimersByTimeAsync(200);

    expect(greenhouse.dataset.intro).toBe('playing');
    expect(weather.dataset.weather).toBe('on');
    expect(frames.filter((frame) => frame.length > 0).length).toBeGreaterThan(0);
  });

  it('does not wait forever when the load event is slow to come', async () => {
    setReadyState('interactive');
    mountCoverWithWeather('snow');
    await vi.advanceTimersByTimeAsync(4000);

    expect(['playing', 'done']).toContain(query<HTMLCanvasElement>('#greenhouse').dataset.intro);
    expect(query<HTMLCanvasElement>('#weather').dataset.weather).toBe('on');
  });

  it.each(WEATHER_KINDS)('keeps the %s scene moving', async (kind) => {
    mountCoverWithWeather(kind);
    await vi.advanceTimersByTimeAsync(WATCH_MS);

    const drawn = frames.filter((frame) => frame.length > 0);

    expect(drawn.length).toBeGreaterThan(20);
    expect(measureShift(drawn[5], drawn.at(-1) ?? [])).toBeGreaterThanOrEqual(MIN_SHIFT_PX);
  });

  it('paints the cloudy scene as soft shapes with no outline', async () => {
    mountCoverWithWeather('cloudy');
    await vi.advanceTimersByTimeAsync(WATCH_MS);

    expect(paints.fill).toBeGreaterThan(0);
    expect(paints.stroke).toBe(0);
  });
});

describe('GreetingCard.html', () => {
  const GREETING_TEXT =
    '겨울 끝자락에 만난 두 사람이 봄을 몇 번이나 함께 맞았습니다. 이제 서로의 계절이 되어 한 집에서 봄을 기다리려 합니다. 햇살 가득한 온실에서 내딛는 저희의 첫걸음을 지켜봐 주세요. 진용, 하림 드림';

  it('puts the handwritten greeting on the page paper: no black, no stamp, no photo', () => {
    const section = mountSection('GreetingCard.html');
    const source = readStudy('GreetingCard.html');

    expect(section.dataset.tone).toBeUndefined();
    expect(section.classList.contains('section--dark')).toBe(false);
    expect(section.querySelector('[data-stamp]')).toBeNull();
    expect(source).not.toMatch(/paper-black|stamp-frame|photos\/|#000|background:/);
    expect(source).not.toMatch(/drop-shadow|box-shadow/);
  });

  it('holds only the handwriting image, with the whole greeting as its text', () => {
    const section = mountSection('GreetingCard.html');
    const hand = query<HTMLImageElement>('img.greeting__hand');

    expect(section.children).toHaveLength(1);
    expect(section.firstElementChild).toBe(hand);
    expect(hand.getAttribute('src')).toBe('illustrations/greeting.png');
    expect(hand.getAttribute('alt')).toBe(GREETING_TEXT);
    expect(Number(hand.getAttribute('width'))).toBeGreaterThan(0);
    expect(Number(hand.getAttribute('height'))).toBeGreaterThan(0);
    expect(section.querySelector('.section-title, [data-signature], .prose')).toBeNull();
    expect(readStudy('GreetingCard.html')).toMatch(/\.greeting__hand \{[^}]*width: min\(274px, 100%\);/);
  });

  it('sets the sign-off on the middle of the picture, under the body lines', () => {
    // left and right margins of the last ink band (after the last blank gap of 40px or more) in the picture
    const measure = [
      'import sys; from PIL import Image; import numpy as np',
      'a = np.asarray(Image.open(sys.argv[1]))[..., 3] > 128',
      'rows = np.nonzero(a.any(1))[0]',
      'cut = len(rows) - 1',
      'while cut > 0 and rows[cut] - rows[cut - 1] < 40: cut -= 1',
      'cols = np.nonzero(a[rows[cut]:].any(0))[0]',
      'print(cols.min(), a.shape[1] - 1 - cols.max())',
    ].join('\n');
    const [left, right] = execFileSync('python3', ['-c', measure, resolve(STUDIES_DIR, 'illustrations/greeting.png')])
      .toString()
      .trim()
      .split(' ')
      .map(Number);

    expect(left).toBeGreaterThan(100);
    expect(Math.abs(left - right)).toBeLessThanOrEqual(4);
  });

  it('tilts the handwriting 1 degree to the left', () => {
    expect(readStudy('GreetingCard.html')).toMatch(/\.greeting__hand \{[^}]*transform: rotate\(-1deg\);/);
  });

  it('ships the tidied handwriting cut out on a transparent background, and keeps the original off the site', () => {
    const bytes = readFileSync(resolve(STUDIES_DIR, 'illustrations/greeting.png'));

    // PNG colour type 6 (RGBA) at byte 25 of the IHDR chunk.
    expect(bytes[25]).toBe(6);
    expect(existsSync(resolve(STUDIES_DIR, 'handwriting-source/greeting-original.png'))).toBe(true);
    expect(existsSync(resolve(STUDIES_DIR, 'handwriting-source/signature-original.png'))).toBe(true);
    expect(existsSync(resolve(process.cwd(), 'scripts/BuildGreetingHandwriting.py'))).toBe(true);
  });
});

describe('PhotosScrapbook.html', () => {
  const PHOTO_COUNT = 18;

  it('puts every photo on the page, each one a button with a description', () => {
    const section = mountSection('PhotosScrapbook.html');
    const cluster = query('[data-scrap]');
    const photos = [...cluster.querySelectorAll<HTMLButtonElement>('button[data-photo]')];
    const sources = photos.map((photo) => photo.querySelector('img')?.getAttribute('src') ?? '');

    expect(section.getAttribute('aria-label')).toBe('사진');
    expect(photos).toHaveLength(PHOTO_COUNT);
    expect(new Set(sources).size).toBe(PHOTO_COUNT);
    expect(sources).not.toContain('photos/photo-06-sm.jpg');

    photos.forEach((photo) => {
      const image = photo.querySelector('img');

      expect(image?.getAttribute('src')).toMatch(/^photos\/photo-\d{2}-sm\.jpg$/);
      expect(image?.getAttribute('alt')?.trim()).toBeTruthy();
      expect(image?.getAttribute('width')).toBeTruthy();
      expect(image?.getAttribute('height')).toBeTruthy();
    });
  });

  it('frames every photo in a crayon outline, landscape photos cropped to the frame', () => {
    mountSection('PhotosScrapbook.html');

    document.querySelectorAll<HTMLButtonElement>('[data-scrap] button[data-photo]').forEach((frame) => {
      const image = frame.querySelector('img');
      const isLandscape = Number(image?.getAttribute('width')) > Number(image?.getAttribute('height'));

      expect(frame.classList.contains('scrap__photo')).toBe(true);

      if (isLandscape) {
        expect(frame.style.getPropertyValue('--pos')).toMatch(/^\d+% \d+%$/);
      }
    });
  });

  it('adds no decorations next to the photos', () => {
    mountSection('PhotosScrapbook.html');

    expect(document.querySelector('[data-scrap] svg, [data-doodle], [data-star]')).toBeNull();
  });

  it('shows photos only: no words on the page', () => {
    expectNoTextOutsideViewer(mountSection('PhotosScrapbook.html'));
    expect(document.querySelector('[data-word]')).toBeNull();
    expect(document.querySelector('.photos .section-title')).toBeNull();
  });

  it('opens a photo large on the paper and closes it again with Escape', () => {
    mountSection('PhotosScrapbook.html');

    const photo = query<HTMLButtonElement>('button[data-photo]');
    const viewer = query('[role="dialog"]');
    const smallSource = photo.querySelector('img')?.getAttribute('src') ?? '';

    expect(viewer.hidden).toBe(true);

    photo.click();

    expect(viewer.hidden).toBe(false);
    expect(viewer.querySelector('img')?.getAttribute('src')).toBe(smallSource.replace('-sm.jpg', '.jpg'));

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    expect(viewer.hidden).toBe(true);
  });
});

describe('Families.html', () => {
  it('gives each family its parents, then the relation and name, then one photo', () => {
    const section = mountSection('Families.html');
    const families = [...section.querySelectorAll('.families__family')].map((family) => {
      return {
        parents: family.querySelector('.families__parents')?.textContent?.trim(),
        name: family.querySelector('.families__name')?.textContent?.trim(),
        photos: [...family.querySelectorAll('img')].map((image) => image.getAttribute('src')),
      };
    });

    expect(families).toEqual([
      { parents: '서재호 & 김선교의', name: '아들 진용', photos: ['photos/photo-10-cut.webp'] },
      { parents: '장영인 & 김혜숙의', name: '딸 하림', photos: ['photos/photo-09-cut.webp'] },
    ]);
  });

  it('sets the two families side by side, groom on the left, each photo above its names', () => {
    const section = mountSection('Families.html');
    const source = readStudy('Families.html');
    const families = [...section.querySelectorAll('.families__family')];

    expect(source).toMatch(/\.families \{[^}]*display: grid;[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
    expect(families.map((family) => family.querySelector('.families__name')?.textContent?.trim())).toEqual(['아들 진용', '딸 하림']);
    families.forEach((family) => {
      expect([...family.children].map((child) => child.className)).toEqual([
        'families__cutout',
        'families__parents',
        'families__name',
      ]);
    });
    expect(source).toMatch(/\.families__cutout \{[^}]*height: min\(66vw, 260px\)/);
  });

  it('puts their torn bouquet small between the two people, as decoration', () => {
    const section = mountSection('Families.html');
    const bouquet = section.querySelector('img.families__bouquet');
    const source = readStudy('Families.html');

    expect(bouquet?.getAttribute('src')).toBe('photos/photo-02-bouquet-cut.webp');
    expect(bouquet?.getAttribute('alt')).toBe('');
    expect(bouquet?.parentElement).toBe(section);
    expect(bouquet?.closest('.families__family')).toBeNull();
    expect(source).toMatch(/\.families__bouquet \{[^}]*position: absolute;[^}]*left: 50%;[^}]*top: calc\(64px \+ min\(66vw, 260px\) \* 0\.58\);[^}]*width: 36px;/);
    expect(existsSync(resolve(STUDIES_DIR, 'photos', 'photo-02-bouquet-cut.webp'))).toBe(true);
    expect(existsSync(resolve(STUDIES_DIR, 'illustrations', 'hearts.png'))).toBe(false);
  });

  it('shows each person torn out along their outline, described', () => {
    const section = mountSection('Families.html');

    expect(section.querySelectorAll('img:not(.families__bouquet)')).toHaveLength(2);
    section.querySelectorAll('img:not(.families__bouquet)').forEach((image) => {
      expect(image.classList.contains('families__cutout')).toBe(true);
      expect(image.getAttribute('alt')).toMatch(/신랑|신부/);
      expect(image.getAttribute('loading')).toBe('lazy');
    });
    expect(section.querySelector('h2, .section-title, svg, .prose')).toBeNull();
  });
});

describe('CeremonyInfo.html', () => {
  it('leaves the families to the section after the greeting', () => {
    const section = mountSection('CeremonyInfo.html');

    expect(section.textContent).not.toMatch(/서재호|장영인|아들|딸/);
  });

  it('follows the reference order: date line, place, month, calendar, countdown, calendar link', () => {
    const section = mountSection('CeremonyInfo.html');
    const order = ['.ceremony__when', '.ceremony__place', '.calendar__month', '.calendar__grid', '.countdown', '.calendar__add'];
    const elements = order.map((selector) => section.querySelector(selector));

    elements.forEach((element, index) => {
      expect(element, order[index]).not.toBeNull();
    });
    elements.slice(1).forEach((element, index) => {
      const previous = elements[index] as Element;

      expect(previous.compareDocumentPosition(element as Element) & Node.DOCUMENT_POSITION_FOLLOWING, order[index + 1]).toBeTruthy();
    });
  });

  it('has no title and only its one section drawing, on white paper, with no sentences', () => {
    const section = mountSection('CeremonyInfo.html');

    expect(section.querySelector('h2, .ceremony__title, svg, .prose, .section-title')).toBeNull();
    expect([...section.querySelectorAll('img')].map((image) => image.className)).toEqual(['section-art']);
    expect(section.textContent).not.toContain('The Wedding Day');
    expect(readStudy('CeremonyInfo.html')).not.toContain('ceremony__title');
    expect(section.classList.contains('section--dark')).toBe(false);
  });

  it('opens with the date line and the place', () => {
    const section = mountSection('CeremonyInfo.html');
    const when = section.querySelector('.ceremony__when');
    const place = section.querySelector('.ceremony__place');

    expect(when?.textContent?.trim()).toBe('2027년 3월 6일 토요일');
    expect(when?.getAttribute('aria-hidden')).toBe('true');
    expect(place?.textContent?.trim()).toBe('오후 5시 · 식물관PH');
    expect(place?.hasAttribute('aria-hidden')).toBe(false);
    expect(place?.querySelector('[aria-hidden="true"]')?.textContent).toBe('오후 5시 · ');
  });

  it('makes the date line larger than the month above the calendar', () => {
    const source = readStudy('CeremonyInfo.html');

    expect(source).toMatch(/\.ceremony \.ceremony__when \{[^}]*font-size: clamp\(21px, 6\.2vw, 24px\)/);
    expect(source).toMatch(/\.ceremony \.calendar__month \{[^}]*font-size: clamp\(19px, 5\.6vw, 21px\)/);
  });

  it('draws one crayon line under the month', () => {
    const section = mountSection('CeremonyInfo.html');

    expect(section.querySelector('.calendar__month')?.textContent?.trim()).toBe('2027.03');
    expect(readStudy('CeremonyInfo.html')).toMatch(/\.calendar__month[^{]*\{[^}]*var\(--crayon-underline-ink\)/);
  });

  it('shows March 2027 from Sunday, with the first on a Monday and the sixth circled', () => {
    const section = mountSection('CeremonyInfo.html');
    const days = [...section.querySelectorAll('.calendar__day')];
    const weekdays = [...section.querySelectorAll('.calendar__weekday')].map((day) => day.textContent?.trim());

    expect(weekdays).toEqual(['S', 'M', 'T', 'W', 'T', 'F', 'S']);
    expect(days.map((day) => day.textContent?.trim())).toEqual(Array.from({ length: 31 }, (_, index) => String(index + 1)));
    expect(days[0].classList.contains('calendar__day--first')).toBe(true);

    // jsdom does not lay out grids, so the first day's column is read from the CSS.
    const firstColumn = new Date('2027-03-01T00:00:00Z').getUTCDay() + 1;

    expect(readStudy('CeremonyInfo.html')).toMatch(new RegExp(`calendar__day--first \\{\\s*grid-column-start: ${firstColumn};`));
    expect([...section.querySelectorAll('.calendar__day--wedding')].map((day) => day.textContent)).toEqual(['6']);
  });

  const CALENDAR_AGENTS = {
    android: 'Mozilla/5.0 (Linux; Android 15; SM-S928N) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 KAKAOTALK 11.2.0',
    iphoneKakao: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 KAKAOTALK 11.2.0',
    iphoneSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1',
    desktop: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36',
  };

  const mountCalendarLink = (userAgent: string) => {
    const spy = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);

    mountSection('CeremonyInfo.html');
    spy.mockRestore();

    return query<HTMLAnchorElement>('a[data-add-calendar]');
  };

  it('offers a pill button, not an underlined word, to add the day to a calendar', () => {
    const link = mountCalendarLink(CALENDAR_AGENTS.desktop);

    expect(link.textContent?.trim()).toBe('캘린더에 추가');
    expect([...link.classList]).toEqual(['pill']);
    expect(readStudy('CeremonyInfo.html')).not.toContain('.calendar__button');
  });

  it.each(['desktop', 'iphoneSafari'] as const)('gives %s the event file', (device) => {
    const link = mountCalendarLink(CALENDAR_AGENTS[device]);

    expect(link.getAttribute('href')).toBe('wedding.ics');
    expect(link.hasAttribute('target')).toBe(false);
  });

  it('sends an iPhone inside KakaoTalk out to Safari for the file', () => {
    const link = mountCalendarLink(CALENDAR_AGENTS.iphoneKakao);
    const fileUrl = new URL('wedding.ics', window.location.href).href;

    expect(link.getAttribute('href')).toBe(`kakaotalk://web/openExternal?url=${encodeURIComponent(fileUrl)}`);
  });

  it('opens Google Calendar on Android, with the same event as the file', () => {
    const link = mountCalendarLink(CALENDAR_AGENTS.android);
    const url = new URL(link.href);
    const file = readStudy('share/wedding.ics');
    const readField = (name: string) => {
      return file.match(new RegExp(`^${name}:(.+)\\r$`, 'm'))?.[1];
    };

    expect(`${url.origin}${url.pathname}`).toBe('https://calendar.google.com/calendar/render');
    expect(url.searchParams.get('action')).toBe('TEMPLATE');
    expect(url.searchParams.get('dates')).toBe(`${readField('DTSTART')}/${readField('DTEND')}`);
    expect(url.searchParams.get('text')).toBe(readField('SUMMARY'));
    expect(url.searchParams.get('location')).toBe(readField('LOCATION'));
    expect(link.target).toBe('_blank');
    expect(link.rel).toBe('noopener');
  });

  it('keeps the event file at five in the afternoon, Korean time', () => {
    const file = readStudy('share/wedding.ics');

    expect(file).toContain('DTSTART:20270306T080000Z\r\n');
    expect(file).toContain('DTEND:20270306T100000Z\r\n');
    expect(file.split('\r\n').join('')).not.toContain('\n');
  });

  it('reads the date to screen readers as one sentence and hides the visual date', () => {
    const section = mountSection('CeremonyInfo.html');
    const when = section.querySelector('time');

    expect(when?.getAttribute('datetime')).toBe('2027-03-06T17:00:00+09:00');
    expect(when?.textContent).toBe('2027년 3월 6일 토요일 오후 5시');
    ['.ceremony__when', '.calendar__month', '.calendar__grid', '.countdown'].forEach((selector) => {
      expect(section.querySelector(selector)?.getAttribute('aria-hidden'), selector).toBe('true');
    });

    expect(section.querySelector('.calendar__time')).toBeNull();
  });

  describe('countdown', () => {
    const readCountdown = (section: Element) => {
      return [...section.querySelectorAll('.countdown__value')].map((value) => value.textContent?.trim());
    };

    afterEach(() => {
      vi.useRealTimers();
    });

    it('stays hidden without the script', () => {
      const markup = readStudy('CeremonyInfo.html');

      expect(markup).toMatch(/<div class="countdown"[^>]*\shidden[\s>]/);
    });

    it('counts down days, hours, minutes and seconds to five in the afternoon, Korean time', () => {
      vi.useFakeTimers();
      // 466 days, 5 hours, 12 minutes and 40 seconds before 2027-03-06 08:00 UTC.
      vi.setSystemTime(new Date(Date.UTC(2027, 2, 6, 8, 0, 0) - (((466 * 24 + 5) * 60 + 12) * 60 + 40) * 1000));

      const section = mountSection('CeremonyInfo.html');
      const countdown = section.querySelector('.countdown') as HTMLElement;
      const labels = [...section.querySelectorAll('.countdown__label')].map((label) => label.textContent?.trim());

      expect(countdown.hidden).toBe(false);
      expect(labels).toEqual(['DAYS', 'HOURS', 'MINS', 'SECS']);
      expect(readCountdown(section)).toEqual(['466', '05', '12', '40']);

      vi.advanceTimersByTime(1000);

      expect(readCountdown(section)).toEqual(['466', '05', '12', '39']);
    });

    it('hides itself once the ceremony has begun', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(Date.UTC(2027, 2, 6, 8, 0, 1)));

      const section = mountSection('CeremonyInfo.html');

      expect((section.querySelector('.countdown') as HTMLElement).hidden).toBe(true);
    });

    it('hides itself when the ceremony begins and stops ticking', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(Date.UTC(2027, 2, 6, 7, 59, 58)));

      const section = mountSection('CeremonyInfo.html');
      const countdown = section.querySelector('.countdown') as HTMLElement;

      expect(countdown.hidden).toBe(false);

      vi.advanceTimersByTime(2000);

      expect(countdown.hidden).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});

describe('section illustrations', () => {
  const OPENING_ART = [
    ['CeremonyInfo.html', 'arch', '.ceremony__when'],
    ['Directions.html', 'greenhouse', '.section-title'],
    ['GiftAccounts.html', 'envelope', '.section-title'],
    ['SongRequest.html', 'record', '.section-title'],
  ];

  it.each(OPENING_ART)('%s opens with the %s drawing right above its first line', (file, name, firstLine) => {
    const section = mountSection(file);
    const art = section.querySelector('img.section-art');

    expect(art?.getAttribute('src')).toBe(`illustrations/${name}.png`);
    expect(art?.getAttribute('alt')).toBe('');
    // The first thing a guest sees in the section (screen-reader-only text aside).
    expect([...section.children].find((child) => !child.classList.contains('visually-hidden'))).toBe(art);
    expect(art?.nextElementSibling?.matches(firstLine)).toBe(true);
    expect(existsSync(resolve(STUDIES_DIR, 'illustrations', `${name}.png`))).toBe(true);
  });

  it('keeps 24px between a drawing and the line under it', () => {
    expect(readStudy('SectionKit.css')).toMatch(/\.section-art \{[^}]*width: 192px;[^}]*height: 120px;[^}]*margin: 0 auto 24px;/);
  });

  it('is drawn only in the detail sections, not in the greeting, families, photos or closing', () => {
    ['GreetingCard.html', 'Families.html', 'PhotosScrapbook.html', 'Closing.html'].forEach((file) => {
      expect(mountSection(file).querySelector('.section-art'), file).toBeNull();
    });
  });
});

describe('section spacing', () => {
  // Top and bottom padding of each section, about 30% tighter than before so the page does not feel empty.
  it.each([
    ['SectionKit.css', /\.section--detail \{[^}]*padding-block: 60px;/],
    ['CeremonyInfo.html', /\.ceremony \{[^}]*padding-block: 60px;/],
    ['Families.html', /\.families \{[^}]*padding-block: 64px 72px;/],
    ['GreetingCard.html', /padding-block: 56px 60px;/],
    ['PhotosScrapbook.html', /padding: 24px 0 40px;/],
    ['Closing.html', /\.closing \{[^}]*padding: 0 0 calc\(80px \+ env\(safe-area-inset-bottom, 0px\)\);/],
  ])('%s keeps the tighter padding', (file, pattern) => {
    expect(readStudy(file)).toMatch(pattern);
  });
});

describe('PhotosScrapbook.html frames', () => {
  it('draws every crayon frame in a neutral near-black grey', () => {
    const source = readStudy('PhotosScrapbook.html');
    const strokes = [...source.matchAll(/stroke='%23([0-9a-f]{6})'/g)].map((match) => match[1]);

    expect(strokes).toHaveLength(8);
    expect(new Set(strokes)).toEqual(new Set(['333333']));
  });
});

describe('Directions.html', () => {
  it('lists subway, parking, shuttle bus and walking in the words the couple gave', () => {
    const section = mountSection('Directions.html');
    const items = [...section.querySelectorAll('.directions__item')].map((item) => {
      return {
        label: item.querySelector('.label')?.textContent?.trim(),
        text: item.querySelector('.prose')?.textContent?.trim(),
      };
    });

    expect(items).toEqual([
      { label: '지하철', text: '수서역 하차 후 3호선, 수인분당선 1번 출구앞 셔틀버스 이용' },
      { label: '주차', text: '수서역 1번 출구 공영주차장 이용 후셔틀버스 탑승※ 무료 주차권은 축의대에서 받아가세요' },
      { label: '셔틀버스', text: '수서역 1번 출구 신동아 아파트 앞 탑승오후 4시 ~ 7시 20분 운행' },
      { label: '도보', text: '수서역에서 걸어서 12분' },
    ]);
    expect(section.textContent).not.toContain('○');
  });

  // Every mount may append the Naver map script to <head> and set its auth-failure global.
  afterEach(() => {
    document.querySelectorAll('script[src^="https://oapi.map.naver.com"]').forEach((script) => {
      script.remove();
    });
    Reflect.deleteProperty(window, 'navermap_authFailure');
  });

  it('copies the address and confirms it in place for a moment', async () => {
    vi.useFakeTimers();

    const writeText = stubClipboard();

    mountSection('Directions.html');

    const address = query<HTMLButtonElement>('button[data-copy]');
    const originalText = address.textContent;

    address.click();
    await flushPromises();

    expect(writeText).toHaveBeenCalledWith(address.dataset.copy);
    expect(address.textContent).toContain(COPIED_LABEL);

    vi.advanceTimersByTime(COPY_FEEDBACK_MS);

    expect(address.textContent).toBe(originalText);
  });

  it('says it could not copy when both the clipboard and the fallback fail', async () => {
    vi.useFakeTimers();

    const writeText = stubFailingClipboard();
    const execCommand = stubExecCommand(false);

    mountSection('Directions.html');

    const address = query<HTMLButtonElement>('button[data-copy]');
    const originalText = address.textContent;

    address.click();
    await flushPromises();
    await flushPromises();

    expect(writeText).toHaveBeenCalledWith(address.dataset.copy);
    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(address.textContent).toContain(COPY_FAILED_LABEL);
    expect(address.textContent).not.toContain(COPIED_LABEL);

    vi.advanceTimersByTime(ANNOUNCE_DELAY_MS);

    expect(query('[data-kit-announcer]').textContent).toBe(COPY_FAILED_LABEL);

    vi.advanceTimersByTime(COPY_FEEDBACK_MS);

    expect(address.textContent).toBe(originalText);
  });

  it('copies through the fallback when there is no clipboard API', async () => {
    removeClipboard();

    const execCommand = stubExecCommand(true);

    mountSection('Directions.html');

    const address = query<HTMLButtonElement>('button[data-copy]');

    address.click();
    await flushPromises();
    await flushPromises();

    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(address.textContent).toContain(COPIED_LABEL);
    expect(address.textContent).not.toContain(COPY_FAILED_LABEL);
  });

  it('links to the three map apps as plain words', () => {
    mountSection('Directions.html');

    const links = [...document.querySelectorAll<HTMLAnchorElement>('a[data-map]')];
    const hrefs = links.map((link) => {
      return link.getAttribute('href') ?? '';
    });

    expect(links.map((link) => link.dataset.map)).toEqual(['naver', 'kakao', 'tmap']);
    // The place links the couple shared from the Naver Map, Kakao Map and TMAP apps (each opens the venue pin).
    expect(hrefs[0]).toBe('https://naver.me/xk9mfJya');
    expect(hrefs[1]).toBe('https://kko.to/Z8DySGjjqT');
    expect(hrefs[2]).toBe('https://tmap.life/74cc39ba');
  });

  describe('Naver map', () => {
    const NAVER_MAP_SCRIPT_URL = 'https://oapi.map.naver.com/openapi/v3/maps.js?ncpKeyId=p3b51v6ck2';

    const VENUE = { lat: 37.4826902, lng: 127.0943672 };

    const findMapScripts = () => {
      return [...document.querySelectorAll<HTMLScriptElement>('script[src^="https://oapi.map.naver.com"]')];
    };

    // A stand-in for IntersectionObserver: the test decides when the box comes near the viewport.
    const stubIntersectionObserver = () => {
      const observers: { callback: IntersectionObserverCallback; options?: IntersectionObserverInit; observe: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }[] = [];

      class FakeIntersectionObserver {
        observe = vi.fn();

        unobserve = vi.fn();

        disconnect = vi.fn();

        constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
          observers.push({ callback, options, observe: this.observe, disconnect: this.disconnect });
        }
      }

      vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);

      return observers;
    };

    // The parts of window.naver.maps the section uses, recording how they were called.
    const stubNaverMaps = () => {
      class LatLng {
        constructor(
          public lat: number,
          public lng: number,
        ) {}
      }

      class Point {
        constructor(
          public x: number,
          public y: number,
        ) {}
      }

      const Map = vi.fn();
      const Marker = vi.fn();
      const maps = {
        LatLng,
        Point,
        Map,
        Marker,
        Position: { TOP_RIGHT: 'TOP_RIGHT' },
        ZoomControlStyle: { SMALL: 'SMALL' },
      };

      vi.stubGlobal('naver', { maps });

      return maps;
    };

    it('puts an empty map box under the title instead of a drawing or an embed', () => {
      const section = mountSection('Directions.html');
      const map = section.querySelector<HTMLElement>('.directions__map[data-naver-map]');

      expect(section.querySelector('svg, .crayon-art')).toBeNull();
      expect(section.querySelector('iframe')).toBeNull();
      expect(readStudy('Directions.html')).not.toMatch(/<iframe/i);
      expect(map).not.toBeNull();
      expect(section.querySelector('.section-title')?.nextElementSibling).toBe(map);
      expect(map?.getAttribute('role')).toBe('region');
      expect(map?.getAttribute('aria-label')).toBe('식물관PH 위치 지도');
    });

    it('loads the map script once right away without IntersectionObserver', () => {
      vi.stubGlobal('IntersectionObserver', undefined);

      mountSection('Directions.html');

      const scripts = findMapScripts();

      expect(scripts).toHaveLength(1);
      expect(scripts[0].getAttribute('src')).toBe(NAVER_MAP_SCRIPT_URL);
    });

    it('waits until the map box comes near the viewport, then loads once and stops watching', () => {
      const observers = stubIntersectionObserver();
      const section = mountSection('Directions.html');
      const map = section.querySelector('.directions__map');

      expect(observers).toHaveLength(1);
      expect(observers[0].options?.rootMargin).toBe('600px 0px');
      expect(observers[0].observe).toHaveBeenCalledWith(map);
      expect(findMapScripts()).toHaveLength(0);

      const observer = {} as IntersectionObserver;

      observers[0].callback([{ isIntersecting: false, target: map } as unknown as IntersectionObserverEntry], observer);

      expect(findMapScripts()).toHaveLength(0);

      observers[0].callback([{ isIntersecting: true, target: map } as unknown as IntersectionObserverEntry], observer);
      observers[0].callback([{ isIntersecting: true, target: map } as unknown as IntersectionObserverEntry], observer);

      expect(findMapScripts()).toHaveLength(1);
      expect(findMapScripts()[0].getAttribute('src')).toBe(NAVER_MAP_SCRIPT_URL);
      expect(observers[0].disconnect).toHaveBeenCalled();
    });

    it('draws a still map on the venue with one pin once the script has loaded', () => {
      vi.stubGlobal('IntersectionObserver', undefined);

      const section = mountSection('Directions.html');
      const box = section.querySelector('.directions__map');
      const maps = stubNaverMaps();

      findMapScripts()[0].dispatchEvent(new Event('load'));

      expect(maps.Map).toHaveBeenCalledTimes(1);

      const [target, options] = maps.Map.mock.calls[0];

      expect(target).toBe(box);
      expect(options.center).toMatchObject({ lat: 37.48545, lng: 127.09915 });
      expect(options).toMatchObject({
        zoom: 15,
        draggable: true,
        scrollWheel: false,
        pinchZoom: true,
        keyboardShortcuts: false,
        zoomControl: true,
      });
      expect(maps.Marker).toHaveBeenCalledTimes(3);

      const [marker] = maps.Marker.mock.calls[0];

      expect(marker.position).toMatchObject(VENUE);
      expect(marker.map).toBe(maps.Map.mock.instances[0]);
      expect((box as HTMLElement).hidden).toBe(false);
    });

    it('labels the pin with the venue name, its tail tip on the venue', () => {
      vi.stubGlobal('IntersectionObserver', undefined);

      mountSection('Directions.html');

      const maps = stubNaverMaps();

      findMapScripts()[0].dispatchEvent(new Event('load'));

      const [marker] = maps.Marker.mock.calls[0];
      const content = marker.icon?.content;

      expect(content).toBeInstanceOf(HTMLElement);
      expect(content.textContent.trim()).toBe('식물관PH');
      expect(content.querySelector('script, img')).toBeNull();
      expect(marker.icon.anchor).toBeInstanceOf(maps.Point);
    });

    it('adds an outline pin for the shuttle stop at its own spot', () => {
      vi.stubGlobal('IntersectionObserver', undefined);

      mountSection('Directions.html');

      const maps = stubNaverMaps();

      findMapScripts()[0].dispatchEvent(new Event('load'));

      const [marker] = maps.Marker.mock.calls[1];
      const content = marker.icon?.content;

      expect(marker.position).toMatchObject({ lat: 37.48697, lng: 127.09941 });
      expect(marker.map).toBe(maps.Map.mock.instances[0]);
      expect(content.textContent.trim()).toBe('셔틀버스 탑승');
      expect(content.classList.contains('directions__pin')).toBe(true);
      expect(content.classList.contains('directions__pin--line')).toBe(true);
      expect(content.classList.contains('directions__pin--below')).toBe(true);
      expect(marker.icon.anchor).toBeInstanceOf(maps.Point);
      expect(readStudy('Directions.html')).toMatch(/\.directions__pin--line \{[^}]*background: var\(--paper\);[^}]*border: 1px solid var\(--ink\);/);
    });

    it('adds an outline pin for the parking lot beside the station, its pill above the spot', () => {
      vi.stubGlobal('IntersectionObserver', undefined);

      mountSection('Directions.html');

      const maps = stubNaverMaps();

      findMapScripts()[0].dispatchEvent(new Event('load'));

      expect(maps.Marker.mock.calls).toHaveLength(3);

      const [marker] = maps.Marker.mock.calls[2];
      const content = marker.icon?.content;

      expect(marker.position).toMatchObject({ lat: 37.4874, lng: 127.1011 });
      expect(content.textContent.trim()).toBe('수서역 공영주차장');
      expect(content.classList.contains('directions__pin--line')).toBe(true);
      expect(content.classList.contains('directions__pin--below')).toBe(false);
      expect(readStudy('Directions.html')).toMatch(/\.directions__pin--below \{[^}]*transform: translate\(-50%, 6px\);/);
      expect(readStudy('Directions.html')).toMatch(/\.directions__pin--below::after \{[^}]*bottom: 100%;[^}]*border-bottom: 6px solid var\(--ink\);/);
    });

    it('draws the pin label as an ink pill with a small tail', () => {
      const source = readStudy('Directions.html');

      expect(source).toMatch(/\.directions__pin \{[^}]*background: var\(--ink\);[^}]*border-radius: 999px;/);
      expect(source).toMatch(/\.directions__pin \{[^}]*font-size: 13px;/);
      expect(source).toMatch(/\.directions__pin::after \{/);
    });

    it('hides the map box when the script loads without naver.maps', () => {
      vi.stubGlobal('IntersectionObserver', undefined);

      const section = mountSection('Directions.html');

      findMapScripts()[0].dispatchEvent(new Event('load'));

      expect(section.querySelector<HTMLElement>('.directions__map')?.hidden).toBe(true);
    });

    it('hides only the map box when the script fails to load', () => {
      vi.stubGlobal('IntersectionObserver', undefined);

      const section = mountSection('Directions.html');

      findMapScripts()[0].dispatchEvent(new Event('error'));

      expect(section.querySelector<HTMLElement>('.directions__map')?.hidden).toBe(true);
      expect(section.querySelector('.directions__place')?.textContent).toBe('식물관PH');
      expect(section.querySelector('[data-copy]')).not.toBeNull();
      expect(section.querySelectorAll('a[data-map]')).toHaveLength(3);
    });

    it('hides the map box when Naver reports an authentication failure', () => {
      vi.stubGlobal('IntersectionObserver', undefined);

      const section = mountSection('Directions.html');
      const handleAuthFailure = (window as unknown as { navermap_authFailure?: () => void }).navermap_authFailure;

      expect(typeof handleAuthFailure).toBe('function');

      handleAuthFailure?.();

      expect(section.querySelector<HTMLElement>('.directions__map')?.hidden).toBe(true);
    });

    it('keeps the empty box hidden when hidden is set, despite display: block', () => {
      expect(readStudy('Directions.html')).toMatch(/\.directions__map\[hidden\]\s*\{[^}]*display:\s*none/);
    });

    it('builds the map script URL from the client ID alone and never carries a secret', () => {
      const source = readStudy('Directions.html');
      const urls = [...source.matchAll(/'(https:\/\/oapi\.map\.naver\.com[^']*)'/g)].map((match) => match[1]);

      expect(urls).toHaveLength(1);

      const url = new URL(`${urls[0]}p3b51v6ck2`);

      expect([...url.searchParams.keys()]).toEqual(['ncpKeyId']);
      expect(source).not.toMatch(/secret/i);
      expect(readStudy('Invitation.html')).not.toMatch(/secret/i);
    });
  });
});

describe('GiftAccounts.html', () => {
  it('tells guests there is no ATM at the venue and points to the one next door', () => {
    const section = mountSection('GiftAccounts.html');
    const note = query('.gift__atm');

    expect(note.innerHTML.split('<br>').map((line) => line.trim())).toEqual([
      '※ 식장에는 ATM이 없어요.',
      '바로 옆 건물',
      '세븐일레븐 강남포레스트점 ATM(걸어서 1분)을 이용해 주세요.',
    ]);
    expect(note.closest('[data-side-panel]')).toBeNull();
    expect(note.classList.contains('prose')).toBe(false);
    expect(section.lastElementChild).toBe(note);
  });

  it("lists the bride's side as given, copying the digits only", () => {
    mountSection('GiftAccounts.html');

    const accounts = [...document.querySelectorAll('[data-side-panel="bride"] .gift__account')].map((account) => {
      const button = account.querySelector('button');

      return [account.querySelector('.label')?.textContent?.trim(), button?.textContent?.trim(), button?.getAttribute('data-copy')];
    });

    expect(accounts).toEqual([
      ['신부 장하림', '우리은행 1002183201818', '1002183201818'],
      ['아버지 장영인', '신한은행 110133549445', '110133549445'],
      ['어머니 김혜숙', '농협은행 10009052387320', '10009052387320'],
    ]);
  });

  it('starts folded and opens one side at a time', () => {
    mountSection('GiftAccounts.html');

    const groomToggle = query<HTMLButtonElement>('button[data-side-toggle="groom"]');
    const brideToggle = query<HTMLButtonElement>('button[data-side-toggle="bride"]');
    const groomPanel = query('[data-side-panel="groom"]');
    const bridePanel = query('[data-side-panel="bride"]');

    expect(groomPanel.hidden).toBe(true);
    expect(bridePanel.hidden).toBe(true);
    expect(groomToggle.getAttribute('aria-expanded')).toBe('false');

    groomToggle.click();

    expect(groomPanel.hidden).toBe(false);
    expect(groomToggle.getAttribute('aria-expanded')).toBe('true');

    brideToggle.click();

    expect(groomPanel.hidden).toBe(true);
    expect(bridePanel.hidden).toBe(false);
    expect(groomToggle.getAttribute('aria-expanded')).toBe('false');

    brideToggle.click();

    expect(bridePanel.hidden).toBe(true);
  });

  it('copies an account number when it is tapped', async () => {
    const writeText = stubClipboard();

    mountSection('GiftAccounts.html');
    query<HTMLButtonElement>('button[data-side-toggle="groom"]').click();

    const account = query<HTMLButtonElement>('[data-side-panel="groom"] button[data-copy]');

    account.click();
    await flushPromises();

    expect(writeText).toHaveBeenCalledWith(account.dataset.copy);
    expect(account.textContent).toContain(COPIED_LABEL);
  });
});

describe('RSVP section removed (docs/SectionsSpec.md 2-6)', () => {
  it('has no RSVP section file and no Google Sheets script', () => {
    expect(existsSync(resolve(STUDIES_DIR, 'Rsvp.html'))).toBe(false);
    expect(existsSync(resolve(process.cwd(), 'scripts/RsvpSheet.gs'))).toBe(false);
  });

  it('drops the drawings only the RSVP section used, from the files and from the drawing script', () => {
    ['reply-card', 'chairs'].forEach((name) => {
      expect(existsSync(resolve(STUDIES_DIR, 'illustrations', `${name}.png`)), name).toBe(false);
      expect(readFileSync(resolve(process.cwd(), 'scripts/BuildIllustrations.mjs'), 'utf-8'), name).not.toContain(`'${name}'`);
      expect(readStudy('illustrations/Illustrations.html'), name).not.toContain(name);
    });
  });

  it('keeps no choice or end-drawing styles in the kit (the field is back for the song request only)', () => {
    const kit = readStudy('SectionKit.css');

    expect(kit).not.toMatch(/\n\.choice[\s.{:]/);
    expect(kit).not.toContain('.section-art--end');
  });

  it('leaves no RSVP trace in the kit, the build scripts or the built page', () => {
    execFileSync('python3', [BUILD_SCRIPT], { cwd: STUDIES_DIR });

    [
      readStudy('SectionKit.css'),
      readStudy('SectionKit.js'),
      readStudy('Invitation.html'),
      readFileSync(BUILD_SCRIPT, 'utf-8'),
      readFileSync(resolve(process.cwd(), 'scripts/BuildSite.py'), 'utf-8'),
    ].forEach((source) => {
      expect(source).not.toMatch(/rsvp/i);
      expect(source).not.toContain('참석 여부');
    });
  });
});

describe('guest name links (?k=)', () => {
  const GUESTS: Record<string, string> = {
    mj7k2a: '민지',
    sp4q9x: ' Kim   Minji ',
    ln8r3c: '가나다라마바사아자차카타파하',
    sb5t6v: '김민지 선배님',
  };

  type Kit = { loadGuestName: () => Promise<string>; getShareUrl: () => string };

  const visit = (search: string) => {
    window.history.replaceState({}, '', `/${search}`);
  };

  // guests.json answers with GUESTS; anything else the cover fetches fails as if offline.
  const stubGuests = (guests: unknown = GUESTS) => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === 'guests.json') {
        return { ok: true, json: async () => guests } as Response;
      }

      return Promise.reject(new Error('offline'));
    });

    vi.stubGlobal('fetch', fetchMock);

    return fetchMock;
  };

  const getKit = () => {
    runScript(readStudy('SectionKit.js'));

    return (window as unknown as { InvitationKit: Kit }).InvitationKit;
  };

  afterEach(() => {
    visit('');
    document.head.querySelectorAll('link[data-guest-font]').forEach((link) => link.remove());
  });

  const mountCover = async () => {
    const source = readStudy('GreenhouseCover.html');
    const markup = source.match(/<main[\s\S]*<\/main>/);
    const scripts = [...source.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((script) => script[1]);

    if (!markup) {
      throw new Error('GreenhouseCover.html has no <main>');
    }

    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => {
      return new Proxy({}, { get: () => () => ({ addColorStop: () => {}, width: 0 }), set: () => true }) as never;
    });
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
    stubGuests();
    document.body.innerHTML = markup[0];
    runScript(readStudy('SectionKit.js'));
    runScript(scripts.join('\n'));
    await flushPromises();
  };

  it('looks the name up by key: trimmed, inner spaces folded, at most 12 letters', async () => {
    stubGuests();
    const kit = getKit();

    visit('?k=mj7k2a');
    expect(await kit.loadGuestName()).toBe('민지');
    visit('?k=MJ7K2A');
    expect(await kit.loadGuestName()).toBe('민지');
    visit('?k=sp4q9x');
    expect(await kit.loadGuestName()).toBe('Kim Minji');
    visit('?k=ln8r3c');
    expect(await kit.loadGuestName()).toBe('가나다라마바사아자차카타');
  });

  it('shows no name without a key, with an unknown or malformed key, or without the list', async () => {
    const fetchMock = stubGuests({ ...GUESTS, bad1: 42 });
    const kit = getKit();

    visit('');
    expect(await kit.loadGuestName()).toBe('');
    visit('?k=');
    expect(await kit.loadGuestName()).toBe('');
    // Malformed keys are refused before any request.
    visit('?k=%EB%AF%BC%EC%A7%80');
    expect(await kit.loadGuestName()).toBe('');
    expect(fetchMock).not.toHaveBeenCalled();
    visit('?k=zzzz99');
    expect(await kit.loadGuestName()).toBe('');
    visit('?k=constructor');
    expect(await kit.loadGuestName()).toBe('');
    visit('?k=bad1');
    expect(await kit.loadGuestName()).toBe('');
    // The old ?to=<name> links no longer put a name on the cover.
    visit('?to=%EB%AF%BC%EC%A7%80');
    expect(await kit.loadGuestName()).toBe('');

    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('offline'))));
    visit('?k=mj7k2a');
    expect(await kit.loadGuestName()).toBe('');
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => GUESTS }) as Response));
    expect(await kit.loadGuestName()).toBe('');
  });

  it('shares and copies the address without the key, keeping anything else', () => {
    const kit = getKit();

    visit('?k=mj7k2a#snow');
    expect(kit.getShareUrl()).toBe(`${window.location.origin}/#snow`);
  });

  it('writes "for" and under it 민지 below the cover title and loads the script font only then', async () => {
    visit('?k=mj7k2a');
    await mountCover();

    const note = query('.title__for');

    expect(note.hidden).toBe(false);
    expect(note.textContent).toBe('for 민지');
    expect(note.closest('.title__head')).not.toBeNull();
    expect(note.querySelector('.title__for-name')?.textContent).toBe('민지');
    expect(query('h1.title').classList.contains('title--guest')).toBe(true);
    expect(query('h1.title').getAttribute('aria-label')).toBe('WEDDING INVITATION, Seo Jinyong and Jang Harim, for 민지');

    const fontsHref = document.head.querySelector('link[data-guest-font]')?.getAttribute('href') ?? '';

    expect(fontsHref).toContain('Homemade+Apple');
    expect(fontsHref).toContain('Archivo:wght@400');
  });

  it('centres the note under the title in ink: "for" in Homemade Apple, the name on its own line in the title typeface', () => {
    const source = readStudy('GreenhouseCover.html');

    expect(source).toMatch(/\.title__for \{[^}]*display: block;[^}]*color: var\(--ink\);[^}]*font-family: 'Homemade Apple', cursive;[^}]*text-align: center;/);
    expect(source).not.toMatch(/\.title__for \{[^}]*(position: absolute|transform:)/);
    expect(source).toMatch(/\.title__for-name \{[^}]*display: block;[^}]*font-family: 'Archivo', var\(--korean\);[^}]*font-weight: 400;[^}]*white-space: nowrap;/);
    expect(source).not.toContain('YeoReumGeurSsi');
    expect(existsSync(resolve(STUDIES_DIR, 'fonts'))).toBe(false);
    expect(source).toMatch(/\.title--guest \.title__names \{[^}]*margin-top: 1\.6em;/);
  });

  it('leaves the cover as it was without a name', async () => {
    await mountCover();

    expect(query('.title__for').hidden).toBe(true);
    expect(query('h1.title').classList.contains('title--guest')).toBe(false);
    expect(query('h1.title').getAttribute('aria-label')).toBe('WEDDING INVITATION, Seo Jinyong and Jang Harim');
    expect(document.head.querySelector('link[data-guest-font]')).toBeNull();
  });

  it('copies the closing address without the guest key', async () => {
    const writeText = stubClipboard();

    visit('?k=mj7k2a');
    mountSection('Closing.html');
    query<HTMLButtonElement>('button[data-share]').click();
    await flushPromises();

    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/`);
  });
});

describe('Closing.html', () => {
  it('copies the invitation address with the same button where there is no share sheet', async () => {
    const writeText = stubClipboard();

    mountSection('Closing.html');

    const share = query<HTMLButtonElement>('button[data-share]');

    expect(typeof navigator.share).not.toBe('function');
    expect(share.hidden).toBe(false);
    share.click();
    await flushPromises();

    expect(writeText).toHaveBeenCalledWith(window.location.href);
    expect(share.textContent).toContain(COPIED_LABEL);
  });

  it('keeps only the share button: no stamp, closing words, copy button, title or drawing', () => {
    const section = mountSection('Closing.html');

    expect(section.querySelectorAll('button')).toHaveLength(1);
    expect(section.querySelector('[data-stamp], img:not(.closing__icon), .prose, .pill--line, .section-title, .section-art')).toBeNull();
    // The markup has no copy pill of its own; only the script lends the share pill data-copy-url when needed.
    expect(readStudy('Closing.html')).not.toMatch(/<button[^>]*data-copy-url/);
    expect(section.textContent?.trim()).toBe('');
  });

  it('floats the share pill at the lower right, small and without a shadow', () => {
    const source = readStudy('Closing.html');

    mountSection('Closing.html');

    expect(query('button[data-share]').classList.contains('closing__share')).toBe(true);
    expect(source).toMatch(/\.closing__share \{[^}]*position: fixed;[^}]*bottom: calc\(16px \+ env\(safe-area-inset-bottom, 0px\)\);[^}]*min-width: 44px;[^}]*min-height: 44px;[^}]*border: 1px solid var\(--paper\);/);
    expect(query('button[data-share]').getAttribute('aria-label')).toBe('청첩장 공유하기');
    expect(query('button[data-share] img')?.getAttribute('src')).toBe('illustrations/share.png');
    expect(query('button[data-share] img')?.getAttribute('alt')).toBe('');
    expect(source).toMatch(/\.closing__share\[data-visible='false'\] \{[^}]*opacity: 0;[^}]*pointer-events: none;/);
    expect(source).not.toMatch(/section--dark|data-tone/);
  });

  // The closing after a stand-in cover, as on the built page.
  const mountClosingAfterCover = () => {
    const source = readStudy('Closing.html');
    const markup = source.match(/<section[\s\S]*<\/section>/);

    if (!markup) {
      throw new Error('Closing.html has no <section> element');
    }

    document.body.innerHTML = `<section class="card" aria-label="커버"></section>${markup[0]}<input id="song-title">`;
    runScript(readStudy('SectionKit.js'));
    [...source.matchAll(/<script>([\s\S]*?)<\/script>/g)].forEach((script) => {
      runScript(script[1]);
    });

    return query<HTMLButtonElement>('button[data-share]');
  };

  it('shows the share pill at once where the cover cannot be watched, and hides it while typing', () => {
    vi.stubGlobal('IntersectionObserver', undefined);

    const share = mountClosingAfterCover();
    const input = query<HTMLInputElement>('#song-title');

    expect(share.dataset.visible).toBe('true');
    input.focus();
    expect(share.dataset.visible).toBe('false');
    input.blur();
    expect(share.dataset.visible).toBe('true');
  });

  it('keeps the share pill hidden while the cover is on screen', () => {
    const callbacks: IntersectionObserverCallback[] = [];

    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe = vi.fn();

        disconnect = vi.fn();

        constructor(callback: IntersectionObserverCallback) {
          callbacks.push(callback);
        }
      },
    );

    const share = mountClosingAfterCover();
    const report = (isIntersecting: boolean) => {
      callbacks[0]([{ isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver);
    };

    expect(share.dataset.visible).toBe('false');
    report(false);
    expect(share.dataset.visible).toBe('true');
    report(true);
    expect(share.dataset.visible).toBe('false');
  });

  it('offers a share action and does not repeat the names', () => {
    const section = mountSection('Closing.html');

    expect(document.querySelector('button[data-share]')).not.toBeNull();
    expect(section.textContent).not.toMatch(/Jinyong|Harim|진용|하림/);
  });
});

describe('SongRequest.html', () => {
  const ENDPOINT = 'https://script.example.test/exec';

  // Mounts the section with SONGS_ENDPOINT set, as it is once the Apps Script is deployed.
  const mountSongs = (endpoint: string) => {
    const source = readStudy('SongRequest.html');
    const markup = source.match(/<section[\s\S]*<\/section>/);

    if (!markup) {
      throw new Error('SongRequest.html has no <section> element');
    }

    document.body.innerHTML = markup[0];
    runScript(readStudy('SectionKit.js'));
    [...source.matchAll(/<script>([\s\S]*?)<\/script>/g)].forEach((script) => {
      runScript(script[1].replace(/const SONGS_ENDPOINT = '[^']*';/, `const SONGS_ENDPOINT = '${endpoint}';`));
    });

    return document.body.firstElementChild as HTMLElement;
  };

  const fill = (title: string, artist = '', from = '') => {
    query<HTMLInputElement>('#song-title').value = title;
    query<HTMLInputElement>('#song-artist').value = artist;
    query<HTMLInputElement>('#song-from').value = from;
  };

  const submit = () => {
    query<HTMLFormElement>('form[data-songs]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  };

  // The wall asks for the list with a GET; sending a song is the only POST.
  const postCalls = (spy: ReturnType<typeof vi.fn>) => {
    return spy.mock.calls.filter((call) => (call[1] as RequestInit | undefined)?.method === 'POST') as unknown as [string, RequestInit][];
  };

  const listResponse = (songs: { title: string; artist?: string; from?: string }[]) => {
    return { ok: true, json: async () => ({ ok: true, songs }) };
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('asks for a song with three crayon lines and one send pill, title first', () => {
    const section = mountSection('SongRequest.html');
    const labels = [...section.querySelectorAll('form label')].map((label) => label.textContent?.trim());

    expect(section.querySelector('h2.section-title')?.innerHTML.split('<br>').map((line) => line.trim())).toEqual(['예식에서 함께 듣고 싶은', '노래를 남겨 주세요']);
    expect(section.getAttribute('aria-label')).toBe('신청곡');
    expect(section.querySelector('.prose:not(.songs__result)')).toBeNull();
    expect(readStudy('SongRequest.html')).toMatch(/\.songs__title \{[^}]*font-size: clamp\(22px, 6\.6vw, 26px\);/);
    expect(labels).toEqual(['곡 제목', '가수', '보내는 분']);
    expect([...section.querySelectorAll('input.field')].map((input) => input.getAttribute('name'))).toEqual(['title', 'artist', 'from']);
    expect(section.textContent).not.toContain('*');
    expect(query<HTMLButtonElement>('form[data-songs] button[type="submit"]').disabled).toBe(false);
    expect(readStudy('SongRequest.html')).toContain('<button class="pill" type="submit" disabled>보내기</button>');
    expect(readStudy('SectionKit.css')).toMatch(/\n\.field \{[^}]*font-size: max\(16px, 1em\);[^}]*background-image: var\(--crayon-underline\);/);
  });

  it('marks an empty title in red and keeps the focus there, sending nothing', () => {
    const fetchSpy = vi.fn();

    vi.stubGlobal('fetch', fetchSpy);
    mountSongs(ENDPOINT);
    fill('   ', '아이유');
    submit();

    const title = query<HTMLInputElement>('#song-title');

    expect(title.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(title);
    expect(postCalls(fetchSpy)).toHaveLength(0);
  });

  it('says it is only a draft while no sheet address is set', async () => {
    mountSongs('');
    fill('너의 의미', '아이유');
    submit();
    await flushPromises();

    expect(query('[data-songs-result]').textContent).toBe('시안이라 아직 저장되지는 않아요.');
  });

  it('sends the song to the sheet as plain text, thanks the guest and clears the lines for another', async () => {
    const fetchSpy = vi.fn(async (_url: string, init?: RequestInit) => {
      return init?.method === 'POST' ? { ok: true, json: async () => ({ ok: true }) } : listResponse([]);
    });

    vi.stubGlobal('fetch', fetchSpy);
    mountSongs(ENDPOINT);
    await flushPromises();
    fill('  너의   의미 ', '아이유', '민지');
    submit();
    await flushPromises();

    expect(postCalls(fetchSpy)).toHaveLength(1);

    const [url, init] = postCalls(fetchSpy)[0];

    expect(url).toBe(ENDPOINT);
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('text/plain;charset=utf-8');
    expect(JSON.parse(String(init.body))).toEqual({ title: '너의 의미', artist: '아이유', from: '민지' });
    expect(query('[data-songs-result]').textContent).toBe('신청곡이 전해졌어요. 감사합니다.');
    expect(query<HTMLInputElement>('#song-title').value).toBe('');
    expect(query<HTMLInputElement>('#song-artist').value).toBe('');
  });

  it('says so when the sheet did not take the song', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ ok: false }) })));
    mountSongs(ENDPOINT);
    fill('너의 의미');
    submit();
    await flushPromises();

    expect(query('[data-songs-result]').textContent).toBe('보내지 못했어요. 잠시 뒤 다시 보내 주세요.');
    expect(query<HTMLInputElement>('#song-title').value).toBe('너의 의미');
  });

  it('writes the request on a plain record sleeve, a record peeking out behind it', () => {
    const section = mountSection('SongRequest.html');
    const form = query('form[data-songs]');
    const sleeve = form.querySelector('.songs__sleeve');
    const source = readStudy('SongRequest.html');

    expect(section.querySelector('.songs__form img, .songs__wall img')).toBeNull();
    expect(source).toMatch(/\.songs__form \{[^}]*width: var\(--sleeve-w\);[^}]*margin: 32px auto 0;/);
    expect(sleeve?.querySelector('.songs__script')?.textContent).toBe('Play our song');
    expect(sleeve?.querySelectorAll('input.field')).toHaveLength(3);
    expect(form.querySelector('.songs__disc')?.getAttribute('aria-hidden')).toBe('true');
    expect(source).not.toMatch(/sprig|greenhouse/);
    expect(section.querySelector('.songs__note, .songs__tape')).toBeNull();
    expect(source).toContain('family=Homemade+Apple');
    expect(source).toMatch(/\.songs \{[^}]*overflow-x: clip;/);
    expect(source).toMatch(/@media \(prefers-reduced-motion: no-preference\)[\s\S]*songs-spin/);
  });

  it('spins the record out of its sleeve while sending, then puts it back', async () => {
    let answer: (value: unknown) => void = () => {};

    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => {
      if (init?.method !== 'POST') {
        return Promise.resolve(listResponse([]));
      }

      return new Promise((resolve) => {
        answer = resolve;
      });
    }));
    mountSongs(ENDPOINT);
    await flushPromises();
    fill('너의 의미');
    submit();

    const form = query('form[data-songs]');
    const button = query<HTMLButtonElement>('form[data-songs] button[type="submit"]');

    expect(form.getAttribute('aria-busy')).toBe('true');
    expect(button.textContent).toBe('보내는 중');
    expect(button.disabled).toBe(true);

    answer({ ok: true, json: async () => ({ ok: true }) });
    await flushPromises();

    expect(form.hasAttribute('aria-busy')).toBe(false);
    expect(button.textContent).toBe('보내기');
    expect(button.disabled).toBe(false);
  });

  it('pins the songs already sent on the wall as notes, newest first, as plain text', async () => {
    const fetchSpy = vi.fn(async () => listResponse([
      { title: '너의 의미', artist: '아이유', from: '민지' },
      { title: '<b>사랑</b>', artist: '', from: '' },
    ]));

    vi.stubGlobal('fetch', fetchSpy);
    const section = mountSongs(ENDPOINT);
    await flushPromises();

    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit | undefined];
    const wall = query<HTMLUListElement>('ul.songs__wall');
    const notes = [...wall.querySelectorAll('li.songs__card')];

    expect(url).toBe(ENDPOINT);
    expect(init?.method ?? 'GET').toBe('GET');
    expect(wall.hidden).toBe(false);
    expect(wall.getAttribute('aria-label')).toBe('받은 신청곡');
    expect(notes).toHaveLength(2);
    expect(notes[0].querySelector('.songs__card-title')?.textContent).toBe('너의 의미');
    expect(notes[0].querySelector('.songs__card-artist')?.textContent).toBe('아이유');
    expect(notes[0].textContent).not.toContain('민지');
    expect(notes[0].querySelector('.songs__card-from')).toBeNull();
    expect(notes[1].querySelector('.songs__card-title')?.textContent).toBe('<b>사랑</b>');
    expect(notes[1].querySelector('b')).toBeNull();
    expect(notes[1].querySelector('.songs__card-artist')).toBeNull();
    expect(section.contains(wall)).toBe(true);
  });

  it('hides the wall when the list cannot be read or is empty', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => listResponse([])));
    mountSongs(ENDPOINT);
    await flushPromises();

    expect(query<HTMLUListElement>('ul.songs__wall').hidden).toBe(true);

    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    mountSongs(ENDPOINT);
    await flushPromises();

    expect(query<HTMLUListElement>('ul.songs__wall').hidden).toBe(true);
  });

  it('pins a song just sent at the front of the wall', async () => {
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      return init?.method === 'POST' ? { ok: true, json: async () => ({ ok: true }) } : listResponse([{ title: '봄날' }]);
    }));
    mountSongs(ENDPOINT);
    await flushPromises();
    fill('너의 의미', '아이유', '민지');
    submit();
    await flushPromises();

    const wall = query<HTMLUListElement>('ul.songs__wall');
    const titles = [...wall.querySelectorAll('.songs__card-title')].map((title) => title.textContent);

    expect(wall.hidden).toBe(false);
    expect(titles).toEqual(['너의 의미', '봄날']);
  });

  it("sends to the couple's deployed Apps Script web app", () => {
    expect(readStudy('SongRequest.html')).toMatch(/const SONGS_ENDPOINT = 'https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec';/);
  });

  it('keeps the Apps Script that writes one row per song', () => {
    const script = readFileSync(resolve(process.cwd(), 'scripts/SongSheet.gs'), 'utf-8');

    expect(script).toContain("const SHEET_NAME = '신청곡';");
    expect(script).toContain("const HEADERS = ['받은 시각', '곡 제목', '가수', '보내는 분'];");
    expect(script).toMatch(/function doPost\(e\)/);
    expect(script).toMatch(/function doGet\(\)/);
    expect(script).toContain('const LIST_LIMIT = 60;');
    expect(script).toContain('.map(([title, artist]) => ({ title, artist }))');
  });
});
