import { emitKeypressEvents } from 'node:readline';

export interface Choice<T> { label: string; value: T }
type Input = NodeJS.ReadableStream & { setRawMode?: (on: boolean) => unknown };
type Output = NodeJS.WritableStream & { columns?: number };

/** Stops listening to the keys, so that something else can read the keyboard, or the program can end. */
export const release = (input: Input = process.stdin) => { input.setRawMode?.(false); input.pause(); };

/**
 * A list to choose from with the arrow keys and Enter. Gives nothing after Esc, q or Ctrl+C.
 * Call `release` when no other list follows. Stopping and starting again between two lists leaves the keyboard dead on Windows.
 */
export const pick = <T,>(title: string, choices: Choice<T>[], { start = 0, input = process.stdin, output = process.stdout }: { start?: number; input?: Input; output?: Output } = {}) =>
  new Promise<T | undefined>((resolve) => {
    let at = start;
    const fit = (text: string) => text.slice(0, Math.max((output.columns ?? 80) - 1, 10)); // a wrapped line would break the redraw
    const draw = (again: boolean) => output.write((again ? `\x1b[${choices.length}A` : `\n${fit(title)}\n\n`)
      + choices.map((c, i) => `\x1b[2K${i === at ? `\x1b[7m${fit(`> ${c.label} `)}\x1b[0m` : fit(`  ${c.label}`)}\n`).join(''));
    const done = (value?: T) => {
      input.off('keypress', onKey);
      output.write('\x1b[?25h\n');
      resolve(value);
    };
    const onKey = (_text: string | undefined, key: { name?: string; ctrl?: boolean }) => {
      if (key.name === 'return' || key.name === 'enter') return done(choices[at].value);
      if (key.name === 'escape' || key.name === 'q' || (key.ctrl && key.name === 'c')) return done();
      const to = key.name === 'up' ? at - 1 : key.name === 'down' ? at + 1 : key.name === 'home' ? 0 : key.name === 'end' ? choices.length - 1 : at;
      if (to === at) return;
      at = (to + choices.length) % choices.length;
      draw(true);
    };
    emitKeypressEvents(input);
    input.setRawMode?.(true);
    input.on('keypress', onKey);
    input.resume();
    output.write('\x1b[?25l');
    draw(false);
  });
