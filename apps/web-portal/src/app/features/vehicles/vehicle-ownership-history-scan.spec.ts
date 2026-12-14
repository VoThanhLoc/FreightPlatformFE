import { VehicleOwnership } from '@freight-platform/models';
import { aPage, aVehicleOwnership } from '@freight-platform/models/testing';
import { firstValueFrom, Observable, of, throwError } from 'rxjs';
import {
  ownershipHistoryPageConclusion,
  scanOwnershipHistory,
} from './vehicle-ownership-history-scan';

const ID = '0193a8c0-0000-7000-8000-0000000000f1';

const records = (count: number) =>
  Array.from({ length: count }, (_, i) =>
    aVehicleOwnership({
      id: `0193a8c0-0000-7000-8000-${(0x10000 + i).toString(16).padStart(12, '0')}`,
      status: i === 0 ? 'VERIFIED' : 'CANCELLED',
    }),
  );

/** An API answering pages of `all`, keeping what was asked. */
function anApi(
  all: readonly VehicleOwnership[],
  answer = (page: number, pageSize: number) =>
    of(
      aPage(
        all.slice((page - 1) * pageSize, page * pageSize),
        page,
        pageSize,
        all.length,
      ),
    ) as Observable<ReturnType<typeof aPage<VehicleOwnership>>>,
) {
  const asked: { page?: number; pageSize?: number }[] = [];
  return {
    asked,
    api: {
      ownershipHistory: (
        vehicleId: string,
        query: { page?: number; pageSize?: number } = {},
      ) => {
        expect(vehicleId).toBe(ID);
        asked.push(query);
        return answer(query.page ?? 1, query.pageSize ?? 20);
      },
    },
  };
}

describe('ownershipHistoryPageConclusion', () => {
  it('settles it with a pending record on the page, whichever page', () => {
    const pending = aVehicleOwnership();
    expect(ownershipHistoryPageConclusion(aPage([pending], 3, 20, 60))).toEqual(
      { kind: 'pending', ownership: pending },
    );
  });

  it('settles it with a first page holding every record (or none)', () => {
    expect(ownershipHistoryPageConclusion(aPage(records(20), 1, 20))).toEqual({
      kind: 'none',
    });
    expect(ownershipHistoryPageConclusion(aPage([], 1, 20))).toEqual({
      kind: 'none',
    });
  });

  it('leaves it open for one page of several, or a later page', () => {
    expect(
      ownershipHistoryPageConclusion(aPage(records(20), 1, 20, 21)),
    ).toBeNull();
    expect(
      ownershipHistoryPageConclusion(aPage(records(1), 2, 20, 21)),
    ).toBeNull();
  });
});

describe('scanOwnershipHistory', () => {
  it('reads pages of 100 in order until the total, and finds nothing pending', async () => {
    const { api, asked } = anApi(records(201));
    await expect(
      firstValueFrom(scanOwnershipHistory(api, ID)),
    ).resolves.toEqual({ kind: 'none' });
    expect(asked).toEqual([
      { page: 1, pageSize: 100 },
      { page: 2, pageSize: 100 },
      { page: 3, pageSize: 100 },
    ]);
  });

  it('answers an empty history with one read', async () => {
    const { api, asked } = anApi([]);
    await expect(
      firstValueFrom(scanOwnershipHistory(api, ID)),
    ).resolves.toEqual({ kind: 'none' });
    expect(asked).toHaveLength(1);
  });

  it('reads at most 10 pages: a longer history is too long', async () => {
    const { api, asked } = anApi(records(1001));
    await expect(
      firstValueFrom(scanOwnershipHistory(api, ID)),
    ).resolves.toEqual({ kind: 'too-long', totalCount: 1001 });
    expect(asked).toHaveLength(1);
    const exactly = anApi(records(1000));
    await expect(
      firstValueFrom(scanOwnershipHistory(exactly.api, ID)),
    ).resolves.toEqual({ kind: 'none' });
    expect(exactly.asked).toHaveLength(10);
  });

  it('passes a failed read on unchanged, reading no further', async () => {
    const failure = new Error('503');
    const { api, asked } = anApi(records(150), (page, pageSize) =>
      page === 2
        ? throwError(() => failure)
        : of(aPage(records(150).slice(0, 100), page, pageSize, 150)),
    );
    await expect(firstValueFrom(scanOwnershipHistory(api, ID))).rejects.toBe(
      failure,
    );
    expect(asked).toHaveLength(2);
  });
});
