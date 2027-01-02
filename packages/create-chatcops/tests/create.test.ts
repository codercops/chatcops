import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureSite, type FixtureSite } from '../../ingest/tests/site.js';
import { main, type Io } from '../src/main.js';
import { projectFiles, type ProjectOptions } from '../src/project.js';
import { checkKey, PROVIDER_TYPES } from '../src/providers.js';
import { readIndexEvents, steps as realSteps, type Steps } from '../src/steps.js';

const KEY = 'test-key-1234567890';
const packages = fileURLToPath(new URL('../../', import.meta.url));

let work: string;
let site: FixtureSite;
let model: { url: string; requests: Array<{ path: string; authorization?: string; body: string }>; close(): void };
const running: ChildProcess[] = [];

beforeEach(async () => {
  work = realpathSync(mkdtempSync(join(tmpdir(), 'create-chatcops-')));
  site = await fixtureSite();
  site.set('/', '<html><head><title>Acme</title></head><body><main><h1>Acme</h1><p>Welcome to Acme.</p></main><a href="/pricing">Pricing</a> <a href="/gone">Old page</a></body></html>');
  model = await fakeModel();
});

afterEach(async () => {
  for (const child of running.splice(0)) child.kill();
  model.close();
  await site.close();
  rmSync(work, { recursive: true, force: true });
});

