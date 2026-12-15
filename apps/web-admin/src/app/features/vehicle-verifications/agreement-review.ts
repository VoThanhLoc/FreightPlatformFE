import { HttpErrorResponse } from '@angular/common/http';
import {
  ApiErrorDescription,
  SessionUnavailableError,
} from '@freight-platform/api';
import {
  VEHICLE_AGREEMENT_REASON_MAX_LENGTH,
  VehicleAgreement,
  VehicleAgreementReview,
  VehicleAgreementErrorCodes,
  VehicleAgreementStatus,
  VehicleAgreementType,
  VehiclePartyType,
  VehicleVerificationErrorCodes,
} from '@freight-platform/models';
import { StatusSeverity } from '@freight-platform/ui';

/**
 * One agreement for review with its vehicle and the API's `canReview` for the
 * signed-in reviewer: a queue entry, or the review detail (the same shape, in
 * any status).
 */
export type PendingAgreement = VehicleAgreementReview;

// ---- Who may review -------------------------------------------------------------

/**
 * Whether verify and reject are offered for an agreement, from the API's
 * answer only (never from roles, parties or anything held here):
 * - `review`: pending verification, and `canReview` is exactly `true`;
 * - `not-pending`: any other status (whatever `canReview` says);
 * - `not-allowed`: pending, but `canReview` is `false` (this reviewer
 *   created the agreement or is, or belongs to, one of its parties);
 * - `unconfirmed`: pending, but `canReview` is missing or not a boolean: a
 *   response this app cannot trust, so nothing is offered.
 * The API checks everything again on verify and reject.
 */
export type AgreementReviewAccess =
  'review' | 'not-pending' | 'not-allowed' | 'unconfirmed';

export function agreementReviewAccess(
  entry: PendingAgreement,
): AgreementReviewAccess {
  if (entry.item.status !== 'PENDING_VERIFICATION') {
    return 'not-pending';
  }
  const canReview: unknown = entry.canReview;
  return canReview === true
    ? 'review'
    : canReview === false
      ? 'not-allowed'
      : 'unconfirmed';
}

/** Why a pending agreement is not offered for review, by access. */
export const REVIEW_ACCESS_MESSAGES: Readonly<
  Record<'not-allowed' | 'unconfirmed', string>
> = {
  'not-allowed':
    'You cannot review this agreement: you created it, or you (or an organization you belong to) are a party to it. Another administrator must review it.',
  unconfirmed:
    'Whether you may review this agreement could not be confirmed from the server’s answer, so it cannot be reviewed here. Reload the page; if this persists, report it.',
};

// ---- Labels -------------------------------------------------------------------

export const AGREEMENT_TYPE_LABELS: Readonly<
  Record<VehicleAgreementType, string>
> = {
  OWNER_OPERATED: 'Owner-operated',
  LEASE: 'Lease',
  AFFILIATION: 'Affiliation',
  SERVICE_CONTRACT: 'Service contract',
};

export const AGREEMENT_STATUS_LABELS: Readonly<
  Record<VehicleAgreementStatus, string>
> = {
  DRAFT: 'Draft',
  PENDING_VERIFICATION: 'Pending verification',
  ACTIVE: 'Active',
  EXPIRED: 'Expired',
  TERMINATED: 'Terminated',
  REJECTED: 'Rejected',
};

const AGREEMENT_STATUS_SEVERITIES: Readonly<
  Record<VehicleAgreementStatus, StatusSeverity>
> = {
  DRAFT: 'secondary',
  PENDING_VERIFICATION: 'info',
  ACTIVE: 'success',
  EXPIRED: 'warn',
  TERMINATED: 'secondary',
  REJECTED: 'danger',
};

export const PARTY_TYPE_LABELS: Readonly<Record<VehiclePartyType, string>> = {
  USER: 'Individual',
  ORGANIZATION: 'Organization',
};

