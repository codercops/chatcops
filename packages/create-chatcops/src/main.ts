import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { basename, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { ask, type AskIo } from './ask.js';
import { Cancelled, SetupError } from './errors.js';
import { projectFiles, type ProjectOptions } from './project.js';
import { checkKey, isProviderType, keyFrom, PROVIDER_TYPES, PROVIDERS, type ProviderType } from './providers.js';
import { steps as realSteps, type Steps } from './steps.js';

export interface Io extends AskIo {
  stderr: NodeJS.WritableStream;
  cwd: string;
  env: Record<string, string | undefined>;
  /** Whether there's someone to ask. Without, everything comes from the flags and the environment. */
  interactive: boolean;
}

/** Exit codes: 0 done, 1 the bot is there but has no pages yet, 2 couldn't set it up, 130 cancelled. */
export const EXIT = { ok: 0, problems: 1, unusable: 2, cancelled: 130 } as const;

const DEFAULT_DIR = 'chatcops-bot';
const DEFAULT_PAGES = 100;
const FIRST_PORT = 3001;
const USER_AGENT = 'ChatCopsBot/0.1 (+https://chat.codercops.com/bot)';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  version: string;
  devDependencies: ProjectOptions['versions'];
};

const HELP = `create-chatcops ${pkg.version}

Sets up a chat that answers from your site, and starts it.

Usage:
  npx create-chatcops [url] [options]

Options:
  --provider <name>   ${PROVIDER_TYPES.join(', ')}
  --model <id>        The model (default: the provider's in ChatCops; needed for openai-compatible)
  --base-url <url>    The address of an openai-compatible service, such as http://localhost:11434/v1
  --dir <folder>      Where to put the bot (default ${DEFAULT_DIR})
  --max-pages <n>     Read at most n pages of the site (default ${DEFAULT_PAGES})
  --start, --no-start Start the bot when it's ready (default: only in a terminal)
  --no-open           Don't open the browser
  -h, --help          Show this help
  -v, --version       Show the version

The API key is asked for, or read from ${PROVIDER_TYPES.map((type) => PROVIDERS[type].env[0]).join(', ')}.
There's no flag for it, because it would stay in your shell's history.
`;

/** Runs the command and returns its exit code. */
export async function main(argv: string[], io: Io, steps: Steps = realSteps): Promise<number> {
  try {
    return await create(argv, io, steps);
  } catch (error) {
    if (error instanceof Cancelled) {
      io.stderr.write('Cancelled.\n');
      return EXIT.cancelled;
    }
    io.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return EXIT.unusable;
  }
}

async function create(argv: string[], io: Io, steps: Steps): Promise<number> {
  const { values, positionals } = parse(argv);
  if (values.version) {
    io.stdout.write(`${pkg.version}\n`);
    return EXIT.ok;
  }
  if (values.help) {
    io.stdout.write(HELP);
    return EXIT.ok;
  }
  if (positionals.length > 1) throw new SetupError(`One site at a time: got ${positionals.join(' ')}.`);

  // Everything that can be wrong with the flags, before the first question.
  const maxPages = wholeNumber(values['max-pages'], '--max-pages') ?? DEFAULT_PAGES;
  if (values.provider !== undefined && !isProviderType(values.provider)) {
    throw new SetupError(`--provider is one of ${PROVIDER_TYPES.join(', ')}, not "${values.provider}".`);
  }
  const dir = resolve(io.cwd, values.dir ?? DEFAULT_DIR);
  await checkFolder(dir, io.cwd);

  const site = await findSite(positionals[0] ?? (await question(io, "Your site's address: ", 'the address of your site, such as npx create-chatcops https://example.com')));
  const provider = values.provider ?? (await chooseProvider(io));
  const service = provider === 'openai-compatible' ? await describeService(io, values['base-url'], values.model) : { model: values.model, baseURL: undefined };
  if (provider !== 'openai-compatible' && values['base-url']) throw new SetupError('--base-url goes with --provider openai-compatible.');
  const key = await findKey(io, provider, service.baseURL);
  const port = await freePort(FIRST_PORT);

  const files = projectFiles({
    ...service,
    name: packageName(dir),
    site,
    maxPages,
    provider,
    key,
    sessionSecret: randomBytes(32).toString('base64'),
    port,
    versions: pkg.devDependencies,
  });
  await mkdir(dir, { recursive: true });
  // `wx` never replaces a file, and only you can read .env.
  for (const [name, content] of Object.entries(files)) await writeFile(join(dir, name), content, { flag: 'wx', mode: name === '.env' ? 0o600 : 0o666 });

  const folder = relative(io.cwd, dir) || '.';
  // One command per line: the PowerShell that comes with Windows has no `&&`.
  const commands = (...lines: string[]) =>
    [...(folder === '.' ? [] : [`cd ${folder.includes(' ') ? `"${folder}"` : folder}`]), ...lines].map((line) => `\n  ${line}`).join('');
  io.stdout.write(`\nCreated ${folder}. Installing its packages...\n`);
  try {
    await steps.install(dir);
  } catch (error) {
    throw new SetupError(`${error instanceof Error ? error.message : String(error)}\n\nThe bot is in ${folder}. To go on:${commands('npm install', 'npm run index', 'npm start')}`);
  }

  io.stdout.write(`Reading ${site.host}, up to ${maxPages} pages...\n`);
  const index = await steps.index(dir);
  if (!index.written) {
    io.stderr.write(`${list(index.problems)}Found no text to answer from on ${site.href}.
If the site builds its pages in the browser, there's nothing in them to read. Its sitemap or a folder of Markdown files may work:
change ingest.sources in ${join(folder, 'chatcops.config.js')}, then:${commands('npm run index', 'npm start')}\n`);
    return EXIT.problems;
  }
  io.stdout.write(`Read ${index.pages} page${index.pages === 1 ? '' : 's'}.${index.capped ? ' That was the limit: raise maxPages in chatcops.config.js for more.' : ''}\n`);
  if (index.problems.length) io.stdout.write(`These didn't work, and the bot runs without them:\n${list(index.problems)}`);
  if (!PROVIDERS[provider].embedder) {
    io.stdout.write(
      `The bot finds pages by their words, and the model helps when a question uses others. To search by meaning too, see ${join(folder, 'README.md')}.\n`
    );
  }

  if (!(values.start ?? io.interactive)) {
    io.stdout.write(`\nReady. To start it:${commands('npm start')}\n`);
    return EXIT.ok;
  }
  io.stdout.write(`\nStarting it. Ctrl+C stops it. To start it again:${commands('npm start')}\n\n`);
  return steps.start(dir, port, () => {
    if (values.open ?? io.interactive) steps.open(`http://localhost:${port}`);
  });
}

