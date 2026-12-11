import { Injector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  isSessionEvent,
  SESSION_EVENTS_CHANNEL,
  SESSION_EVENTS_CHANNEL_NAME,
  SessionEvent,
  SessionEvents,
} from './session-events';
import { FakeSessionChannel } from '../testing';

const anEvent = (overrides: Partial<Record<string, unknown>> = {}) => ({
  v: 2,
  type: 'SIGNED_OUT',
  id: 'event-1',
  sender: 'other-tab',
  seq: 7,
  ...overrides,
});

describe('SessionEvents', () => {
  let channel: FakeSessionChannel;
  let names: string[];
  let events: SessionEvents;
  let received: SessionEvent[];

  beforeEach(() => {
    channel = new FakeSessionChannel();
    names = [];
    TestBed.configureTestingModule({
      providers: [
        {
          provide: SESSION_EVENTS_CHANNEL,
          useValue: (name: string) => {
            names.push(name);
            return channel;
          },
        },
      ],
    });
    events = TestBed.inject(SessionEvents);
    received = [];
    events.events.subscribe((event) => received.push(event));
  });

  it('opens one channel for the whole origin', () => {
    expect(names).toEqual([SESSION_EVENTS_CHANNEL_NAME]);
    expect(events.available).toBe(true);
  });

  it('publishes only the type, random ids and the sequence number', () => {
    events.publish('SIGNED_IN', 42);

    expect(channel.posted).toHaveLength(1);
    const [message] = channel.posted as Record<string, unknown>[];
    expect(Object.keys(message).sort()).toEqual([
      'id',
      'sender',
      'seq',
      'type',
      'v',
    ]);
    expect(message).toMatchObject({ v: 2, type: 'SIGNED_IN', seq: 42 });
    expect(isSessionEvent(message)).toBe(true);
  });

  it('passes on events from other tabs', () => {
    channel.deliver(anEvent());

    expect(received).toEqual([anEvent()]);
  });

  it('drops duplicates of an event', () => {
    channel.deliver(anEvent());
    channel.deliver(anEvent());
    channel.deliver(anEvent({ id: 'event-2' }));

    expect(received.map((event) => event.id)).toEqual(['event-1', 'event-2']);
  });

  it("ignores this tab's own events", () => {
    events.publish('SIGNED_OUT', 3);
    channel.deliver(channel.posted[0]);
    channel.deliver({
      ...(channel.posted[0] as object),
      id: 'echo-with-another-id',
    });

    expect(received).toEqual([]);
  });

  it.each([
    ['not an object', 'SIGNED_OUT'],
    ['null', null],
    ['an array', [anEvent()]],
    ['another version', anEvent({ v: 3 })],
    ['an unknown type', anEvent({ type: 'TOKEN' })],
    ['an extra property (a token)', { ...anEvent(), accessToken: 'eyJ' }],
    ['a missing property', { v: 2, type: 'SIGNED_OUT', id: 'e', seq: 1 }],
    [
      'a version 1 message (time-ordered, before sequence numbers)',
      { v: 1, type: 'SIGNED_OUT', id: 'e', sender: 's', at: 1_900_000_000_000 },
    ],
    ['version 1 with a sequence number', anEvent({ v: 1 })],
    [
      'a missing sequence number',
      { v: 2, type: 'SIGNED_OUT', id: 'e', sender: 's' },
    ],
    ['an id that is not a plain id', anEvent({ id: 'x'.repeat(65) })],
    ['a sender with odd characters', anEvent({ sender: '<script>' })],
    ['a sequence number that is a string', anEvent({ seq: '7' })],
    ['a sequence number that is not an integer', anEvent({ seq: 7.5 })],
    ['a sequence number of zero', anEvent({ seq: 0 })],
    ['a negative sequence number', anEvent({ seq: -1 })],
    ['an unsafe sequence number', anEvent({ seq: 2 ** 53 })],
    ['a sequence number that is not finite', anEvent({ seq: Infinity })],
    [
      'a time instead of a sequence number',
      { ...anEvent(), seq: undefined, at: 1 },
    ],
  ])('drops a malformed message: %s', (_name, message) => {
    channel.deliver(message);

    expect(received).toEqual([]);
  });

  it('passes on a copy with only the validated fields', () => {
    const original = anEvent();
    channel.deliver(original);

    expect(received[0]).not.toBe(original);
  });

  it('closes the channel when the application is destroyed', () => {
    TestBed.inject(Injector); // the root injector owns the service
    TestBed.resetTestingModule();

    expect(channel.closed).toBe(true);
    expect(channel.onmessage).toBeNull();
  });
});

describe('SessionEvents without BroadcastChannel', () => {
  it('publishes nothing and never emits, without failing', () => {
    TestBed.configureTestingModule({
      providers: [{ provide: SESSION_EVENTS_CHANNEL, useValue: () => null }],
    });
    const events = TestBed.inject(SessionEvents);
    const received: SessionEvent[] = [];
    events.events.subscribe((event) => received.push(event));

    expect(events.available).toBe(false);
    expect(() => events.publish('SIGNED_IN', 1)).not.toThrow();
    expect(received).toEqual([]);
  });

  it('is not opened when the browser has no BroadcastChannel', () => {
    const window = document.defaultView as unknown as Record<string, unknown>;
    const original = Object.getOwnPropertyDescriptor(
      window,
      'BroadcastChannel',
    );
    Object.defineProperty(window, 'BroadcastChannel', {
      value: undefined,
      configurable: true,
      writable: true,
    });
    try {
      TestBed.configureTestingModule({});
      expect(TestBed.inject(SessionEvents).available).toBe(false);
    } finally {
      if (original) {
        Object.defineProperty(window, 'BroadcastChannel', original);
      } else {
        delete window['BroadcastChannel'];
      }
    }
  });
});
