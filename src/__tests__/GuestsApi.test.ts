// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, POST, formatGuests, makeKey, normalizeName } from '../../api/Guests.ts';

const ROOT = resolve(import.meta.dirname, '../..');

const encodeFile = (guests: Record<string, string>) => Buffer.from(formatGuests(guests), 'utf8').toString('base64');

const makeRequest = (method: string, body?: unknown) => {
  return new Request('https://jinyongharim.com/api/Guests', {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
};

// A fake GitHub contents API holding one guests.json.
const mockGitHub = (initial: Record<string, string>, putStatuses: number[] = []) => {
  const state = { guests: { ...initial }, sha: 'sha-1', puts: [] as { message: string; guests: Record<string, string>; sha: string; branch: string }[] };

  const fetchMock = vi.fn(async (_url: string, init: RequestInit = {}) => {
    if ((init.method ?? 'GET') === 'GET') {
      return new Response(JSON.stringify({ content: encodeFile(state.guests), sha: state.sha }), { status: 200 });
    }

    const body = JSON.parse(String(init.body)) as { message: string; content: string; sha: string; branch: string };
    const guests = JSON.parse(Buffer.from(body.content, 'base64').toString('utf8')) as Record<string, string>;
    state.puts.push({ message: body.message, guests, sha: body.sha, branch: body.branch });
    const status = putStatuses.shift() ?? 200;

    if (status === 200) {
      state.guests = guests;
      state.sha = `sha-${state.puts.length + 1}`;
    }

    return new Response('{}', { status });
  });

  vi.stubGlobal('fetch', fetchMock);

  return { state, fetchMock };
};

beforeEach(() => {
  vi.stubEnv('GITHUB_TOKEN', 'test-token');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('api/Guests.ts', () => {
  it('lists the guests from main, Korean names intact', async () => {
    mockGitHub({ ab2cde: '지혜', fg3hjk: '영경' });

    const response = await GET();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ guests: { ab2cde: '지혜', fg3hjk: '영경' } });
  });

  it('adds a guest by committing guests.json to main with a new key at the end', async () => {
    const { state } = mockGitHub({ ab2cde: '지혜' });

    const response = await POST(makeRequest('POST', { name: '  김  민지 ' }));
    const added = (await response.json()) as { key: string; name: string };

    expect(response.status).toBe(201);
    expect(added.name).toBe('김 민지');
    expect(added.key).toMatch(/^[abcdefghjkmnpqrstuvwxyz23456789]{6}$/);
    expect(state.puts).toHaveLength(1);
    expect(state.puts[0]).toMatchObject({ message: '손님 추가: 김 민지', sha: 'sha-1', branch: 'main' });
    expect(Object.entries(state.puts[0].guests)).toEqual([['ab2cde', '지혜'], [added.key, '김 민지']]);
  });

  it('reads again and retries when another add landed first (409)', async () => {
    const { state } = mockGitHub({ ab2cde: '지혜' }, [409, 200]);

    const response = await POST(makeRequest('POST', { name: '하은' }));

    expect(response.status).toBe(201);
    expect(state.puts).toHaveLength(2);
    expect(Object.values(state.guests)).toEqual(['지혜', '하은']);
  });

  it('rejects an empty name and a name longer than the cover shows', async () => {
    const { fetchMock } = mockGitHub({});

    expect((await POST(makeRequest('POST', { name: '   ' }))).status).toBe(400);
    expect((await POST(makeRequest('POST', { name: '가나다라마바사아자차카타파' }))).status).toBe(400);
    expect((await POST(makeRequest('POST', {}))).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports a GitHub failure without saying anything was added', async () => {
    mockGitHub({ ab2cde: '지혜' }, [403]);

    const response = await POST(makeRequest('POST', { name: '하은' }));

    expect(response.status).toBe(502);
  });

  it('writes the file the same way scripts/AddGuest.py does', () => {
    const file = readFileSync(resolve(ROOT, 'docs/cover-studies/share/guests.json'), 'utf8');

    expect(formatGuests(JSON.parse(file) as Record<string, string>)).toBe(file);
    expect(normalizeName(42)).toBe('');
    expect(makeKey(new Set())).toHaveLength(6);
  });
});

describe('GuestAdmin.html', () => {
  const page = readFileSync(resolve(ROOT, 'docs/cover-studies/admin/GuestAdmin.html'), 'utf8');

  it('ships as /admin, kept out of search, with no password', () => {
    const build = readFileSync(resolve(ROOT, 'scripts/BuildSite.py'), 'utf8');

    expect(build).toContain("shutil.copy(STUDIES / 'admin' / 'GuestAdmin.html', SITE / 'admin' / 'index.html')");
    expect(page).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(page).not.toMatch(/password/i);
  });

  it('copies a guest\'s link when the name is tapped, and searches by name', () => {
    expect(page).toContain("const API_URL = '/api/Guests';");
    expect(page).toContain('const getLink = (key) => `${SITE_URL}?k=${key}`;');
    expect(page).toMatch(/list\.addEventListener\('click', handleListClick\)/);
    expect(page).toMatch(/search\.addEventListener\('input', render\)/);
  });
});
