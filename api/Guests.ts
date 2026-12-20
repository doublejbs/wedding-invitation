// Guest list API behind the admin page (/admin). The list is docs/cover-studies/share/guests.json in the repository;
// adding a guest commits a new version of that file to main, which Vercel then deploys, so the new link works about
// half a minute later. There is no password (the couple's choice, 2026-12-20): the names are public in the repository
// anyway, and the page is kept out of search.
//
// Vercel environment variable (Production):
//   GITHUB_TOKEN  a fine-grained token for doublejbs/wedding-invitation with Contents: read and write

const REPOSITORY = 'doublejbs/wedding-invitation';

const BRANCH = 'main';

const GUESTS_PATH = 'docs/cover-studies/share/guests.json';

const CONTENTS_URL = `https://api.github.com/repos/${REPOSITORY}/contents/${GUESTS_PATH}`;

// Same keys as scripts/AddGuest.py: lowercase letters and digits without look-alikes (0/o, 1/l/i).
const KEY_LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';

const KEY_LENGTH = 6;

const NAME_MAX_LETTERS = 12;

const MAX_COMMIT_TRIES = 3;

type GuestMap = Record<string, string>;

type GuestFile = { guests: GuestMap; sha: string };

const respondJson = (body: unknown, status = 200) => {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
};

export const normalizeName = (value: unknown) => {
  if (typeof value !== 'string') {
    return '';
  }

  return value.split(/\s+/).filter(Boolean).join(' ');
};

export const makeKey = (taken: Set<string>) => {
  const bytes = new Uint8Array(KEY_LENGTH);

  while (true) {
    crypto.getRandomValues(bytes);
    const key = [...bytes].map((byte) => KEY_LETTERS[byte % KEY_LETTERS.length]).join('');

    if (!taken.has(key)) {
      return key;
    }
  }
};

// Keeps the file exactly as scripts/AddGuest.py writes it: two-space indent, Korean as is, a final newline.
export const formatGuests = (guests: GuestMap) => {
  return `${JSON.stringify(guests, null, 2)}\n`;
};

const encodeBase64 = (text: string) => {
  const bytes = new TextEncoder().encode(text);
  let binary = '';

  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary);
};

const decodeBase64 = (base64: string) => {
  const binary = atob(base64.replace(/\s/g, ''));

  return new TextDecoder().decode(Uint8Array.from(binary, (letter) => letter.charCodeAt(0)));
};

const callGitHub = (url: string, init: RequestInit = {}) => {
  return fetch(url, {
    ...init,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${process.env.GITHUB_TOKEN ?? ''}`,
      'x-github-api-version': '2022-11-28',
      'user-agent': 'wedding-invitation-admin',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
    },
  });
};

const readGuestFile = async (): Promise<GuestFile> => {
  const response = await callGitHub(`${CONTENTS_URL}?ref=${BRANCH}`);

  if (!response.ok) {
    throw new Error(`GitHub read failed: ${response.status}`);
  }

  const file = (await response.json()) as { content: string; sha: string };

  return { guests: JSON.parse(decodeBase64(file.content)) as GuestMap, sha: file.sha };
};

const writeGuestFile = (guests: GuestMap, sha: string, name: string) => {
  return callGitHub(CONTENTS_URL, {
    method: 'PUT',
    body: JSON.stringify({ message: `손님 추가: ${name}`, content: encodeBase64(formatGuests(guests)), sha, branch: BRANCH }),
  });
};

export const GET = async () => {
  try {
    const { guests } = await readGuestFile();

    return respondJson({ guests });
  } catch {
    return respondJson({ error: '명단을 불러오지 못했어요. 잠시 뒤 다시 해 주세요.' }, 502);
  }
};

export const POST = async (request: Request) => {
  const body = (await request.json().catch(() => ({}))) as { name?: unknown };
  const name = normalizeName(body.name);

  if (!name) {
    return respondJson({ error: '이름을 적어 주세요.' }, 400);
  }

  if ([...name].length > NAME_MAX_LETTERS) {
    return respondJson({ error: `이름은 ${NAME_MAX_LETTERS}자까지예요.` }, 400);
  }

  try {
    // Another add can land between our read and write; GitHub then refuses the old sha (409), so read again.
    for (let attempt = 0; attempt < MAX_COMMIT_TRIES; attempt += 1) {
      const { guests, sha } = await readGuestFile();
      const key = makeKey(new Set(Object.keys(guests)));
      const response = await writeGuestFile({ ...guests, [key]: name }, sha, name);

      if (response.ok) {
        return respondJson({ key, name }, 201);
      }

      if (response.status !== 409) {
        throw new Error(`GitHub write failed: ${response.status}`);
      }
    }

    throw new Error('GitHub write kept conflicting');
  } catch {
    return respondJson({ error: '추가하지 못했어요. 잠시 뒤 다시 해 주세요.' }, 502);
  }
};
