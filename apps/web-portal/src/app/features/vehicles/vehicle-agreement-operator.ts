import {
  CreateVehicleAgreementRequest,
  OrganizationType,
  VehicleAgreementType,
  VehicleOwnership,
  VehiclePartyType,
} from '@freight-platform/models';
import { sameId } from '../organizations/organization-labels';

/*
 * The operator of an operating agreement, as the Create Agreement workflow
 * will need it. The rules are FreightPlatformBE's
 * (`Vehicle.CreateOperatingAgreement`, read in the working tree on top of
 * c0ef0dc): `OWNER_OPERATED` has the owner as operator and sends no operator
 * fields; every other type needs a user or an organization other than the
 * verified owner (otherwise 422 `Agreement.OperatorInvalid`). The API checks
 * all of it again: these helpers only keep the form from sending what it
 * would refuse.
 */

/** A user found by the user lookup and chosen as operator. */
export interface UserOperator {
  readonly type: 'USER';
  readonly userId: string;
  readonly fullName: string;
}

/** An organization found in the directory and chosen as operator. */
export interface OrganizationOperator {
  readonly type: 'ORGANIZATION';
  readonly organizationId: string;
  readonly organizationCode: string;
  readonly organizationName: string;
  readonly organizationType: OrganizationType;
}

/** The chosen operator: always from a lookup result, never a typed id. */
export type VehicleOperatorSelection = UserOperator | OrganizationOperator;

/** A party (owner or operator) by type and id only. */
export interface VehiclePartyRef {
  readonly type: VehiclePartyType;
  readonly id: string;
}

/** The verified owner of `ownership` (`/ownerships/current`), as a party. */
export function ownerPartyOf(
  ownership: Pick<
    VehicleOwnership,
    'ownerType' | 'ownerUserId' | 'ownerOrganizationId'
  > | null,
): VehiclePartyRef | null {
  if (!ownership) {
    return null;
  }
  const id =
    ownership.ownerType === 'USER'
      ? ownership.ownerUserId
      : ownership.ownerOrganizationId;
  return id ? { type: ownership.ownerType, id } : null;
}

/** The party of a selection. */
export function operatorPartyOf(
  selection: VehicleOperatorSelection,
): VehiclePartyRef {
  return selection.type === 'USER'
    ? { type: 'USER', id: selection.userId }
    : { type: 'ORGANIZATION', id: selection.organizationId };
}

/** Whether `candidate` is the owner: same type and the same id (any case). */
export function isOwnerParty(
  owner: VehiclePartyRef | null,
  candidate: VehiclePartyRef,
): boolean {
  return (
    owner !== null &&
    owner.type === candidate.type &&
    sameId(owner.id, candidate.id)
  );
}

/** Whether an agreement of this type names an operator (all but `OWNER_OPERATED`). */
export function agreementNeedsOperator(type: VehicleAgreementType): boolean {
  return type !== 'OWNER_OPERATED';
}

/**
 * Why the operator of an agreement of `type` cannot be sent, or `null`:
 * - `required`: none chosen for a type that needs one;
 * - `owner`: the owner chosen for a type other than `OWNER_OPERATED`.
 */
export type VehicleOperatorError = 'required' | 'owner';

export function vehicleOperatorError(
  type: VehicleAgreementType,
  selection: VehicleOperatorSelection | null,
  owner: VehiclePartyRef | null,
): VehicleOperatorError | null {
  if (!agreementNeedsOperator(type)) {
    return null;
  }
  if (!selection) {
    return 'required';
  }
  return isOwnerParty(owner, operatorPartyOf(selection)) ? 'owner' : null;
}

export const VEHICLE_OPERATOR_ERROR_MESSAGES: Readonly<
  Record<VehicleOperatorError, string>
> = {
  required: 'Vui lòng chọn bên khai thác.',
  owner:
    'Bên khai thác phải khác chủ sở hữu. Với chủ xe tự khai thác, hãy chọn loại hợp đồng “Chủ xe tự khai thác”.',
};

/** The fields of a create request besides its type and operator. */
export interface VehicleAgreementTerms {
  readonly startDate: string;
  readonly endDate?: string | null;
  readonly agreementDocumentId?: string | null;
}

/**
 * The create request of an agreement of `type` with `selection` as operator,
 * or `null` while {@link vehicleOperatorError} has an objection.
 * `OWNER_OPERATED` carries no operator keys at all, whatever is selected.
 */
export function toCreateVehicleAgreementRequest(
  type: VehicleAgreementType,
  terms: VehicleAgreementTerms,
  selection: VehicleOperatorSelection | null,
  owner: VehiclePartyRef | null,
): CreateVehicleAgreementRequest | null {
  const base = {
    startDate: terms.startDate,
    ...(terms.endDate ? { endDate: terms.endDate } : {}),
    ...(terms.agreementDocumentId
      ? { agreementDocumentId: terms.agreementDocumentId }
      : {}),
  };
  if (type === 'OWNER_OPERATED') {
    return { ...base, agreementType: type };
  }
  if (!selection || vehicleOperatorError(type, selection, owner)) {
    return null;
  }
  return selection.type === 'USER'
    ? {
        ...base,
        agreementType: type,
        operatorType: 'USER',
        operatorUserId: selection.userId,
      }
    : {
        ...base,
        agreementType: type,
        operatorType: 'ORGANIZATION',
        operatorOrganizationId: selection.organizationId,
      };
}
