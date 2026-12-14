import { ParamMap } from '@angular/router';
import {
  VehicleAgreementStatus,
  VehicleAgreementStatuses,
} from '@freight-platform/models';

/** The API refuses pages above this (`PageRequest`: 400 `Paging.Invalid`). */
const MAX_PAGE = 100_000;

/** The tabs of the vehicle detail page, as kept in its URL (`?tab=`). */
export type VehicleDetailTab = 'overview' | 'agreements';

/** The agreement list of the vehicle detail page, as kept in its URL. */
export interface VehicleAgreementPageQuery {
  readonly status: VehicleAgreementStatus | null;
  readonly page: number;
}

export const FIRST_AGREEMENT_PAGE: VehicleAgreementPageQuery = {
  status: null,
  page: 1,
};

/** `?tab=agreements` (any case); anything else is the overview. */
export function parseVehicleDetailTab(params: ParamMap): VehicleDetailTab {
  return params.get('tab')?.trim().toLowerCase() === 'agreements'
    ? 'agreements'
    : 'overview';
}

/**
 * Reads `?agreementStatus=&agreementPage=` leniently: anything the API would
 * refuse falls back to "not filtered" and the first page. The status is
 * trimmed and upper-cased, as the API does.
 */
export function parseVehicleAgreementQuery(
  params: ParamMap,
): VehicleAgreementPageQuery {
  const page = Number(params.get('agreementPage'));
  const status = params.get('agreementStatus')?.trim().toUpperCase();
  return {
    status: VehicleAgreementStatuses.find((s) => s === status) ?? null,
    page: Number.isInteger(page) && page >= 1 && page <= MAX_PAGE ? page : 1,
  };
}

/**
 * The agreements tab with this list as the detail page's query parameters
 * (defaults left out).
 */
export function vehicleAgreementQueryParams(
  query: VehicleAgreementPageQuery,
): Record<string, string> {
  const params: Record<string, string> = { tab: 'agreements' };
  if (query.status) {
    params['agreementStatus'] = query.status;
  }
  if (query.page > 1) {
    params['agreementPage'] = String(query.page);
  }
  return params;
}

/**
 * Navigation state key of the agreement list an agreement was opened from
 * (see `vehicleAgreementQueryParams`): its page links back to the same list.
 */
export const VEHICLE_AGREEMENT_QUERY_STATE = 'vehicleAgreementQuery';