/** A label, or the code itself when the API sends one this app does not know. */
export function labelOf(
  labels: Readonly<Record<string, string>>,
  code: string,
): string {
  return labels[code] ?? code;
}

export function agreementStatusSeverity(status: string): StatusSeverity {
  return (
    (AGREEMENT_STATUS_SEVERITIES as Record<string, StatusSeverity>)[status] ??
    'secondary'
  );
}

// Intl rather than DatePipe (its module would join the initial bundle).
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_FORMAT = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'medium',
  timeZone: 'UTC',
});
const DATE_TIME_FORMAT = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

/** A `DateOnly` (`yyyy-MM-dd`) as a calendar date, never shifted by time zone. */
export function formatDate(value: string): string {
  const match = DATE_ONLY.exec(value);
  if (!match) {
    return value;
  }
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
    ? DATE_FORMAT.format(date)
    : value;
}

/** A timestamp with its time; an unreadable one as it is. */
export function formatDateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : DATE_TIME_FORMAT.format(date);
}

export const OPEN_ENDED = 'Open-ended';

// ---- Fields ---------------------------------------------------------------------

/** One labelled value; `code`: an id, shown as code (the API returns no names). */
export interface ReviewField {
  readonly label: string;
  readonly value: string;
  readonly code?: boolean;
}

export interface ReviewSection {
  readonly id: string;
  readonly title: string;
  readonly fields: readonly ReviewField[];
}

function partyFields(
  type: VehiclePartyType,
  userId: string | null,
  organizationId: string | null,
): ReviewField[] {
  const fields: ReviewField[] = [
    { label: 'Type', value: labelOf(PARTY_TYPE_LABELS, type) },
  ];
  if (userId) {
    fields.push({ label: 'User ID', value: userId, code: true });
  }
  if (organizationId) {
    fields.push({
      label: 'Organization ID',
      value: organizationId,
      code: true,
    });
  }
  return fields;
}

/** The period of an agreement, e.g. "Mar 1, 2026 – Feb 28, 2027". */
export function agreementPeriod(agreement: VehicleAgreement): string {
  return `${formatDate(agreement.startDate)} – ${
    agreement.endDate ? formatDate(agreement.endDate) : OPEN_ENDED
  }`;
}

/**
 * Everything the review queue returns about one agreement, by section: the
 * vehicle (code and plate), the terms, both parties (by type and id: the API
 * returns no names) and the submission. Nothing else is read or made up.
 */
export function agreementReviewSections(
  entry: PendingAgreement,
): readonly ReviewSection[] {
  const a = entry.item;
  const terms: ReviewField[] = [
    {
      label: 'Agreement type',
      value: labelOf(AGREEMENT_TYPE_LABELS, a.agreementType),
    },
    { label: 'Exclusive rights', value: a.exclusiveRights ? 'Yes' : 'No' },
    { label: 'Start date', value: formatDate(a.startDate) },
    {
      label: 'End date',
      value: a.endDate ? formatDate(a.endDate) : OPEN_ENDED,
    },
    a.agreementDocumentId
      ? {
          label: 'Agreement document',
          value: a.agreementDocumentId,
          code: true,
        }
      : { label: 'Agreement document', value: 'None attached' },
  ];
  const submission: ReviewField[] = [
    { label: 'Created', value: formatDateTime(a.createdAt) },
  ];
  if (a.submittedAt) {
    submission.push({
      label: 'Submitted',
      value: formatDateTime(a.submittedAt),
    });
  }
  return [
    {
      id: 'vehicle',
      title: 'Vehicle',
      fields: [
        { label: 'Licence plate', value: entry.licensePlate },
        { label: 'Vehicle code', value: entry.vehicleCode, code: true },
      ],
    },
    { id: 'terms', title: 'Terms', fields: terms },
    {
      id: 'owner',
      title: 'Owner (grants the right)',
      fields: partyFields(a.ownerType, a.ownerUserId, a.ownerOrganizationId),
    },
    {
      id: 'operator',
      title: 'Operator (holds the right)',
      fields: partyFields(
        a.operatorType,
        a.operatorUserId,
        a.operatorOrganizationId,
      ),
    },
    { id: 'submission', title: 'Submission', fields: submission },
    ...(a.verifiedAt ? [reviewSection(a, a.verifiedAt)] : []),
  ];
}

