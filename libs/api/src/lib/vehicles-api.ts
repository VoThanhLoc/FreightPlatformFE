import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  ChangeVehicleStatusRequest,
  ClaimVehicleOwnershipRequest,
  PagedResult,
  RegisterVehicleRequest,
  TransferVehicleOwnershipRequest,
  UpdateVehicleRequest,
  Vehicle,
  VehicleListQuery,
  VehicleMasterData,
  VehicleOwnership,
  VehicleOwnershipHistoryQuery,
  VehicleSummary,
} from '@freight-platform/models';
import { map, Observable } from 'rxjs';
import { API_CONFIG, apiUrl } from './api-config';
import { query, segment } from './http-params';

/**
 * Endpoints of the Vehicles module of FreightPlatformBE
 * (`VehicleTypesController`, `VehiclesController`).
 *
 * Every method returns a cold Observable: nothing is requested until it is
 * subscribed. The API decides access from the caller's relation to each
 * vehicle (404 `Vehicle.NotFound` without one, 403 `Vehicle.Forbidden`
 * without the permission); errors arrive as `HttpErrorResponse` (read them
 * with `toApiError` / `describeApiError`).
 */
@Injectable({ providedIn: 'root' })
export class VehiclesApi {
  private readonly http = inject(HttpClient);
  private readonly config = inject(API_CONFIG);

  /** `GET /api/vehicle-types`: vehicle and body types, inactive ones included. */
  masterData(): Observable<VehicleMasterData> {
    return this.http.get<VehicleMasterData>(this.url('/api/vehicle-types'));
  }

  /**
   * `GET /api/vehicles`: one page of the vehicles the caller manages or
   * operates, ordered by licence plate. Filters that are not set are left out,
   * so the API's defaults (every status, page 1 of 20) apply.
   */
  list(filter: VehicleListQuery = {}): Observable<PagedResult<VehicleSummary>> {
    return this.http.get<PagedResult<VehicleSummary>>(
      this.url('/api/vehicles'),
      {
        params: query({
          status: filter.status,
          licensePlate: filter.licensePlate,
          vehicleType: filter.vehicleType,
          bodyType: filter.bodyType,
          page: filter.page,
          pageSize: filter.pageSize,
        }),
      },
    );
  }

  /** `GET /api/vehicles/{vehicleId}`. */
  get(vehicleId: string): Observable<Vehicle> {
    return this.http
      .get<Vehicle>(this.url(`/api/vehicles/${segment(vehicleId)}`))
      .pipe(map(withPermissions));
  }

  /**
   * `POST /api/vehicles`: registers a vehicle with an ownership claim pending
   * platform verification; 201 with the new vehicle. Not idempotent: never
   * repeat it automatically when the outcome is unknown.
   */
  register(request: RegisterVehicleRequest): Observable<Vehicle> {
    return this.http
      .post<Vehicle>(this.url('/api/vehicles'), request)
      .pipe(map(withPermissions));
  }

  /**
   * `PUT /api/vehicles/{vehicleId}`: replaces the vehicle's technical
   * description; 200 with the vehicle and the caller's permissions as they are
   * now. The API keeps no version (last write wins) and writes an audit entry
   * for every success: never repeat it automatically when the outcome is
   * unknown.
   */
  update(
    vehicleId: string,
    request: UpdateVehicleRequest,
  ): Observable<Vehicle> {
    return this.http
      .put<Vehicle>(this.url(`/api/vehicles/${segment(vehicleId)}`), request)
      .pipe(map(withPermissions));
  }

  /**
   * `POST /api/vehicles/{vehicleId}/status`: moves the vehicle to another
   * status; 200 with the vehicle and the caller's permissions as they are now.
   * Writes an audit entry, and decommissioning also ends the vehicle's pending
   * ownership claim and open operating agreements: never repeat it
   * automatically when the outcome is unknown.
   */
  changeStatus(
    vehicleId: string,
    request: ChangeVehicleStatusRequest,
  ): Observable<Vehicle> {
    return this.http
      .post<Vehicle>(
        this.url(`/api/vehicles/${segment(vehicleId)}/status`),
        request,
      )
      .pipe(map(withPermissions));
  }

