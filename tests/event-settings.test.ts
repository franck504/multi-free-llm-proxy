import { describe, expect, it } from 'vitest';
import { D1EventStore } from '../src/security/event-store';
import { D1SettingsStore } from '../src/security/settings-store';
import { FakeD1 } from './fixtures/fake-d1';

describe('D1 events and settings', () => {
  it('records safe operational events and returns structured details', async () => {
    const db = new FakeD1();
    const store = new D1EventStore(db as any);
    await store.record('account-1', 'cooldown', { status: 429, attempts: 2 });
    const events = await store.recent(10);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ accountId: 'account-1', type: 'cooldown', detail: { status: 429, attempts: 2 } });
  });

  it('stores JSON settings and reads them as typed values', async () => {
    const db = new FakeD1();
    const store = new D1SettingsStore(db as any);
    await store.put('emergency_stop', true);
    await store.put('provider_order', ['groq', 'openrouter']);
    expect(await store.list()).toEqual({ emergency_stop: true, provider_order: ['groq', 'openrouter'] });
  });
});
