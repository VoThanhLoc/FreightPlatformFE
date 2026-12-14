import type { VehiclesApi } from '@freight-platform/api';
import type { PagedResult, VehicleOwnership } from '@freight-platform/models';
import { Observable, of, switchMap } from 'rxjs';

/** The API's largest page (`PageRequest.MaxPageSize`). */
export const OWNERSHIP_HISTORY_SCAN_PAGE_SIZE = 100;
/** At most this many pages are read: 1000 records, far beyond a real vehicle. */
export const OWNERSHIP_HISTORY_SCAN_MAX_PAGES = 10;

/**
 * What the whole ownership history says about a pending record:
 * - `pending`: one was read (a REGISTRATION claim or a TRANSFER);
 * - `none`: every record was read, once, and none is pending;
 * - `too-long`: more records than are read; nothing is concluded;
 * - `inconsistent`: the pages do not fit together (the history changed while
 *   it was read, or a page is not the one asked for); nothing is concluded.
 */
export type OwnershipHistoryScanResult =
  | { readonly kind: 'pending'; readonly ownership: VehicleOwnership }
  | { readonly kind: 'none' }
  | { readonly kind: 'too-long'; readonly totalCount: number }
  | { readonly kind: 'inconsistent' };

const pendingOf = (items: readonly VehicleOwnership[]) =>
  items.find((o) => o.status === 'PENDING_VERIFICATION') ?? null;

/**
 * The answer of one history page when it settles the question alone: a
 * pending record on it, or the first page holding every record. Otherwise
 * null: the other pages must be read.
 */
export function ownershipHistoryPageConclusion(
  result: PagedResult<VehicleOwnership>,
): OwnershipHistoryScanResult | null {
  const pending = pendingOf(result.items);
  if (pending) {
    return { kind: 'pending', ownership: pending };
  }
  return result.page === 1 && result.items.length >= result.totalCount
    ? { kind: 'none' }
    : null;
}

/**
 * Reads the ownership history of a vehicle page by page, in order, one
 * request at a time (`GET …/ownerships?page&pageSize=100`), until a pending
 * record is read or the API's `totalCount` says every record was. Each page
 * must be the one asked for, of this vehicle, with the same `totalCount` and
 * the number of records that count leaves for it, and no record may come
 * twice; otherwise the history changed while it was read (`inconsistent`).
 * Past `OWNERSHIP_HISTORY_SCAN_MAX_PAGES` pages nothing is read (`too-long`).
 * Errors of a read are passed on unchanged. Reads only: nothing is sent.
 *
 * Not a snapshot: the API pages the history by offset on each request, with
 * no cursor. Records are never deleted, so a record added between two reads
 * changes `totalCount` and is caught; but a record whose status changes
 * between two reads (a pending one verified, rejected or withdrawn) keeps
 * the count, and is seen as it was when its page was read. The API stays
 * the judge: a transfer it no longer allows is refused (422).
 */
export function scanOwnershipHistory(
  api: Pick<VehiclesApi, 'ownershipHistory'>,
  vehicleId: string,
): Observable<OwnershipHistoryScanResult> {
  const size = OWNERSHIP_HISTORY_SCAN_PAGE_SIZE;
  const seen = new Set<string>();
  let totalCount: number | null = null;

  const read = (page: number): Observable<OwnershipHistoryScanResult> =>
    api.ownershipHistory(vehicleId, { page, pageSize: size }).pipe(
      switchMap((result): Observable<OwnershipHistoryScanResult> => {
        const total = totalCount ?? result.totalCount;
        totalCount = total;
        const expected = Math.max(0, Math.min(size, total - (page - 1) * size));
        if (
          result.page !== page ||
          result.pageSize !== size ||
          result.totalCount !== total ||
          result.items.length !== expected ||
          result.items.some(
            (o) =>
              o.vehicleId.toLowerCase() !== vehicleId.toLowerCase() ||
              seen.has(o.id),
          )
        ) {
          return of({ kind: 'inconsistent' });
        }
        result.items.forEach((o) => seen.add(o.id));
        const pending = pendingOf(result.items);
        if (pending) {
          return of({ kind: 'pending', ownership: pending });
        }
        if (seen.size >= total) {
          return of({ kind: 'none' });
        }
        if (total > size * OWNERSHIP_HISTORY_SCAN_MAX_PAGES) {
          return of({ kind: 'too-long', totalCount: total });
        }
        return read(page + 1);
      }),
    );

  return read(1);
}