/** The review's outcome, once the API answered it. */
function reviewSection(a: VehicleAgreement, at: string): ReviewSection {
  const rejected = a.status === 'REJECTED' || a.rejectionReason !== null;
  const fields: ReviewField[] = [
    {
      label: rejected ? 'Rejected' : 'Verified',
      value: formatDateTime(at),
    },
  ];
  if (a.rejectionReason) {
    fields.push({ label: 'Reason', value: a.rejectionReason });
  }
  return { id: 'review', title: 'Review', fields };
}

// ---- Errors ---------------------------------------------------------------------

/** What each `errorCode` of the review endpoints means for the administrator. */
export const AGREEMENT_REVIEW_ERROR_MESSAGES: Readonly<Record<string, string>> =
  {
    [VehicleVerificationErrorCodes.SelfVerification]:
      'You cannot review this agreement: you created it, or you (or an organization you belong to) are a party to it. Another administrator must review it.',
    [VehicleVerificationErrorCodes.ReasonRequired]:
      'Enter a reason of at most 500 characters.',
    'Vehicle.NotFound': 'The vehicle no longer exists.',
    [VehicleAgreementErrorCodes.NotFound]:
      'The agreement no longer exists on this vehicle.',
    'Vehicle.Decommissioned':
      'The vehicle has been decommissioned, so its agreements can no longer be reviewed.',
    [VehicleAgreementErrorCodes.NotPending]:
      'The agreement is no longer pending verification. It may already have been reviewed or terminated.',
    [VehicleAgreementErrorCodes.OwnerChanged]:
      'The vehicle’s verified owner is no longer the party that granted this agreement, so it cannot be verified. Reject it instead.',
    [VehicleAgreementErrorCodes.AlreadyEnded]:
      'The agreement’s end date has passed, so it cannot be verified. Reject it instead.',
    [VehicleAgreementErrorCodes.Conflict]:
      'An active agreement already grants incompatible operating rights for an overlapping period, so this one cannot be verified.',
    [VehicleAgreementErrorCodes.ReasonInvalid]:
      'The reason contains characters that are not allowed.',
    'Vehicle.ConcurrentModification':
      'The vehicle was changed by another request at the same time, so nothing was saved. The agreement has been read again; check it and try again.',
    [VehicleAgreementErrorCodes.PagingInvalid]:
      'The requested page of the queue is not valid.',
  };

const KIND_MESSAGES: Readonly<Record<string, string>> = {
  unauthenticated: 'Your session has ended. Sign in again.',
  validation: 'The request was not valid.',
  forbidden:
    'Your account is not allowed to review vehicle agreements. This requires the PLATFORM_ADMIN role.',
  'not-found': 'The agreement or its vehicle was not found.',
  conflict:
    'The data was changed by another request. Read it again and try again.',
  'business-rule': 'This cannot be done in the agreement’s current state.',
  unexpected: 'Something unexpected went wrong. Try again.',
};

/**
 * An English message for a failed review request (`describeApiError`'s own
 * texts are the portal's Vietnamese): the `errorCode`'s meaning when known,
 * else one per kind. Server texts (`detail`) are never shown.
 */
export function reviewErrorMessage(failure: ApiErrorDescription): string {
  const code = failure.error.errorCode;
  if (code && AGREEMENT_REVIEW_ERROR_MESSAGES[code]) {
    return AGREEMENT_REVIEW_ERROR_MESSAGES[code];
  }
  switch (failure.kind) {
    case 'rate-limited':
      return failure.error.retryAfterSeconds
        ? `Too many requests. Try again in ${failure.error.retryAfterSeconds} seconds.`
        : 'Too many requests. Try again in a moment.';
    case 'unavailable':
      return failure.error.status >= 500
        ? 'The server ran into a problem. Try again later.'
        : 'The server could not be reached. Check the connection and try again.';
    default:
      return KIND_MESSAGES[failure.kind] ?? KIND_MESSAGES['unexpected'];
  }
}

