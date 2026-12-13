import {
  ApiErrorDescription,
  describeApiError,
  VehiclesApi,
} from '@freight-platform/api';
import { VehicleMasterData } from '@freight-platform/models';
import {
  catchError,
  combineLatest,
  EMPTY,
  map,
  Observable,
  of,
  startWith,
  switchMap,
} from 'rxjs';

export type VehicleMasterDataState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'loaded'; readonly data: VehicleMasterData }
  | { readonly kind: 'failed'; readonly failure: ApiErrorDescription };

/**
 * The vehicle and body types (`GET /api/vehicle-types`) for a page: requested
 * once per signed-in user and again on each `retries` emission; a new user or
 * retry cancels the request in flight. Signed out it stays `loading` without
 * a request. Pages keep working without it, showing the codes.
 */
export function vehicleMasterData(
  api: VehiclesApi,
  userId$: Observable<string | null>,
  retries$: Observable<void>,
): Observable<VehicleMasterDataState> {
  return combineLatest([userId$, retries$.pipe(startWith(undefined))]).pipe(
    switchMap(([userId]) =>
      userId
        ? api.masterData().pipe(
            map((data): VehicleMasterDataState => ({ kind: 'loaded', data })),
            catchError((cause: unknown) => {
              const failure = describeApiError(cause);
              return failure.kind === 'session-changed' ||
                failure.kind === 'unauthenticated'
                ? EMPTY
                : of<VehicleMasterDataState>({ kind: 'failed', failure });
            }),
            startWith<VehicleMasterDataState>({ kind: 'loading' }),
          )
        : of<VehicleMasterDataState>({ kind: 'loading' }),
    ),
  );
}

/** Names of vehicle and body type codes; a code without a name stays as is. */
export interface VehicleTypeNames {
  vehicleType(code: string): string;
  bodyType(code: string): string;
}

export function vehicleTypeNames(
  data: VehicleMasterData | null,
): VehicleTypeNames {
  const types = new Map(data?.vehicleTypes.map((t) => [t.code, t.name]));
  const bodies = new Map(data?.bodyTypes.map((b) => [b.code, b.name]));
  return {
    vehicleType: (code) => types.get(code) ?? code,
    bodyType: (code) => bodies.get(code) ?? code,
  };
}
