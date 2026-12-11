// Organizations contracts of the FreightPlatform Web API (`/api/organizations`,
// `/api/organization-invitations`).
// Source of truth: FreightPlatformBE Organizations.Application (OrganizationDtos.cs,
// MemberDtos.cs, InvitationDtos.cs, AddressDtos.cs, DocumentDtos.cs, PagedResult.cs,
// OrganizationErrors.cs), Organizations.Domain (roles, permissions, enums and the
// ValidationFailure codes of its factories) and Freight.Api/Controllers/Organizations
// (OrganizationRequests.cs).
//
// Enum values are UPPER_SNAKE_CASE codes (`EnumCode.ToCode`). Ids are GUID strings,
// timestamps ISO-8601 strings (`DateTimeOffset`), decimals and `long`s numbers.

/** `OrganizationType` codes. */
export const OrganizationTypes = [
  'SHIPPER',
  'TRANSPORT_COMPANY',
  'WAREHOUSE_OPERATOR',
  'OTHER',
] as const;
export type OrganizationType = (typeof OrganizationTypes)[number];

/** `OrganizationStatus` codes. Only `ACTIVE` organizations accept changes (422 otherwise). */
export const OrganizationStatuses = ['ACTIVE', 'SUSPENDED', 'CLOSED'] as const;
export type OrganizationStatus = (typeof OrganizationStatuses)[number];

/** `OrganizationMemberStatus` codes. */
export const OrganizationMemberStatuses = [
  'ACTIVE',
  'SUSPENDED',
  'REMOVED',
] as const;
export type OrganizationMemberStatus =
  (typeof OrganizationMemberStatuses)[number];

/** `InvitationStatus` codes. Every status except `PENDING` is final. */
export const InvitationStatuses = [
  'PENDING',
  'ACCEPTED',
  'REJECTED',
  'REVOKED',
  'EXPIRED',
] as const;
export type InvitationStatus = (typeof InvitationStatuses)[number];

/** `InvitationRecipientType` codes. */
export type InvitationRecipientType = 'EMAIL' | 'PHONE';

/** `DocumentType` codes. */
export const DocumentTypes = [
  'BUSINESS_REGISTRATION',
  'TAX_REGISTRATION',
  'TRANSPORT_LICENSE',
  'INSURANCE_CERTIFICATE',
  'OTHER',
] as const;
export type DocumentType = (typeof DocumentTypes)[number];

/** `DocumentStatus` codes. No upload exists yet: registered documents stay `PENDING_UPLOAD`. */
export const DocumentStatuses = [
  'PENDING_UPLOAD',
  'UPLOADED',
  'VERIFIED',
  'REJECTED',
  'ARCHIVED',
] as const;
export type DocumentStatus = (typeof DocumentStatuses)[number];

/** `AddressType` codes. At most one `REGISTERED` address per organization. */
export const AddressTypes = [
  'REGISTERED',
  'OFFICE',
  'WAREHOUSE',
  'OTHER',
] as const;
export type AddressType = (typeof AddressTypes)[number];

/** `OrganizationMembershipDto`: the caller's membership, roles and resulting permissions. */
export interface OrganizationMembership {
  readonly memberId: string;
  /** Role codes, highest rank first. */
  readonly roles: readonly string[];
  /** Union of the roles' permissions (sorted). */
  readonly permissions: readonly string[];
}

/** `OrganizationDto`: the profile plus the **caller's** membership in it. */
export interface Organization {
  readonly id: string;
  readonly organizationCode: string;
  readonly organizationName: string;
  readonly organizationType: OrganizationType;
  readonly taxCode: string | null;
  readonly email: string | null;
  readonly phoneNumber: string | null;
  readonly status: OrganizationStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly membership: OrganizationMembership;
}