function parse(argv: string[]) {
  try {
    return parseArgs({
      args: argv,
      allowPositionals: true,
      allowNegative: true,
      options: {
        provider: { type: 'string' },
        model: { type: 'string' },
        'base-url': { type: 'string' },
        dir: { type: 'string' },
        'max-pages': { type: 'string' },
        start: { type: 'boolean' },
        open: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    });
  } catch (error) {
    throw new SetupError(`${error instanceof Error ? error.message : String(error)}\n\nRun npx create-chatcops --help for usage.`);
  }
}

/** The answer, asked again until there is one. Without a terminal, an error that names what's missing. */
async function question(io: Io, text: string, missing: string, hidden = false): Promise<string> {
  if (!io.interactive) throw new SetupError(`Missing: ${missing}.`);
  for (;;) {
    const answer = await ask(io, text, { hidden });
    if (answer) return answer;
  }
}

/** The site's address after redirects, checked by opening it. */
async function findSite(address: string): Promise<URL> {
  const local = /^(localhost|127\.0\.0\.1)([:/]|$)/i.test(address);
  const url = webAddress(/^[a-z][a-z\d+.-]*:\/\//i.test(address) ? address : `${local ? 'http' : 'https'}://${address}`);
  if (!url) throw new SetupError(`"${address}" isn't a web address. It looks like https://example.com.`);
  let response: Response;
  try {
    response = await fetch(url, { headers: { 'user-agent': USER_AGENT, accept: 'text/html' }, signal: AbortSignal.timeout(15_000) });
    await response.body?.cancel();
  } catch (error) {
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
    throw new SetupError(`Couldn't open ${url.href}: ${cause instanceof Error ? cause.message : String(cause)}`);
  }
  if (!response.ok) {
    const blocked = response.status === 403 || response.status === 429;
    throw new SetupError(
      `${url.href} answered ${response.status}.${blocked ? " If the site blocks bots, let ChatCopsBot in: https://chat.codercops.com/bot" : ''}`
    );
  }
  const type = response.headers.get('content-type');
  if (type && !/html/i.test(type)) throw new SetupError(`${url.href} isn't a web page (${type}). Give the address of the site's home page.`);
  return webAddress(response.url) ?? url;
}

function webAddress(text: string): URL | undefined {
  if (!URL.canParse(text)) return undefined;
  const url = new URL(text);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
  // A password in the address would end up in the config, which git tracks.
  url.username = '';
  url.password = '';
  url.hash = '';
  return url;
}

async function chooseProvider(io: Io): Promise<ProviderType> {
  const found = PROVIDER_TYPES.filter((type) => keyFrom(io.env, type));
  if (!io.interactive) {
    if (found.length === 1) return found[0];
    throw new SetupError(
      found.length
        ? `Found keys for ${found.join(' and ')}. Choose one with --provider.`
        : `Missing: an API key. Set ${PROVIDER_TYPES.map((type) => PROVIDERS[type].env[0]).join(', ')}, or pass --provider openai-compatible for a service without one.`
    );
  }
  io.stdout.write('\nWhich model should answer?\n');
  PROVIDER_TYPES.forEach((type, i) => {
    const notes = [PROVIDERS[type].embedder ? 'finds pages by words and meaning' : 'finds pages by words', ...(found.includes(type) ? [`uses your ${keyFrom(io.env, type)?.name}`] : [])];
    io.stdout.write(`  ${i + 1}. ${PROVIDERS[type].label} (${notes.join(', ')})\n`);
  });
  for (;;) {
    const answer = (await ask(io, `Number, 1 to ${PROVIDER_TYPES.length}: `)).toLowerCase();
    const chosen = PROVIDER_TYPES[Number(answer) - 1] ?? answer;
    if (isProviderType(chosen)) return chosen;
  }
}

async function describeService(io: Io, baseUrl: string | undefined, model: string | undefined): Promise<{ baseURL: string; model: string }> {
  const address = baseUrl ?? (await question(io, 'The address of its API, such as http://localhost:11434/v1: ', '--base-url, the address of the service, such as http://localhost:11434/v1'));
  const url = webAddress(address);
  if (!url) throw new SetupError(`"${address}" isn't a web address. It looks like http://localhost:11434/v1.`);
  return {
    baseURL: url.href.replace(/\/+$/, ''),
    model: model ?? (await question(io, 'The model, by the name the service uses: ', '--model, by the name the service uses')),
  };
}

/** The key from the environment or the person, checked with the provider. Undefined for a service that needs none. */
async function findKey(io: Io, provider: ProviderType, baseURL: string | undefined): Promise<string | undefined> {
  const { label, env, keyPage } = PROVIDERS[provider];
  const optional = provider === 'openai-compatible';
  const name = optional ? 'the service' : label;
  let found = keyFrom(io.env, provider);
  if (found) io.stdout.write(`Using the key in ${found.name}.\n`);
  for (;;) {
    let key: string | undefined = found?.key;
    if (!key && optional) key = io.interactive ? (await ask(io, 'Its API key, or Enter if it needs none (not shown): ', { hidden: true })) || undefined : undefined;
    else if (!key) key = await question(io, `Your ${label} API key, from ${keyPage} (not shown): `, `an API key in ${env[0]}`, true);

    // Anything else would break the line in .env, and no provider has keys like that.
    const result = key && !/^[\w.:/+=-]+$/.test(key) ? 'malformed' : await checkKey(provider, { key, baseURL });
    if (result === 'accepted') return key;
    if (result === 'unknown') {
      io.stdout.write(`Couldn't check the key with ${name}, so it's used as it is.\n`);
      return key;
    }
    const problem = result === 'malformed' ? "That isn't an API key." : key ? `${optional ? 'The service' : label} doesn't accept this key.` : 'The service needs a key.';
    if (!io.interactive) throw new SetupError(`${problem} Check ${env[0]}.`);
    io.stdout.write(`${problem} Try again.\n`);
    found = undefined;
  }
}

/** The bot gets a folder of its own, so nothing of yours is replaced. */
async function checkFolder(dir: string, cwd: string): Promise<void> {
  const entries = await readdir(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw new SetupError(error.code === 'ENOTDIR' ? `${dir} is a file, not a folder.` : error.message);
  });
  if (entries.some((entry) => entry !== '.git' && entry !== '.DS_Store')) {
    throw new SetupError(`${relative(cwd, dir) || 'This folder'} has files in it. Choose a new folder with --dir.`);
  }
}

/** The first port from `start` that nothing on this computer uses. */
async function freePort(start: number): Promise<number> {
  for (let port = start; port < start + 50; port++) {
    // One address at a time: a port that another program has on localhost can still be free on all addresses together.
    const taken = (await isTaken(port, '127.0.0.1')) || (await isTaken(port, '::1')) || (await isTaken(port));
    if (!taken) return port;
  }
  return start;
}

function isTaken(port: number, host?: string): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer()
      // A computer without IPv6 has no ::1, which doesn't make the port taken.
      .once('error', (error: NodeJS.ErrnoException) => resolve(error.code === 'EADDRINUSE'))
      .listen(port, host, () => server.close(() => resolve(false)));
  });
}

function packageName(dir: string): string {
  const name = basename(dir)
    .toLowerCase()
    .replace(/[^a-z\d._-]+/g, '-')
    .replace(/^[._-]+|-+$/g, '');
  return name || DEFAULT_DIR;
}

function wholeNumber(value: string | undefined, flag: string): number | undefined {
  if (value === undefined) return undefined;
  if (!/^[1-9]\d*$/.test(value)) throw new SetupError(`${flag} takes a whole number from 1, not "${value}".`);
  return Number(value);
}

/** Up to five lines, so a site with many broken links doesn't fill the screen. */
function list(problems: string[]): string {
  const shown = problems.slice(0, 5).map((problem) => `  ${problem}\n`);
  if (problems.length > 5) shown.push(`  and ${problems.length - 5} more\n`);
  return shown.join('');
}
