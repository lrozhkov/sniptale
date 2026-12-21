import { it, expect } from 'vitest';
import { createSequencePlayhead } from './use-sequence';

it('plays through the file end, parks the accepted project position and clamps to a shorter edit', () => {
  let now = 500;
  const clock = createSequencePlayhead(() => now);
  clock.seek(5);
  clock.play();
  now += 2500;
  expect(clock.read('session', 10)).toMatchObject({ time: 7.5, ended: false, paused: false });
  clock.pause();
  now += 1250;
  expect(clock.read('session', 10)).toMatchObject({ time: 7.5, paused: true });
  expect(clock.read('session', 6)).toMatchObject({ time: 6, ended: true });
  clock.seek(0);
  clock.play();
  now += 50;
  expect(clock.read('session', 6).time).toBeCloseTo(0.05);
});
