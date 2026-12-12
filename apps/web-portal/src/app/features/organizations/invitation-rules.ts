import { HttpErrorResponse } from '@angular/common/http';
import { ParamMap } from '@angular/router';
import {
  ApiErrorDescription,
  SessionUnavailableError,
} from '@freight-platform/api';
import {
  CreateInvitationRequest,
  InvitationRecipientType,
  InvitationStatus,
  InvitationStatuses,
  Organization,
  OrganizationInvitation,
  OrganizationPermissions,
  OrganizationRole,
  OrganizationRoles,
} from '@freight-platform/models';
import {
  acceptsChanges,
  canRevokeInvitation,
  grantableRoles,
  membershipAllows,
} from '@freight-platform/permissions';
import { normalizeEmail, normalizePhoneNumber } from './organization-fields';

/*
 * Invitation rules as `OrganizationInvitationsController` and its handlers
 * apply them (backend 3841616), so that no request is sent that the API is
 * known to refuse. Every decision reads the viewed organization's own
 * membership (decision B1), never role names; the API stays the authority.
 * INVITATION.READ and INVITATION.MANAGE are independent: neither implies the
 * other.
 */

/** The API's default page size (`PageRequest.DefaultPageSize`; at most 100). */
export const INVITATIONS_PAGE_SIZE = 20;
/** The API refuses pages above this (400 `Paging.Invalid`). */
const MAX_PAGE = 100_000;

/** ListInvitationsHandler: ORGANIZATIONS.INVITATION.READ, in any organization status. */
export function mayReadInvitations(organization: Organization | null): boolean {
  return (
    !!organization &&
    membershipAllows(
      organization.membership,
      OrganizationPermissions.InvitationRead,
    )
  );
}

/**
 * CreateInvitationHandler and RevokeInvitationHandler:
 * ORGANIZATIONS.INVITATION.MANAGE, and an ACTIVE organization (otherwise 422
 * `Organization.NotActive`).
 */
export function mayManageInvitations(
  organization: Organization | null,
): boolean {
  return (
    !!organization &&
    acceptsChanges(organization) &&
    membershipAllows(
      organization.membership,
      OrganizationPermissions.InvitationManage,
    )
  );
}

/**
 * The roles the viewer may put on a new invitation: those ranked strictly
 * below their own, never OWNER (403 `OrganizationRole.NotGrantable`), with
 * the ranks of `GET …/roles`; unknown codes grant nothing. Empty while the
 * roles are not loaded or invitations may not be managed.
 */
export function invitationRoleChoices(
  organization: Organization | null,
  roles: readonly OrganizationRole[] | null,
): readonly OrganizationRole[] {
  return organization && roles && mayManageInvitations(organization)
    ? grantableRoles(organization.membership.roles, roles)
    : [];
}

/**
 * Whether an invitation may be sent without choosing roles: the API then
 * gives it MEMBER, which must itself be grantable.
 */
export function defaultRoleAllowed(
  choices: readonly OrganizationRole[],
): boolean {
  return choices.some((role) => role.code === OrganizationRoles.Member);
}

/**
 * RevokeInvitationHandler: INVITATION.MANAGE in an ACTIVE organization, an
 * invitation still PENDING (and not past its expiry at `now`; otherwise 422
 * `Invitation.Expired` / `.AlreadyAccepted` / `.AlreadyRejected` /
 * `.Revoked`), and every role on it grantable by the viewer (403
 * `OrganizationRole.NotGrantable`).
 */
export function mayRevokeInvitation(
  organization: Organization | null,
  invitation: OrganizationInvitation,
  roles: readonly OrganizationRole[] | null,
  now = Date.now(),
): boolean {
  return (
    !!organization &&
    !!roles &&
    mayManageInvitations(organization) &&
    invitation.status === 'PENDING' &&
    !(Date.parse(invitation.expiresAt) <= now) &&
    canRevokeInvitation(organization.membership.roles, invitation.roles, roles)
  );
}

export interface InvitationListFilter {
  readonly page: number;
  /** `null`: every status. */
  readonly status: InvitationStatus | null;
}

/**
 * Reads `?status=&page=` leniently: anything invalid falls back to the
 * default, so the API is never sent a value it would refuse. The status is
 * trimmed and matched case-insensitively, as the API does.
 */
export function parseInvitationFilter(params: ParamMap): InvitationListFilter {
  const page = Number(params.get('page'));
  const status = params.get('status')?.trim().toUpperCase();
  return {
    page: Number.isInteger(page) && page >= 1 && page <= MAX_PAGE ? page : 1,
    status: InvitationStatuses.find((s) => s === status) ?? null,
  };
}

/** The recipient as the API will store it, or `null` when it would refuse it. */
export function normalizeRecipient(
  type: InvitationRecipientType,
  value: string,
): string | null {
  return type === 'EMAIL' ? normalizeEmail(value) : normalizePhoneNumber(value);
}

/**
 * The body of `POST …/invitations`: exactly one of e-mail and phone (the
 * other `null`), normalized as the API does; `roles` left out when none is
 * chosen, so the API applies its default (MEMBER). `null` when the recipient
 * would be refused.
 */
export function toInvitationRequest(
  type: InvitationRecipientType,
  value: string,
  roles: readonly string[],
): CreateInvitationRequest | null {
  const recipient = normalizeRecipient(type, value);
  if (!recipient) {
    return null;
  }
  return {
    email: type === 'EMAIL' ? recipient : null,
    phoneNumber: type === 'PHONE' ? recipient : null,
    ...(roles.length ? { roles: [...roles] } : {}),
  };
}

/**
 * Whether a failed create may still have created the invitation (and its
 * one-time token, which cannot be read again): the answer was lost (network)
 * or the server failed (5xx) mid-request. Such a failure is never resent by
 * itself. Definite outcomes: any 4xx, a request never sent
 * (`SessionUnavailableError`), and a failed token renewal after the create
 * was refused with a 401.
 */
export function invitationOutcomeUnknown(
  failure: ApiErrorDescription,
): boolean {
  if (failure.kind !== 'unavailable') {
    return false;
  }
  const cause = failure.cause;
  if (cause instanceof SessionUnavailableError) {
    return false;
  }
  if (cause instanceof HttpErrorResponse && cause.url) {
    const path = new URL(cause.url, 'http://origin').pathname;
    return path.endsWith('/invitations');
  }
  return true;
}
