import { z } from 'zod';

const navigation = new Set([
  'Shift',
  'Control',
  'Alt',
  'Meta',
  'Tab',
  'Escape',
  'Enter',
  'Backspace',
  'Delete',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
]);
const point = { x: z.number().min(0).max(1), y: z.number().min(0).max(1) };
const delta = z.number().min(-10000).max(10000);
const input = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('move'), ...point }),
  z.strictObject({
    type: z.enum(['down', 'up']),
    ...point,
    button: z.enum(['left', 'middle', 'right']),
    count: z.int().min(1).max(3),
  }),
  z.strictObject({ type: z.literal('wheel'), ...point, dx: delta, dy: delta }),
  z.strictObject({ type: z.enum(['press', 'release']), key: z.string().min(1).max(24) }),
  z.strictObject({ type: z.literal('text'), text: z.string().max(32768) }),
  z.strictObject({ type: z.literal('reset') }),
  z.strictObject({
    type: z.literal('resize'),
    width: z.int().min(0).max(16384),
    height: z.int().min(0).max(16384),
  }),
]);

// One shared desktop. Serialize gestures, and release held inputs when their viewer goes away.
export function screenInput(page, files) {
  let owner;
  let chain = Promise.resolve();
  let queued = 0;
  const keys = new Set(),
    buttons = new Set();
  const schedule = (fn) => {
    const next = chain.then(fn);
    chain = next.catch(() => undefined);
    return next;
  };
  async function reset() {
    for (const button of buttons) await page.mouse.up({ button });
    buttons.clear();
    for (const key of keys) await page.keyboard.up(key);
    keys.clear();
    owner = undefined;
  }
  async function apply(socket, event) {
    if (socket.readyState !== 1) return;
    if (owner && owner !== socket) return;
    if (event.type === 'reset') return reset();
    if (event.type === 'resize') {
      if (!event.width || !event.height) return;
      const width = Math.max(960, Math.min(event.width, 2560)),
        height = Math.max(520, Math.min(event.height, 1440));
      const current = page.viewportSize();
      if (current?.width !== width || current?.height !== height)
        await page.setViewportSize({ width, height });
      return;
    }
    if (event.type === 'up' && !buttons.has(event.button)) return;
    if (['down', 'up', 'press'].includes(event.type)) files.activate(socket);
    if ('x' in event) {
      const { width, height } = page.viewportSize();
      await page.mouse.move(event.x * width, event.y * height);
      if (event.type === 'move') return;
      if (event.type === 'wheel') return page.mouse.wheel(event.dx, event.dy);
      await page.mouse[event.type]({ button: event.button, clickCount: event.count });
      if (event.type === 'down') buttons.add(event.button);
      else buttons.delete(event.button);
    } else if (event.type === 'text') await page.keyboard.insertText(event.text);
    else {
      const key = event.key;
      if (!/^[ -~]$|^Key[A-Z]$|^Digit[0-9]$/.test(key) && !navigation.has(key)) return;
      // Use explicit viewer text for paste. Never read or overwrite the host clipboard.
      if ((keys.has('Control') || keys.has('Meta')) && /^(?:Key)?[cvx]$/i.test(key)) return;
      if (event.type === 'press') {
        await page.keyboard.down(key);
        keys.add(key);
      } else {
        await page.keyboard.up(key);
        keys.delete(key);
      }
    }
    owner = keys.size || buttons.size ? socket : undefined;
  }
  return {
    send(socket, raw) {
      const event = input.parse(raw);
      if (queued >= 256) throw Error('busy');
      queued++;
      return schedule(() => apply(socket, event)).finally(() => queued--);
    },
    disconnect(socket) {
      return schedule(() => (owner === socket ? reset() : undefined));
    },
  };
}
