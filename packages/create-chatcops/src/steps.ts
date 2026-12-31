import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { SetupError } from './errors.js';
import { INDEX_FILE } from './project.js';

/** What setting up a bot does outside this process. The tests replace some of it. */
export interface Steps {
  /** Installs the project's packages. */
  install(dir: string): Promise<void>;
  /** Reads the site and writes the index file. */
  index(dir: string): Promise<IndexResult>;
  /** Runs the bot until it stops, and calls `onReady` once it answers. Returns its exit code. */
  start(dir: string, port: number, onReady: () => void): Promise<number>;
  /** Opens a page in the browser, if there is one. */
  open(url: string): void;
}

export interface IndexResult {
  /** Whether there's an index file now. */
  written: boolean;
  pages: number;
  /** It stopped at the page limit. */
  capped: boolean;
  /** One line per page or link that didn't work. */
  problems: string[];
}

export const steps: Steps = {
  async install(dir) {
    // One string and no arguments: npm is a .cmd file on Windows, which needs a shell.
    const { code, output, errors } = await run(spawn('npm install --no-audit --no-fund --loglevel=error', { cwd: dir, shell: true }));
    if (code !== 0) throw new SetupError(`npm install failed:\n${(errors || output).trim()}`);
  },

  async index(dir) {
    const cli = join(dir, 'node_modules', '@chatcops', 'cli', 'dist', 'bin.js');
    const { code, output, errors } = await run(spawn(process.execPath, [cli, 'ingest', '--out', INDEX_FILE, '--json'], { cwd: dir }));
    return readIndexEvents(output) ?? { written: false, pages: 0, capped: false, problems: [errors.trim() || `chatcops ingest ended with code ${code}`] };
  },

  async start(dir, port, onReady) {
    const server = spawn(process.execPath, ['server.js'], { cwd: dir, stdio: 'inherit', env: { ...process.env, PORT: String(port) } });
    const ended = new Promise<number>((resolve, reject) => {
      server.on('error', reject);
      server.on('exit', (code) => resolve(code ?? 0));
    });
    if (await answers(`http://localhost:${port}/`, ended)) onReady();
    return ended;
  },

  open(url) {
    const [command, args] =
      process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
    // There may be no browser, over SSH for example. The address is on the screen either way.
    spawn(command as string, args as string[], { stdio: 'ignore', detached: true })
      .on('error', () => {})
      .unref();
  },
};

/** What `chatcops ingest --json` printed, or undefined when it didn't get to the end. */
export function readIndexEvents(output: string): IndexResult | undefined {
  const problems: string[] = [];
  for (const line of output.split('\n')) {
    if (!line.startsWith('{')) continue;
    const event = JSON.parse(line) as {
      type: string;
      status?: string;
      url?: string;
      reason?: string;
      file?: string;
      stats?: { indexed: number; errors: string[] };
    };
    if (event.type === 'page' && event.status === 'failed') problems.push(`${event.url}: ${event.reason}`);
    if (event.type !== 'done' || !event.stats) continue;
    const isCap = (error: string) => error.includes('crawl stopped at maxPages');
    return {
      written: event.file !== undefined,
      pages: event.stats.indexed,
      capped: event.stats.errors.some(isCap),
      problems: [...problems, ...event.stats.errors.filter((error) => !isCap(error))],
    };
  }
  return undefined;
}

function run(child: ReturnType<typeof spawn>): Promise<{ code: number; output: string; errors: string }> {
  return new Promise((resolve, reject) => {
    let output = '';
    let errors = '';
    child.stdout?.setEncoding('utf8').on('data', (text: string) => {
      output += text;
    });
    child.stderr?.setEncoding('utf8').on('data', (text: string) => {
      errors += text;
    });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code: code ?? 1, output, errors }));
  });
}

/** Waits up to 15 seconds for the server to answer. False when it ended or never did. */
async function answers(url: string, ended: Promise<number>): Promise<boolean> {
  let running = true;
  void ended.then(
    () => {
      running = false;
    },
    () => {
      running = false;
    }
  );
  const until = Date.now() + 15_000;
  while (running && Date.now() < until) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1_000) });
      await response.body?.cancel();
      if (response.ok) return running;
    } catch {
      // Not up yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}
