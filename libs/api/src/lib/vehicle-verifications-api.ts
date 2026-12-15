import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  PagedResult,
  RejectVehicleAgreementRequest,
  VehicleAgreement,
  VehicleAgreementReview,
  VehicleVerificationQueueQuery,
} from '@freight-platform/models';
import { Observable } from 'rxjs';
import { API_CONFIG, apiUrl } from './api-config';
import { query, segment } from './http-params';

/**
 * Platform review of vehicle records (FreightPlatformBE
 * `VehicleVerificationsController`, `/api/platform/vehicle-verifications`).
 * Every call requires the global `PLATFORM_ADMIN` role, checked by the API
 * on each request; it also refuses a reviewer who created, or is party to,
 * the record (403 `Verification.SelfVerification`) of a verify or reject.
 */
@Injectable({ providedIn: 'root' })
export class VehicleVerificationsApi {
  private readonly http = inject(HttpClient);
  private readonly config = inject(API_CONFIG);

  /**
   * `GET …/operating-agreements`: the agreements pending verification across
   * vehicles, oldest submission first, with each vehicle's code and plate
   * and whether the signed-in reviewer may review it (`canReview`).
   */
  listPendingAgreements(
    filter: VehicleVerificationQueueQuery = {},
  ): Observable<PagedResult<VehicleAgreementReview>> {
    return this.http.get<PagedResult<VehicleAgreementReview>>(
      this.url('/operating-agreements'),
      {
        params: query({ page: filter.page, pageSize: filter.pageSize }),
      },
    );
  }

  /**
   * `GET …/vehicles/{vehicleId}/operating-agreements/{agreementId}`: one
   * agreement for review, in the queue entry's shape, whatever its status now
   * (also to confirm the outcome of a verify or reject). Needs no relation to
   * the vehicle or the agreement; `canReview` as in the queue. 404
   * `Vehicle.NotFound` for an unknown
   * vehicle, 404 `Agreement.NotFound` for an agreement not on that vehicle.
   */
  getAgreement(
    vehicleId: string,
    agreementId: string,
  ): Observable<VehicleAgreementReview> {
    return this.http.get<VehicleAgreementReview>(
      this.agreementUrl(vehicleId, agreementId),
    );
  }

  /**
   * `POST …/vehicles/{vehicleId}/operating-agreements/{agreementId}/verify`:
   * activates a pending agreement; 200 with it (`ACTIVE`). No body. Never
   * repeat it automatically when the outcome is unknown.
   */
  verifyAgreement(
    vehicleId: string,
    agreementId: string,
  ): Observable<VehicleAgreement> {
    return this.http.post<VehicleAgreement>(
      `${this.agreementUrl(vehicleId, agreementId)}/verify`,
      null,
    );
  }

  /**
   * `POST …/vehicles/{vehicleId}/operating-agreements/{agreementId}/reject`:
   * rejects a pending agreement with a required reason; 200 with it
   * (`REJECTED`). Never repeat it automatically when the outcome is unknown.
   */
  rejectAgreement(
    vehicleId: string,
    agreementId: string,
    request: RejectVehicleAgreementRequest,
  ): Observable<VehicleAgreement> {
    return this.http.post<VehicleAgreement>(
      `${this.agreementUrl(vehicleId, agreementId)}/reject`,
      request,
    );
  }

  private agreementUrl(vehicleId: string, agreementId: string): string {
    return this.url(
      `/vehicles/${segment(vehicleId)}/operating-agreements/${segment(agreementId)}`,
    );
  }

  private url(path: string): string {
    return apiUrl(this.config, `/api/platform/vehicle-verifications${path}`);
  }
}
