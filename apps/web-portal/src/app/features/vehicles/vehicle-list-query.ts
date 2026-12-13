import { ParamMap } from '@angular/router';
import { VehicleStatus, VehicleStatuses } from '@freight-platform/models';
import {
  normalizeMasterDataCode,
  normalizePlateSearch,
} from './vehicle-labels';

/** The API refuses pages above this (`PageRequest`: 400 `Paging.Invalid`). */
const MAX_PAGE = 100_000;

/** The list filters the API supports, as kept in the URL. */
export interface VehicleListFilters {
  readonly status: VehicleStatus | null;
  /** Normalized like the API does (letters and digits only). */
  readonly licensePlate: string | null;
  readonly vehicleType: string | null;
  readonly bodyType: string | null;
}

export interface VehicleListPageQuery extends VehicleListFilters {
  readonly page: number;
}

export const NO_FILTERS: VehicleListFilters = {
  status: null,
  licensePlate: null,
  vehicleType: null,
  bodyType: null,
};

/**
 * Reads `?status=&licensePlate=&vehicleType=&bodyType=&page=` leniently:
 * anything the API would refuse falls back to "not filtered". Codes are
 * trimmed and upper-cased and the plate normalized, as the API does.
 */
export function parseVehicleListQuery(params: ParamMap): VehicleListPageQuery {
  const page = Number(params.get('page'));
  const status = params.get('status')?.trim().toUpperCase();
  const code = (name: string) => {
    const value = params.get(name);
    return value === null ? null : normalizeMasterDataCode(value);
  };
  const plate = params.get('licensePlate');
  return {
    page: Number.isInteger(page) && page >= 1 && page <= MAX_PAGE ? page : 1,
    status: VehicleStatuses.find((s) => s === status) ?? null,
    licensePlate: plate === null ? null : normalizePlateSearch(plate),
    vehicleType: code('vehicleType'),
    bodyType: code('bodyType'),
  };
}

/**
 * The list query as URL query parameters (defaults left out): the detail page
 * gets it in its navigation state, to link back to the same list.
 */
export function vehicleListQueryParams(
  query: VehicleListPageQuery,
): Record<string, string> {
  const params: Record<string, string> = {};
  for (const key of [
    'status',
    'licensePlate',
    'vehicleType',
    'bodyType',
  ] as const) {
    const value = query[key];
    if (value) {
      params[key] = value;
    }
  }
  if (query.page > 1) {
    params['page'] = String(query.page);
  }
  return params;
}

/** Navigation state key of the list query (see `vehicleListQueryParams`). */
export const VEHICLE_LIST_QUERY_STATE = 'vehicleListQuery';