/** `CreateOrganizationRequest` (`POST /api/organizations`). The caller becomes OWNER. */
export interface CreateOrganizationRequest {
  readonly organizationCode: string;
  readonly organizationName: string;
  readonly organizationType: OrganizationType;
  readonly taxCode?: string | null;
  readonly email?: string | null;
  readonly phoneNumber?: string | null;
}

/**
 * `UpdateOrganizationRequest` (`PUT /api/organizations/{id}`, OWNER or ADMIN).
 * Replaces the whole profile: omitted optional fields are cleared. The code
 * cannot change; the type can.
 */
export interface UpdateOrganizationRequest {
  readonly organizationName: string;
  readonly organizationType: OrganizationType;
  readonly taxCode?: string | null;
  readonly email?: string | null;
  readonly phoneNumber?: string | null;
}

/** `OrganizationRoleDto` (`GET /api/organizations/{id}/roles`, highest rank first). */
export interface OrganizationRole {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly description: string;
  readonly isSystemRole: boolean;
  /** Rank used by the backend's granting and member-management rules. */
  readonly rank: number;
  readonly permissions: readonly string[];
}

/** `OrganizationMemberDto`. Only the full name is exposed: no e-mail or phone. */
export interface OrganizationMember {
  readonly id: string;
  readonly organizationId: string;
  readonly userId: string;
  readonly fullName: string | null;
  readonly status: OrganizationMemberStatus;
  /** Role codes, highest rank first. */
  readonly roles: readonly string[];
  readonly joinedAt: string;
  readonly suspendedAt: string | null;
  readonly leftAt: string | null;
  readonly updatedAt: string;
}

/** Query of `GET /api/organizations/{id}/members` (default: current, i.e. not removed, members). */
export interface MemberListQuery {
  readonly status?: OrganizationMemberStatus;
  readonly role?: string;
  readonly page?: number;
  readonly pageSize?: number;
}

/** `OrganizationInvitationDto`. Never contains the token or its hash. */
export interface OrganizationInvitation {
  readonly id: string;
  readonly organizationId: string;
  readonly recipientType: InvitationRecipientType;
  /** The normalized e-mail address or E.164 phone number. */
  readonly recipient: string;
  readonly roles: readonly string[];
  /** Overdue pending invitations are reported as `EXPIRED`. */
  readonly status: InvitationStatus;
  readonly expiresAt: string;
  readonly invitedByUserId: string;
  readonly createdAt: string;
  readonly respondedAt: string | null;
  readonly respondedByUserId: string | null;
  readonly revokedByUserId: string | null;
}

/** `CreateInvitationRequest`: exactly one of e-mail or phone; roles default to MEMBER. */
export interface CreateInvitationRequest {
  readonly email?: string | null;
  readonly phoneNumber?: string | null;
  readonly roles?: readonly string[];
}

/**
 * `CreatedInvitationDto`. `token` is a secret returned **once** (response sent
 * with `Cache-Control: no-store`); nothing is delivered (`NOT_SENT`).
 * Keep it in component memory only: never store, log or route it.
 */
export interface CreatedInvitation {
  readonly invitation: OrganizationInvitation;
  readonly token: string;
  readonly delivery: 'NOT_SENT';
}

/** `InvitationAcceptedDto`: the membership created by accepting an invitation. */
export interface InvitationAccepted {
  readonly organizationId: string;
  readonly organizationName: string;
  readonly memberId: string;
  readonly roles: readonly string[];
}