/** An OpenAI-compatible service that answers every question with `The Team plan costs $20 [1].` */
async function fakeModel() {
  const requests: Array<{ path: string; authorization?: string; body: string }> = [];
  const server: Server = createServer(async (request: IncomingMessage, response: ServerResponse) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    requests.push({ path: request.url ?? '', authorization: request.headers.authorization, body });
    if (request.headers.authorization !== `Bearer ${KEY}`) return void response.writeHead(401).end('{}');
    if (request.url === '/v1/models') return void response.writeHead(200, { 'content-type': 'application/json' }).end('{"data":[]}');
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    const chunk = (delta: object, finish: string | null = null) =>
      response.write(`data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
    chunk({ role: 'assistant', content: 'The Team plan costs $20 [1].' });
    chunk({}, 'stop');
    response.end('data: [DONE]\n\n');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, requests, close: () => void server.close() };
}

interface Run {
  code: number;
  out: string;
  err: string;
}

/** Runs the command. With `answers`, there's someone to ask: each answer is typed when a question is waiting. */
async function create(argv: string[], { env = {}, answers, steps = {} }: { env?: Io['env']; answers?: string[]; steps?: Partial<Steps> } = {}): Promise<Run> {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  let out = '';
  let err = '';
  const left = [...(answers ?? [])];
  stdout.on('data', (data) => {
    out += data;
    if (/: $/.test(String(data)) && left.length) setImmediate(() => stdin.write(left.shift() as string));
  });
  stderr.on('data', (data) => {
    err += data;
  });
  const code = await main(argv, { stdin, stdout, stderr, cwd: work, env, interactive: !!answers }, { ...realSteps, install: link, start: async () => 0, open: () => {}, ...steps });
  return { code, out, err };
}

/** This workspace's packages instead of npm's. */
async function link(dir: string): Promise<void> {
  mkdirSync(join(dir, 'node_modules/@chatcops'), { recursive: true });
  // Junctions, because Windows lets only administrators make other links. Elsewhere it's an ordinary link.
  for (const name of ['core', 'server', 'cli']) symlinkSync(join(packages, name), join(dir, 'node_modules/@chatcops', name), 'junction');
  symlinkSync(join(packages, 'create-chatcops/node_modules/express'), join(dir, 'node_modules/express'), 'junction');
}

async function unusedPort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

const service = () => ['--provider', 'openai-compatible', '--base-url', model.url, '--model', 'tiny'];
const read = (name: string, dir = 'chatcops-bot') => readFileSync(join(work, dir, name), 'utf8');

describe('create-chatcops', () => {
  it('goes from an address to a bot that answers from the site and cites the page', async () => {
    const { code, out, err } = await create([site.url, ...service()], { env: { LLM_API_KEY: KEY } });
    expect(err).toBe('');
    expect(code).toBe(0);
    expect(out).toContain('Read 2 pages.');
    // A broken link is told, and doesn't stop it.
    expect(out).toContain(`${site.url}/gone: HTTP 404`);
    expect(out).toContain('Ready. To start it:\n  cd chatcops-bot\n  npm start\n');

    expect(read('.env')).toMatch(/^PORT=30\d\d$/m);
    const port = await unusedPort();
    const { PATH } = process.env;
    const server = spawn(process.execPath, ['server.js'], { cwd: join(work, 'chatcops-bot'), env: { PATH, PORT: String(port) } });
    running.push(server);
    let log = '';
    server.stdout.on('data', (data) => {
      log += data;
    });
    server.stderr.on('data', (data) => {
      log += data;
    });
    await vi.waitFor(() => expect(log).toContain(`running at http://localhost:${port}`), 10_000);

    const bot = `http://localhost:${port}`;
    const page = await (await fetch(bot)).text();
    expect(page).toContain('data-api-url="/chat"');

    const headers = { 'content-type': 'application/json', origin: bot };
    const conversationId = 'c-1';
    const session = await fetch(`${bot}/chat/session`, { method: 'POST', headers, body: JSON.stringify({ conversationId }) });
    const { token } = (await session.json()) as { token: string };
    const reply = await fetch(`${bot}/chat`, {
      method: 'POST',
      headers: { ...headers, authorization: `Bearer ${token}` },
      body: JSON.stringify({ protocol: 1, conversationId, message: 'How much is the Team plan?' }),
    });
    const stream = await reply.text();
    expect(stream).toContain('costs $20');
    expect(stream).toContain(`"url":"${site.url}/pricing"`);
    // The page's text reached the model, with the instructions.
    const asked = model.requests.find(({ path }) => path === '/v1/chat/completions');
    expect(asked?.body).toContain('billed annually');
    expect(asked?.body).toContain(`You're the assistant on ${new URL(site.url).host}`);

    // Only the site and the bot's own page can use it.
    const from = (origin: string) => fetch(`${bot}/chat/session`, { method: 'POST', headers: { ...headers, origin }, body: JSON.stringify({ conversationId: 'c-2' }) });
    expect((await from(site.url)).status).toBe(200);
    expect((await from('https://other.example')).status).toBe(403);

    // The key and the secret are in .env, and nowhere someone else would see them.
    const secret = /^CHATCOPS_SESSION_SECRET=(.+)$/m.exec(read('.env'))?.[1] as string;
    expect(Buffer.from(secret, 'base64')).toHaveLength(32);
    expect(read('.env')).toContain(`LLM_API_KEY=${KEY}`);
    expect(read('.gitignore').split('\n')).toContain('.env');
    if (process.platform !== 'win32') expect(statSync(join(work, 'chatcops-bot/.env')).mode & 0o077).toBe(0);
    const seen = [out, err, log, page, stream, ...readdirSync(join(work, 'chatcops-bot'), { withFileTypes: true }).filter((entry) => entry.isFile() && entry.name !== '.env').map((entry) => read(entry.name))];
    for (const text of seen) {
      expect(text).not.toContain(KEY);
      expect(text).not.toContain(secret);
    }
  }, 30_000);

  it('asks for what the flags leave out, and never shows the key', async () => {
    const opened: string[] = [];
    let started: [string, number] | undefined;
    const { code, out } = await create([], {
      answers: [`${site.url}\n`, 'nonsense\n', '4\n', `${model.url}/\n`, 'tiny\n', 'wrong-key\n', `${KEY}\n`],
      steps: {
        start: async (dir, port, onReady) => {
          started = [dir, port];
          onReady();
          return 0;
        },
        open: (url) => void opened.push(url),
      },
    });
    expect(code).toBe(0);
    expect(out).toContain("doesn't accept this key. Try again.");
    expect(out).not.toContain('wrong-key');
    expect(out).not.toContain(KEY);
    expect(read('chatcops.config.js')).toContain(`baseURL: '${model.url}',`);
    expect(started?.[0]).toBe(join(work, 'chatcops-bot'));
    expect(opened).toEqual([`http://localhost:${started?.[1]}`]);
  });

  it('stops at Ctrl+C without leaving anything behind', async () => {
    const { code, err } = await create([site.url], { answers: ['\u0003'] });
    expect(code).toBe(130);
    expect(err).toBe('Cancelled.\n');
    expect(readdirSync(work)).toEqual([]);
  });

  it('starts it without a terminal only when asked to', async () => {
    const start = vi.fn(async (_dir: string, _port: number, onReady: () => void) => {
      onReady();
      return 0;
    });
    const open = vi.fn();
    expect((await create([site.url, ...service(), '--start'], { env: { LLM_API_KEY: KEY }, steps: { start, open } })).code).toBe(0);
    expect(start).toHaveBeenCalledOnce();
    expect(open).not.toHaveBeenCalled();
  });

  it('follows a redirect, so the site that shows the chat is the one allowed to', async () => {
    const other = createServer((_request, response) => response.writeHead(301, { location: `${site.url}/` }).end());
    await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', resolve));
    const { code } = await create([`127.0.0.1:${(other.address() as AddressInfo).port}`, ...service()], { env: { LLM_API_KEY: KEY } });
    other.close();
    expect(code).toBe(0);
    expect(read('chatcops.config.js')).toContain(`allowedOrigins: ['${site.url}', `);
    expect(read('chatcops.config.js')).toContain(`url: '${site.url}/', maxPages: 100`);
  });

  it('says so when it stopped at the page limit', async () => {
    const { code, out } = await create([site.url, ...service(), '--max-pages', '1'], { env: { LLM_API_KEY: KEY } });
    expect(code).toBe(0);
    expect(out).toContain('Read 1 page. That was the limit: raise maxPages in chatcops.config.js for more.');
    expect(out).not.toContain("These didn't work");
  });

  it('says what to do when the site has nothing to read', async () => {
    site.set('/', '<html><head><title>App</title></head><body><div id="root"></div></body></html>');
    const { code, err } = await create([site.url, ...service()], { env: { LLM_API_KEY: KEY } });
    expect(code).toBe(1);
    expect(err).toContain('Found no text to answer from');
    expect(err).toContain('then:\n  cd chatcops-bot\n  npm run index\n  npm start\n');
    expect(existsSync(join(work, 'chatcops-bot/chatcops-index.json'))).toBe(false);
  });

  it('says how to go on when the packages cannot be installed', async () => {
    const { code, err } = await create([site.url, ...service()], {
      env: { LLM_API_KEY: KEY },
      steps: { install: () => Promise.reject(new Error('npm install failed:\nno network')) },
    });
    expect(code).toBe(2);
    expect(err).toContain('no network');
    expect(err).toContain('To go on:\n  cd chatcops-bot\n  npm install\n  npm run index\n  npm start\n');
  });

  it('leaves a folder with files in it alone, before asking anything', async () => {
    mkdirSync(join(work, 'chatcops-bot'));
    writeFileSync(join(work, 'chatcops-bot/notes.txt'), 'mine');
    const { code, err } = await create([site.url, ...service()], { env: { LLM_API_KEY: KEY } });
    expect(code).toBe(2);
    expect(err).toBe('chatcops-bot has files in it. Choose a new folder with --dir.\n');
    expect(readdirSync(join(work, 'chatcops-bot'))).toEqual(['notes.txt']);
    expect(site.requests).toEqual([]);
  });

  it('leaves the port to a bot that already has it', async () => {
    const first = createServer();
    // Where a bot listens. When something else has 3001 already, that will do too.
    await new Promise<void>((resolve) => first.once('error', () => resolve()).listen(3001, 'localhost', resolve));
    const { code } = await create([site.url, ...service()], { env: { LLM_API_KEY: KEY } });
    await new Promise((resolve) => first.close(resolve));
    expect(code).toBe(0);
    expect(read('.env')).toMatch(/^PORT=30\d\d$/m);
    expect(read('.env')).not.toContain('PORT=3001');
  });

  it('names the package after its folder', async () => {
    await create([site.url, ...service(), '--dir', 'My Docs Bot!'], { env: { LLM_API_KEY: KEY } });
    expect(JSON.parse(read('package.json', 'My Docs Bot!')).name).toBe('my-docs-bot');
  });

  it.each([
    [['--nope'], /--nope[\s\S]*--help/],
    [['a.example', 'b.example'], /One site at a time/],
    [['--max-pages', '0'], /whole number from 1/],
    [['--provider', 'gpt'], /--provider is one of openai, gemini, claude, openai-compatible/],
    [[], /Missing: the address of your site/],
    [['ftp://example.com'], /isn't a web address/],
    [['http://127.0.0.1:1'], /Couldn't open http:\/\/127\.0\.0\.1:1\//],
  ])('explains %j', async (argv, expected) => {
    const { code, err } = await create(argv);
    expect(code).toBe(2);
    expect(err).toMatch(expected);
    expect(readdirSync(work)).toEqual([]);
  });

  it('explains a page it cannot use, a missing key and a refused one', async () => {
    site.set('/blocked', 'no', 'text/html', 403);
    expect((await create([`${site.url}/blocked`])).err).toContain('answered 403. If the site blocks bots, let ChatCopsBot in');
    expect((await create([`${site.url}/files/manual.pdf`])).err).toContain("isn't a web page");
    expect((await create([site.url])).err).toContain('Missing: an API key. Set OPENAI_API_KEY');
    expect((await create([site.url], { env: { OPENAI_API_KEY: 'a', ANTHROPIC_API_KEY: 'b' } })).err).toBe('Found keys for openai and claude. Choose one with --provider.\n');
    expect((await create([site.url, '--provider', 'claude'])).err).toBe('Missing: an API key in ANTHROPIC_API_KEY.\n');
    expect((await create([site.url, '--provider', 'openai'], { env: { OPENAI_API_KEY: 'two words' } })).err).toBe("That isn't an API key. Check OPENAI_API_KEY.\n");
    expect((await create([site.url, ...service()], { env: { LLM_API_KEY: 'wrong' } })).err).toBe("The service doesn't accept this key. Check LLM_API_KEY.\n");
    expect((await create([site.url, ...service()])).err).toBe('The service needs a key. Check LLM_API_KEY.\n');
    expect((await create([site.url, '--provider', 'openai', '--base-url', model.url])).err).toBe('--base-url goes with --provider openai-compatible.\n');
    expect(readdirSync(work)).toEqual([]);
  });

  it('shows its help and version', async () => {
    expect((await create(['--help'])).out).toContain('npx create-chatcops [url] [options]');
    expect((await create(['-v'])).out).toMatch(/^\d+\.\d+\.\d+\n$/);
  });
});

// Only a real terminal shows what's typed by itself. `script` runs a command in one, and its flags differ by system.
describe.skipIf(process.platform === 'win32')('ask, in a terminal', () => {
  const inTerminal = (hidden: boolean) =>
    new Promise<string>((resolve) => {
      const file = join(work, `ask-${hidden ? 'hidden' : 'open'}.mjs`);
      writeFileSync(
        file,
        `import { ask } from ${JSON.stringify(new URL('../dist/ask.js', import.meta.url).href)};
const answer = await ask(process, 'Key: ', { hidden: ${hidden} });
console.log('length ' + answer.length);`
      );
      const script = process.platform === 'darwin' ? 'script -q /dev/null "$0" "$1"' : 'script -qec "\'$0\' \'$1\'" /dev/null';
      // `script` on macOS doesn't take the kind of stdin Node gives a child, so `cat` hands it on.
      const child = spawn('sh', ['-c', `cat | ${script}`, process.execPath, file]);
      running.push(child);
      let shown = '';
      let typed = false;
      child.stdout.on('data', (data) => {
        shown += data;
        if (/length \d+/.test(shown)) child.stdin.end();
        if (typed || !shown.includes('Key: ')) return;
        typed = true;
        child.stdin.write(`${KEY}\r`);
      });
      child.on('close', () => resolve(shown));
    });

  it('shows an answer, and never a hidden one, even when it is typed at once', async () => {
    const [hidden, open] = await Promise.all([inTerminal(true), inTerminal(false)]);
    expect(hidden).toContain(`length ${KEY.length}`);
    expect(hidden).not.toContain(KEY);
    expect(open).toContain(`Key: `);
    expect(open).toContain(KEY);
    expect(open).toContain(`length ${KEY.length}`);
  }, 15_000);
});

describe('projectFiles', () => {
  const options: ProjectOptions = {
    name: 'bot',
    site: new URL("https://example.com/it's/"),
    maxPages: 100,
    provider: 'openai',
    model: `a "b" 'c' \\d \${e}`,
    key: KEY,
    sessionSecret: 'secret',
    port: 3001,
    versions: { '@chatcops/core': '^1.4.0', '@chatcops/server': '^1.3.1', '@chatcops/cli': '^0.5.1', express: '^5.3.0' },
  };

  it.each(PROVIDER_TYPES)('writes a config that loads for %s', async (provider) => {
    const dir = join(work, provider);
    mkdirSync(dir);
    const files = projectFiles({ ...options, provider, baseURL: provider === 'openai-compatible' ? 'http://localhost:11434/v1' : undefined });
    for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
    await link(dir);
    const print = "import('./chatcops.config.js').then(({ default: c }) => console.log(JSON.stringify({ embedder: c.embedder?.id, model: c.server.provider.model, key: c.server.provider.apiKey, url: c.ingest.sources[0].url })))";
    const { PATH } = process.env;
    const loaded = JSON.parse(execFileSync(process.execPath, ['-e', print], { cwd: dir, encoding: 'utf8', env: { PATH } }));
    expect(loaded.model).toBe(options.model);
    expect(loaded.url).toBe("https://example.com/it's/");
    expect(loaded.key).toBe(KEY);
    expect(loaded.embedder?.split(':')[0]).toBe({ openai: 'openai', gemini: 'gemini', claude: undefined, 'openai-compatible': undefined }[provider]);
    // Whoever has no embeddings is told how to get them.
    expect(files['README.md'].includes('## Search by meaning too')).toBe(!loaded.embedder);
  });
});

describe('checkKey', () => {
  const answering = (status: number, body = '{}') => vi.fn<typeof fetch>(async () => new Response(body, { status }));

  it('asks each provider for its models with the key in a header', async () => {
    for (const type of PROVIDER_TYPES) {
      const send = answering(200);
      expect(await checkKey(type, { key: KEY, baseURL: 'https://llm.example/v1', send })).toBe('accepted');
      const [url, init] = send.mock.calls[0];
      expect(String(url)).toContain('/models');
      expect(String(url)).not.toContain(KEY);
      expect(JSON.stringify(init?.headers)).toContain(KEY);
    }
  });

  it('only calls a key wrong when the provider does', async () => {
    expect(await checkKey('claude', { key: KEY, send: answering(401) })).toBe('refused');
    expect(await checkKey('gemini', { key: KEY, send: answering(400, '{"reason":"API_KEY_INVALID"}') })).toBe('refused');
    expect(await checkKey('gemini', { key: KEY, send: answering(400) })).toBe('unknown');
    // A key that may chat but not list models.
    expect(await checkKey('openai', { key: KEY, send: answering(403) })).toBe('unknown');
    expect(await checkKey('openai', { key: KEY, send: answering(500) })).toBe('unknown');
    expect(await checkKey('openai', { key: KEY, send: vi.fn(() => Promise.reject(new Error('offline'))) })).toBe('unknown');
  });
});

describe('steps', () => {
  it('reads what ingest reports, and notices when it did not finish', () => {
    const page = (url: string, status: string, reason?: string) => JSON.stringify({ type: 'page', url, status, reason });
    const done = JSON.stringify({ type: 'done', file: '/x.json', stats: { indexed: 1, errors: ['https://a.example/: crawl stopped at maxPages 2'] } });
    expect(readIndexEvents([page('https://a.example/', 'indexed'), page('https://a.example/b', 'failed', 'quota'), done, ''].join('\n'))).toEqual({
      written: true,
      pages: 1,
      capped: true,
      problems: ['https://a.example/b: quota'],
    });
    expect(readIndexEvents(page('https://a.example/', 'indexed'))).toBeUndefined();
  });

  it('passes on what stopped ingest', async () => {
    await link(work);
    writeFileSync(join(work, 'chatcops.config.js'), 'export default {');
    writeFileSync(join(work, 'package.json'), '{"type":"module"}');
    const { written, problems } = await realSteps.index(work);
    expect(written).toBe(false);
    expect(problems[0]).toContain("Couldn't load");
  });

  it('tells when the bot answers, and waits until it ends', async () => {
    writeFileSync(join(work, 'package.json'), '{"type":"module"}');
    writeFileSync(join(work, 'server.js'), "import { createServer } from 'node:http'; createServer((_, r) => { r.end('ok'); setTimeout(() => process.exit(3), 50); }).listen(process.env.PORT);");
    const port = await unusedPort();
    const onReady = vi.fn();
    expect(await realSteps.start(work, port, onReady)).toBe(3);
    expect(onReady).toHaveBeenCalledOnce();

    writeFileSync(join(work, 'server.js'), 'process.exit(1);');
    const never = vi.fn();
    expect(await realSteps.start(work, port, never)).toBe(1);
    expect(never).not.toHaveBeenCalled();
  });

  it('shows why npm install failed', async () => {
    writeFileSync(join(work, 'package.json'), '{ not json');
    await expect(realSteps.install(work)).rejects.toThrow(/npm install failed:[\s\S]*JSON/i);
  }, 20_000);
});