/** The reason field's own message (the API's limit, shown before sending too). */
export const REJECTION_REASON_MESSAGE = `Enter a reason of at most ${VEHICLE_AGREEMENT_REASON_MAX_LENGTH} characters.`;

/**
 * The reason as the API checks it: required, at most 500 characters as sent
 * (model validation) and once whitespace is collapsed (`ReasonRequired`).
 * Null when it may be sent.
 */
export function rejectionReasonError(reason: string): string | null {
  const collapsed = reason.trim().split(/\s+/).join(' ');
  return collapsed === '' ||
    reason.length > VEHICLE_AGREEMENT_REASON_MAX_LENGTH ||
    collapsed.length > VEHICLE_AGREEMENT_REASON_MAX_LENGTH
    ? REJECTION_REASON_MESSAGE
    : null;
}

/** The message for the reason field when the API refused the reason itself. */
export function refusedReasonError(
  failure: ApiErrorDescription,
): string | null {
  const code = failure.error.errorCode;
  if (code === VehicleAgreementErrorCodes.ReasonInvalid) {
    return AGREEMENT_REVIEW_ERROR_MESSAGES[code];
  }
  return (failure.kind === 'validation' && failure.fieldErrors['reason']) ||
    code === VehicleVerificationErrorCodes.ReasonRequired
    ? REJECTION_REASON_MESSAGE
    : null;
}

const REVIEW_PATH =
  /\/api\/platform\/vehicle-verifications\/vehicles\/[^/]+\/operating-agreements\/[^/]+\/(verify|reject)$/;

/**
 * Whether a failed verify or reject may still have been applied: no answer
 * (network) or a server error of the review request itself. Not when the
 * session could not be renewed before sending (it never left), nor for an
 * answered refusal. The same rule as the portal's agreement and ownership
 * changes.
 */
export function reviewOutcomeUnknown(failure: ApiErrorDescription): boolean {
  if (failure.kind !== 'unavailable') {
    return false;
  }
  const cause = failure.cause;
  if (cause instanceof SessionUnavailableError) {
    return false;
  }
  if (cause instanceof HttpErrorResponse && cause.url) {
    return REVIEW_PATH.test(new URL(cause.url, 'http://origin').pathname);
  }
  return true;
}

// ---- Reconciling an unanswered verify or reject --------------------------------

/** The status a verify or reject leaves a pending agreement in. */
export const REVIEW_RESULT_STATUS: Readonly<
  Record<'verify' | 'reject', VehicleAgreementStatus>
> = { verify: 'ACTIVE', reject: 'REJECTED' };

/**
 * What the agreement read again (review detail) says about a verify or reject
 * that got no answer:
 * - `done`: it has the status the action leaves, reviewed by this user, so
 *   the action was applied;
 * - `not-done`: still pending verification, so it was not;
 * - `other`: any other status, or reviewed by someone else: the action cannot
 *   be confirmed (never shown as a success).
 */
export function reviewOutcome(
  action: 'verify' | 'reject',
  agreement: VehicleAgreement,
  reviewerId: string | null,
): 'done' | 'not-done' | 'other' {
  if (agreement.status === 'PENDING_VERIFICATION') {
    return 'not-done';
  }
  return agreement.status === REVIEW_RESULT_STATUS[action] &&
    reviewerId !== null &&
    agreement.verifiedByUserId?.toLowerCase() === reviewerId.toLowerCase()
    ? 'done'
    : 'other';
}

/** The ids the API routes accept (`{id:guid}`); anything else is never sent. */
export const GUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
