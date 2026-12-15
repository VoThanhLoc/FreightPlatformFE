import { ParamMap } from '@angular/router';
import {
  VehicleAgreementRole,
  VehicleAgreementStatus,
  VehicleAgreementStatuses,
} from '@freight-platform/models';

/** The API refuses pages above this (`PageRequest`: 400 `Paging.Invalid`). */
const MAX_PAGE = 100_000;

/** The `role` filter values of `GET /api/vehicle-operating-agreements`. */
export const MY_VEHICLE_AGREEMENT_ROLES: readonly VehicleAgreementRole[] = [
  'OWNER',
  'OPERATOR',
];

/** The "my agreements" list as kept in its URL (`?role=&status=&page=`). */
export interface MyVehicleAgreementPageQuery {
  /** Both roles when null (the API's default). */
  readonly role: VehicleAgreementRole | null;
  readonly status: VehicleAgreementStatus | null;
  readonly page: number;
}

/**
 * Reads `?role=&status=&page=` leniently: anything the API would refuse falls
 * back to "not filtered" and the first page. Codes are trimmed and
 * upper-cased, as the API does.
 */
export function parseMyVehicleAgreementQuery(
  params: ParamMap,
): MyVehicleAgreementPageQuery {
  const page = Number(params.get('page'));
  const role = params.get('role')?.trim().toUpperCase();
  const status = params.get('status')?.trim().toUpperCase();
  return {
    role: MY_VEHICLE_AGREEMENT_ROLES.find((r) => r === role) ?? null,
    status: VehicleAgreementStatuses.find((s) => s === status) ?? null,
    page: Number.isInteger(page) && page >= 1 && page <= MAX_PAGE ? page : 1,
  };
}

/** The list query as URL query parameters (defaults left out). */
export function myVehicleAgreementQueryParams(
  query: MyVehicleAgreementPageQuery,
): Record<string, string> {
  const params: Record<string, string> = {};
  if (query.role) {
    params['role'] = query.role;
  }
  if (query.status) {
    params['status'] = query.status;
  }
  if (query.page > 1) {
    params['page'] = String(query.page);
  }
  return params;
}

/**
 * Navigation state key of the "my agreements" list an agreement was opened
 * from (see `myVehicleAgreementQueryParams`): its page links back to it.
 */
export const MY_VEHICLE_AGREEMENT_QUERY_STATE = 'myVehicleAgreementQuery';

/**
 * Route data key of the agreement detail page: `'mine'` when it is opened
 * under "my agreements", which is then its way back (and its breadcrumb
 * trail), instead of the vehicle (that the reader may not be able to open).
 */
export const VEHICLE_AGREEMENT_LIST_DATA = 'agreementList';