  /**
   * `GET /api/vehicles/{vehicleId}/ownerships`: the vehicle's ownership records
   * (claims, transfers and their outcomes), newest first. Only for the managing
   * party with `VEHICLES.VEHICLE.READ`: an operator gets 403
   * `Vehicle.Forbidden`, although it holds that code in `Vehicle.permissions`.
   */
  ownershipHistory(
    vehicleId: string,
    filter: VehicleOwnershipHistoryQuery = {},
  ): Observable<PagedResult<VehicleOwnership>> {
    return this.http.get<PagedResult<VehicleOwnership>>(
      this.ownershipsUrl(vehicleId),
      { params: query({ page: filter.page, pageSize: filter.pageSize }) },
    );
  }

  /**
   * `GET /api/vehicles/{vehicleId}/ownerships/current`: the verified ownership
   * (managing party or operator, `VEHICLES.VEHICLE.READ`). Without one the API
   * answers 404 `Ownership.NoVerifiedOwner`, passed on like every other
   * error; a pending claim is never returned here.
   */
  currentOwnership(vehicleId: string): Observable<VehicleOwnership> {
    return this.http.get<VehicleOwnership>(
      `${this.ownershipsUrl(vehicleId)}/current`,
    );
  }

  /**
   * `POST /api/vehicles/{vehicleId}/ownerships`: files the managing party's
   * ownership claim again while the vehicle has no verified owner and no
   * pending claim (`VEHICLES.OWNERSHIP.MANAGE`); 201 with the claim, pending
   * verification. Not idempotent: never repeat it automatically when the
   * outcome is unknown.
   */
  claimOwnership(
    vehicleId: string,
    request: ClaimVehicleOwnershipRequest,
  ): Observable<VehicleOwnership> {
    return this.http.post<VehicleOwnership>(
      this.ownershipsUrl(vehicleId),
      request,
    );
  }

  /**
   * `POST /api/vehicles/{vehicleId}/ownerships/transfers`: the verified owner
   * requests a transfer (`VEHICLES.OWNERSHIP.MANAGE`); 201 with the transfer,
   * pending verification. Not idempotent: never repeat it automatically when
   * the outcome is unknown.
   */
  transferOwnership(
    vehicleId: string,
    request: TransferVehicleOwnershipRequest,
  ): Observable<VehicleOwnership> {
    return this.http.post<VehicleOwnership>(
      `${this.ownershipsUrl(vehicleId)}/transfers`,
      request,
    );
  }

  /**
   * `POST /api/vehicles/{vehicleId}/ownerships/{ownershipId}/withdraw`
   * (no body): withdraws a pending claim or transfer
   * (`VEHICLES.OWNERSHIP.MANAGE`); 200 with the record, now `CANCELLED`.
   * A record that is no longer pending: 422 `Ownership.NotPending`.
   */
  withdrawOwnership(
    vehicleId: string,
    ownershipId: string,
  ): Observable<VehicleOwnership> {
    return this.http.post<VehicleOwnership>(
      `${this.ownershipsUrl(vehicleId)}/${segment(ownershipId)}/withdraw`,
      null,
    );
  }

  private ownershipsUrl(vehicleId: string): string {
    return this.url(`/api/vehicles/${segment(vehicleId)}/ownerships`);
  }

  private url(path: string): string {
    return apiUrl(this.config, path);
  }
}

/**
 * The vehicle with `permissions` as a list of strings: missing or malformed
 * (an API from before the permission contract) it is empty, so nothing is
 * granted by default.
 */
function withPermissions(vehicle: Vehicle): Vehicle {
  const listed: unknown = (vehicle as Partial<Vehicle>).permissions;
  return {
    ...vehicle,
    permissions: Array.isArray(listed)
      ? listed.filter((code): code is string => typeof code === 'string')
      : [],
  };
}
