import { TestBed } from '@angular/core/testing';
import { SESSION_HINT_STORAGE } from './session-hint';
import {
  parseSequence,
  SESSION_SEQUENCE_KEY,
  SessionSequence,
} from './session-sequence';
import { MemoryStorage } from '../testing';

describe('SessionSequence', () => {
  function create(storage: unknown) {
    TestBed.configureTestingModule({
      providers: [{ provide: SESSION_HINT_STORAGE, useValue: storage }],
    });
    return TestBed.inject(SessionSequence);
  }

  it('numbers changes from 1 upwards in shared storage', () => {
    const storage = new MemoryStorage();
    const sequence = create(storage);

    expect(sequence.current()).toBe(0);
    expect(sequence.next(0)).toBe(1);
    expect(sequence.next(0)).toBe(2);
    expect(storage.getItem(SESSION_SEQUENCE_KEY)).toBe('2');
    expect(sequence.current()).toBe(2);
  });

  it('continues above the numbers other tabs allocated', () => {
    const storage = new MemoryStorage();
    const sequence = create(storage);
    storage.setItem(SESSION_SEQUENCE_KEY, '41'); // another tab

    expect(sequence.next(3)).toBe(42);
  });

  it('continues above what the tab knows when storage was cleared', () => {
    const storage = new MemoryStorage();
    const sequence = create(storage);

    expect(sequence.next(17)).toBe(18);
  });

  it.each(['', 'abc', '-3', '0', '1.5', '007', '1e3', '99999999999999999'])(
    'treats a malformed stored value %j as no number',
    (value) => {
      const storage = new MemoryStorage();
      storage.setItem(SESSION_SEQUENCE_KEY, value);

      expect(create(storage).current()).toBe(0);
    },
  );

  it('allocates nothing without storage', () => {
    const sequence = create(null);

    expect(sequence.current()).toBe(0);
    expect(sequence.next(5)).toBeNull();
  });

  it('allocates nothing when storage refuses the write', () => {
    const sequence = create({
      getItem: () => '4',
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => undefined,
    });

    expect(sequence.next(0)).toBeNull();
  });

  it('parses only positive safe integers', () => {
    expect(parseSequence('12')).toBe(12);
    expect(parseSequence(null)).toBe(0);
    expect(parseSequence('9007199254740993')).toBe(0);
  });
});
