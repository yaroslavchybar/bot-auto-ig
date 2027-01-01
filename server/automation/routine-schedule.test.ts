import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browseUntilEnd } from './routine-schedule.js';

function setup() {
  let now = 0;
  const events: string[] = [];
  const controls = {
    now: () => now, stopped: () => false,
    random: (min: number) => min,
    sleep: async (ms: number) => { now += ms; }, log: () => {},
  };
  const session = (minutes: number): Parameters<typeof browseUntilEnd>[0] => ({
    deadline: now + minutes * 60_000,
    browse: async (minutes: number) => { now += minutes * 60_000; events.push('browse'); return 'finished' as const; },
  });
  return { controls, session, events };
}
test('browsing-only sessions retry stalls but respect a real stop', async () => {
  const s = setup();
  const session = s.session(5);
  const browse = session.browse;
  let tries = 0;
  session.browse = async minutes => ++tries === 1 ? 'stalled' : browse(minutes);
  assert.equal(await browseUntilEnd(session, s.controls), 'finished');
  assert.equal(tries, 2);
  assert.equal(s.controls.now(), session.deadline);
  const stopped = { ...s.session(5), browse: async () => 'stopped' as const };
  const before = s.controls.now();
  assert.equal(await browseUntilEnd(stopped, s.controls), 'stopped');
  assert.equal(s.controls.now(), before);
});

test('browsing-only sessions continue after a short successful Explore phase', async () => {
  const s = setup();
  const session = s.session(5);
  const browse = session.browse;
  let tries = 0;
  session.browse = async minutes => browse(++tries === 1 ? 0.5 : minutes);
  assert.equal(await browseUntilEnd(session, s.controls), 'finished');
  assert.equal(tries, 2);
  assert.equal(s.controls.now(), session.deadline);
});