/** `OrganizationAddressDto`. */
export interface OrganizationAddress {
  readonly id: string;
  readonly organizationId: string;
  readonly addressType: AddressType;
  readonly label: string | null;
  readonly addressLine1: string;
  readonly addressLine2: string | null;
  readonly ward: string | null;
  readonly district: string | null;
  readonly city: string;
  readonly postalCode: string | null;
  /** ISO 3166-1 alpha-2. */
  readonly countryCode: string;
  readonly contactName: string | null;
  readonly contactPhone: string | null;
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** `AddressRequest` (add and update). Latitude and longitude go together. */
export interface AddressRequest {
  readonly addressType: AddressType;
  readonly label?: string | null;
  readonly addressLine1: string;
  readonly addressLine2?: string | null;
  readonly ward?: string | null;
  readonly district?: string | null;
  readonly city: string;
  readonly postalCode?: string | null;
  readonly countryCode: string;
  readonly contactName?: string | null;
  readonly contactPhone?: string | null;
  readonly latitude?: number | null;
  readonly longitude?: number | null;
}

/** `OrganizationDocumentDto`: metadata only (no file storage yet). */
export interface OrganizationDocument {
  readonly id: string;
  readonly organizationId: string;
  readonly documentType: DocumentType;
  readonly originalFileName: string;
  readonly contentType: string;
  readonly fileSize: number;
  readonly status: DocumentStatus;
  readonly uploadedByUserId: string;
  readonly uploadedAt: string | null;
  readonly verifiedAt: string | null;
  readonly verifiedByUserId: string | null;
  readonly rejectionReason: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** `RegisterDocumentRequest`: `application/pdf`, `image/jpeg` or `image/png`, 1 byte to 20 MB. */
export interface RegisterDocumentRequest {
  readonly documentType: DocumentType;
  readonly originalFileName: string;
  readonly contentType: string;
  readonly fileSize: number;
}

/** `PagedResult<T>` (page is 1-based; `pageSize` at most 100). */
export interface PagedResult<T> {
  readonly items: readonly T[];
  readonly page: number;
  readonly pageSize: number;
  readonly totalCount: number;
  readonly totalPages: number;
}

/** Organization-scoped role codes (`OrganizationRoleCodes`), in descending rank order. */
export const OrganizationRoles = {
  Owner: 'OWNER',
  Admin: 'ADMIN',
  Manager: 'MANAGER',
  Dispatcher: 'DISPATCHER',
  Accountant: 'ACCOUNTANT',
  Driver: 'DRIVER',
  Member: 'MEMBER',
} as const;

/** Organization-scoped permissions (`OrganizationPermissions`). */
export const OrganizationPermissions = {
  OrganizationRead: 'ORGANIZATIONS.ORGANIZATION.READ',
  OrganizationUpdate: 'ORGANIZATIONS.ORGANIZATION.UPDATE',
  MemberRead: 'ORGANIZATIONS.MEMBER.READ',
  MemberManage: 'ORGANIZATIONS.MEMBER.MANAGE',
  RoleAssign: 'ORGANIZATIONS.ROLE.ASSIGN',
  OwnershipTransfer: 'ORGANIZATIONS.OWNERSHIP.TRANSFER',
  InvitationRead: 'ORGANIZATIONS.INVITATION.READ',
  InvitationManage: 'ORGANIZATIONS.INVITATION.MANAGE',
  DocumentRead: 'ORGANIZATIONS.DOCUMENT.READ',
  DocumentManage: 'ORGANIZATIONS.DOCUMENT.MANAGE',
  AddressRead: 'ORGANIZATIONS.ADDRESS.READ',
  AddressManage: 'ORGANIZATIONS.ADDRESS.MANAGE',
} as const;

/**
 * Stable `errorCode` values of the Organizations endpoints
 * (`OrganizationErrors` and the domain's `ValidationFailure` / rule codes;
 * FreightPlatformBE docs/api/organizations.md "Error codes").
 * Branch on these, never on `detail`.
 */
export const OrganizationErrorCodes = {
  // 404
  NotFound: 'Organization.NotFound',
  MemberNotFound: 'OrganizationMember.NotFound',
  InvitationNotFound: 'Invitation.NotFound',
  DocumentNotFound: 'Document.NotFound',
  AddressNotFound: 'Address.NotFound',
  // 403
  Forbidden: 'Organization.Forbidden',
  RoleNotGrantable: 'OrganizationRole.NotGrantable',
  MemberNotManageable: 'OrganizationMember.NotManageable',
  InvitationRecipientMismatch: 'Invitation.RecipientMismatch',
  InvitationAccountInactive: 'Invitation.AccountInactive',
  // 409
  CodeAlreadyExists: 'Organization.CodeAlreadyExists',
  ConcurrentModification: 'Organization.ConcurrentModification',
  AlreadyMember: 'OrganizationMember.AlreadyMember',
  InvitationAlreadyPending: 'Invitation.AlreadyPending',
  RegisteredAddressExists: 'Address.RegisteredAddressExists',
  // 422
  NotActive: 'Organization.NotActive',
  LastOwner: 'Organization.LastOwner',
  NotOwner: 'Organization.NotOwner',
  TransferToSelf: 'Organization.TransferToSelf',
  TransferTargetNotActive: 'Organization.TransferTargetNotActive',
  CannotManageSelf: 'OrganizationMember.CannotManageSelf',
  MemberNotActive: 'OrganizationMember.NotActive',
  MemberNotSuspended: 'OrganizationMember.NotSuspended',
  MemberAlreadyRemoved: 'OrganizationMember.AlreadyRemoved',
  MemberRoleRequired: 'OrganizationMember.RoleRequired',
  OwnerRequiresTransfer: 'OrganizationRole.OwnerRequiresTransfer',
  InvitationExpired: 'Invitation.Expired',
  InvitationAlreadyAccepted: 'Invitation.AlreadyAccepted',
  InvitationAlreadyRejected: 'Invitation.AlreadyRejected',
  InvitationRevoked: 'Invitation.Revoked',
  DocumentAlreadyArchived: 'Document.AlreadyArchived',
  // 400
  CodeInvalid: 'Organization.CodeInvalid',
  TypeInvalid: 'Organization.TypeInvalid',
  NameInvalid: 'Organization.NameInvalid',
  TaxCodeInvalid: 'Organization.TaxCodeInvalid',
  EmailInvalid: 'Organization.EmailInvalid',
  PhoneNumberInvalid: 'Organization.PhoneNumberInvalid',
  RoleUnknown: 'OrganizationRole.Unknown',
  MemberStatusInvalid: 'OrganizationMember.StatusInvalid',
  InvitationRecipientRequired: 'Invitation.RecipientRequired',
  InvitationRecipientEmailInvalid: 'Invitation.RecipientEmailInvalid',
  InvitationRecipientPhoneInvalid: 'Invitation.RecipientPhoneInvalid',
  InvitationTokenRequired: 'Invitation.TokenRequired',
  InvitationStatusInvalid: 'Invitation.StatusInvalid',
  DocumentTypeInvalid: 'Document.TypeInvalid',
  DocumentStatusInvalid: 'Document.StatusInvalid',
  DocumentFileNameInvalid: 'Document.FileNameInvalid',
  DocumentContentTypeNotAllowed: 'Document.ContentTypeNotAllowed',
  DocumentFileSizeInvalid: 'Document.FileSizeInvalid',
  AddressTypeInvalid: 'Address.TypeInvalid',
  AddressLabelInvalid: 'Address.LabelInvalid',
  AddressLineInvalid: 'Address.LineInvalid',
  AddressWardInvalid: 'Address.WardInvalid',
  AddressDistrictInvalid: 'Address.DistrictInvalid',
  AddressCityInvalid: 'Address.CityInvalid',
  AddressPostalCodeInvalid: 'Address.PostalCodeInvalid',
  AddressCountryCodeInvalid: 'Address.CountryCodeInvalid',
  AddressContactNameInvalid: 'Address.ContactNameInvalid',
  AddressContactPhoneInvalid: 'Address.ContactPhoneInvalid',
  AddressCoordinatesIncomplete: 'Address.CoordinatesIncomplete',
  AddressCoordinatesOutOfRange: 'Address.CoordinatesOutOfRange',
  PagingInvalid: 'Paging.Invalid',
} as const;
