import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { Cancelled } from './errors.js';

export interface AskIo {
  stdin: NodeJS.ReadableStream;
  stdout: NodeJS.WritableStream;
}

/** Asks one question. With `hidden`, what's typed isn't shown, for keys. */
export function ask(io: AskIo, question: string, { hidden = false } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const nowhere = new Writable({ write: (_chunk, _encoding, done) => done() });
    // The question comes after this line and not before: until readline has the
    // terminal, the terminal itself shows what's typed, a quickly pasted key included.
    const line = createInterface({ input: io.stdin, output: hidden ? nowhere : io.stdout, terminal: true, historySize: 0 });
    let answered = false;
    line.on('SIGINT', () => line.close());
    line.on('close', () => {
      if (answered) return;
      io.stdout.write('\n');
      reject(new Cancelled());
    });
    if (hidden) io.stdout.write(question);
    line.question(hidden ? '' : question, (answer) => {
      answered = true;
      if (hidden) io.stdout.write('\n');
      line.close();
      resolve(answer.trim());
    });
  });
}
