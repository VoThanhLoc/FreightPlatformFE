// Test fixtures for @freight-platform/models (import from
// `@freight-platform/models/testing` in specs only). Shapes follow the real
// FreightPlatformBE DTOs: BrowserAuthResponse, UserDto, OrganizationDto, PagedResult,
// VehicleDto, VehicleSummaryDto, VehicleMasterDataDto, OwnershipDto, AgreementDto.
import { AuthTokens, UserAccount } from './lib/identity';
import {
  Organization,
  OrganizationAddress,
  OrganizationDocument,
  OrganizationInvitation,
  OrganizationMember,
  OrganizationMembership,
  OrganizationRole,
  PagedResult,
} from './lib/organizations';
import {
  Vehicle,
  VehicleAgreement,
  VehicleMasterData,
  VehicleOwnership,
  VehiclePermissions,
  VehicleSummary,
} from './lib/vehicles';

/** Unsigned JWT with the given `iat`/`exp` (seconds). Only its shape matters to the client. */
export function aJwt(
  claims: { iat?: number; exp?: number; sub?: string } = {},
  marker = 'access',
): string {
  const iat = claims.iat ?? 1_800_000_000;
  const payload = {
    sub: claims.sub ?? '0193a8c0-0000-7000-8000-0000000000a1',
    sid: '0193a8c0-0000-7000-8000-0000000000b1',
    jti: marker,
    iat,
    nbf: iat,
    exp: claims.exp ?? iat + 15 * 60,
    iss: 'FreightPlatform',
    aud: 'FreightPlatform.Clients',
  };
  const encode = (value: object) =>
    btoa(JSON.stringify(value))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(payload)}.signature`;
}

export function aUser(overrides: Partial<UserAccount> = {}): UserAccount {
  return {
    id: '0193a8c0-0000-7000-8000-0000000000a1',
    email: 'dispatcher@example.test',
    emailVerified: false,
    phoneNumber: null,
    phoneVerified: false,
    status: 'Active',
    fullName: 'Nguyen Van A',
    avatarUrl: null,
    createdAt: '2026-12-01T08:00:00+00:00',
    lastLoginAt: '2026-12-10T08:00:00+00:00',
    roles: [],
    permissions: [],
    ...overrides,
  };
}

export function aPlatformAdmin(
  overrides: Partial<UserAccount> = {},
): UserAccount {
  return aUser({
    id: '0193a8c0-0000-7000-8000-0000000000a2',
    email: 'admin@example.test',
    fullName: 'Platform Operator',
    roles: ['PLATFORM_ADMIN'],
    permissions: ['IDENTITY.USER.READ'],
    ...overrides,
  });
}

let tokenCounter = 0;

/** Browser-mode `BrowserAuthResponse` (no refresh token) with a fresh, distinct access token. */
export function someTokens(
  user: UserAccount = aUser(),
  overrides: Partial<AuthTokens> = {},
): AuthTokens {
  tokenCounter++;
  return {
    tokenType: 'Bearer',
    accessToken: aJwt({}, `access-${tokenCounter}`),
    accessTokenExpiresAt: '2027-01-15T08:15:00+00:00',
    refreshTokenExpiresAt: '2027-01-22T08:00:00+00:00',
    sessionId: '0193a8c0-0000-7000-8000-0000000000b1',
    user,
    ...overrides,
  };
}

export function anOrganization(
  overrides: Partial<Organization> = {},
): Organization {
  return {
    id: '0193a8c0-0000-7000-8000-0000000000c1',
    organizationCode: 'ACME-LOGISTICS',
    organizationName: 'Acme Logistics',
    organizationType: 'TRANSPORT_COMPANY',
    taxCode: null,
    email: null,
    phoneNumber: null,
    status: 'ACTIVE',
    createdAt: '2026-12-01T08:00:00+00:00',
    updatedAt: '2026-12-01T08:00:00+00:00',
    membership: {
      memberId: '0193a8c0-0000-7000-8000-0000000000d1',
      roles: ['DISPATCHER'],
      permissions: [
        'ORGANIZATIONS.ADDRESS.READ',
        'ORGANIZATIONS.MEMBER.READ',
        'ORGANIZATIONS.ORGANIZATION.READ',
      ],
    },
    ...overrides,
  };
}

export function aPage<T>(
  items: readonly T[],
  page = 1,
  pageSize = 100,
  totalCount = items.length,
): PagedResult<T> {
  return {
    items,
    page,
    pageSize,
    totalCount,
    totalPages: totalCount === 0 ? 0 : Math.ceil(totalCount / pageSize),
  };
}

// ---- Organization roles: the backend's real default roles -------------------
// `GET /api/organizations/{id}/roles` as FreightPlatformBE returns it: codes,
// names and descriptions from `OrganizationRole.CreateDefault`, ranks and
// permission sets from `OrganizationRolePolicy.Ranks` / `.Matrix`, ordered by
// rank (descending) then code, permissions sorted ordinally.

const P = {
  OrgRead: 'ORGANIZATIONS.ORGANIZATION.READ',
  OrgUpdate: 'ORGANIZATIONS.ORGANIZATION.UPDATE',
  MemberRead: 'ORGANIZATIONS.MEMBER.READ',
  MemberManage: 'ORGANIZATIONS.MEMBER.MANAGE',
  RoleAssign: 'ORGANIZATIONS.ROLE.ASSIGN',
  Ownership: 'ORGANIZATIONS.OWNERSHIP.TRANSFER',
  InvRead: 'ORGANIZATIONS.INVITATION.READ',
  InvManage: 'ORGANIZATIONS.INVITATION.MANAGE',
  DocRead: 'ORGANIZATIONS.DOCUMENT.READ',
  DocManage: 'ORGANIZATIONS.DOCUMENT.MANAGE',
  AddrRead: 'ORGANIZATIONS.ADDRESS.READ',
  AddrManage: 'ORGANIZATIONS.ADDRESS.MANAGE',
} as const;

const ROLE_DEFINITIONS: readonly (readonly [
  code: string,
  name: string,
  description: string,
  rank: number,
  permissions: readonly string[],
])[] = [
  [
    'OWNER',
    'Owner',
    'Full control of the organization. Transferred only by an explicit ownership transfer.',
    100,
    [
      P.OrgRead,
      P.OrgUpdate,
      P.MemberRead,
      P.MemberManage,
      P.RoleAssign,
      P.Ownership,
      P.InvRead,
      P.InvManage,
      P.DocRead,
      P.DocManage,
      P.AddrRead,
      P.AddrManage,
    ],
  ],
  [
    'ADMIN',
    'Administrator',
    'Manages the organization profile, members, roles, invitations, documents and addresses.',
    80,
    [
      P.OrgRead,
      P.OrgUpdate,
      P.MemberRead,
      P.MemberManage,
      P.RoleAssign,
      P.InvRead,
      P.InvManage,
      P.DocRead,
      P.DocManage,
      P.AddrRead,
      P.AddrManage,
    ],
  ],
  [
    'MANAGER',
    'Manager',
    'Invites members and manages addresses; reads members, invitations and documents.',
    60,
    [
      P.OrgRead,
      P.MemberRead,
      P.InvRead,
      P.InvManage,
      P.DocRead,
      P.AddrRead,
      P.AddrManage,
    ],
  ],
  [
    'ACCOUNTANT',
    'Accountant',
    'Handles the commercial side; reads documents.',
    40,
    [P.OrgRead, P.DocRead, P.AddrRead],
  ],
  [
    'DISPATCHER',
    'Dispatcher',
    'Plans transport work; reads members and addresses.',
    40,
    [P.OrgRead, P.MemberRead, P.AddrRead],
  ],
  [
    'DRIVER',
    'Driver',
    'Drives for the organization.',
    20,
    [P.OrgRead, P.AddrRead],
  ],
  [
    'MEMBER',
    'Member',
    'Basic membership with read access to the organization profile.',
    20,
    [P.OrgRead, P.AddrRead],
  ],
];

/** The seven default roles exactly as the roles endpoint returns them. */
export function theDefaultOrganizationRoles(): readonly OrganizationRole[] {
  return ROLE_DEFINITIONS.map(
    ([code, name, description, rank, permissions], index) => ({
      id: `0193a8c0-0000-7000-8000-0000000003${index.toString().padStart(2, '0')}`,
      code,
      name,
      description,
      isSystemRole: true,
      rank,
      permissions: [...permissions].sort(),
    }),
  );
}

/**
 * `OrganizationMembershipDto` of a member holding `roleCodes`, computed like
 * the backend: roles highest rank first, permissions the sorted union.
 */
export function aMembership(
  roleCodes: readonly string[],
  memberId = '0193a8c0-0000-7000-8000-0000000000d1',
): OrganizationMembership {
  const held = theDefaultOrganizationRoles().filter((role) =>
    roleCodes.includes(role.code),
  );
  return {
    memberId,
    roles: held.map((role) => role.code),
    permissions: [...new Set(held.flatMap((role) => role.permissions))].sort(),
  };
}

export function aMember(
  overrides: Partial<OrganizationMember> = {},
): OrganizationMember {
  return {
    id: '0193a8c0-0000-7000-8000-0000000000d2',
    organizationId: '0193a8c0-0000-7000-8000-0000000000c1',
    userId: '0193a8c0-0000-7000-8000-0000000000a3',
    fullName: 'Tran Thi B',
    status: 'ACTIVE',
    roles: ['MEMBER'],
    joinedAt: '2026-12-02T08:00:00+00:00',
    suspendedAt: null,
    leftAt: null,
    updatedAt: '2026-12-02T08:00:00+00:00',
    ...overrides,
  };
}

export function anInvitation(
  overrides: Partial<OrganizationInvitation> = {},
): OrganizationInvitation {
  return {
    id: '0193a8c0-0000-7000-8000-0000000000f1',
    organizationId: '0193a8c0-0000-7000-8000-0000000000c1',
    recipientType: 'EMAIL',
    recipient: 'invitee@example.test',
    roles: ['MEMBER'],
    status: 'PENDING',
    expiresAt: '2026-12-09T08:00:00+00:00',
    invitedByUserId: '0193a8c0-0000-7000-8000-0000000000a1',
    createdAt: '2026-12-02T08:00:00+00:00',
    respondedAt: null,
    respondedByUserId: null,
    revokedByUserId: null,
    ...overrides,
  };
}

export function anAddress(
  overrides: Partial<OrganizationAddress> = {},
): OrganizationAddress {
  return {
    id: '0193a8c0-0000-7000-8000-000000000101',
    organizationId: '0193a8c0-0000-7000-8000-0000000000c1',
    addressType: 'REGISTERED',
    label: null,
    addressLine1: '1 Nguyen Hue',
    addressLine2: null,
    ward: 'Ben Nghe',
    district: 'District 1',
    city: 'Ho Chi Minh City',
    postalCode: null,
    countryCode: 'VN',
    contactName: null,
    contactPhone: null,
    latitude: 10.774,
    longitude: 106.704,
    createdAt: '2026-12-02T08:00:00+00:00',
    updatedAt: '2026-12-02T08:00:00+00:00',
    ...overrides,
  };
}

export function aDocument(
  overrides: Partial<OrganizationDocument> = {},
): OrganizationDocument {
  return {
    id: '0193a8c0-0000-7000-8000-000000000201',
    organizationId: '0193a8c0-0000-7000-8000-0000000000c1',
    documentType: 'BUSINESS_REGISTRATION',
    originalFileName: 'registration.pdf',
    contentType: 'application/pdf',
    fileSize: 204800,
    status: 'PENDING_UPLOAD',
    uploadedByUserId: '0193a8c0-0000-7000-8000-0000000000a1',
    uploadedAt: null,
    verifiedAt: null,
    verifiedByUserId: null,
    rejectionReason: null,
    createdAt: '2026-12-02T08:00:00+00:00',
    updatedAt: '2026-12-02T08:00:00+00:00',
    ...overrides,
  };
}

/** Every vehicle permission: an active managing party with OWNER-level rights. */
export const MANAGER_VEHICLE_PERMISSIONS: readonly string[] = [
  VehiclePermissions.VehicleRead,
  VehiclePermissions.VehicleManage,
  VehiclePermissions.DocumentRead,
  VehiclePermissions.OwnershipManage,
  VehiclePermissions.AgreementRead,
  VehiclePermissions.AgreementManage,
];
/** The read permissions: an operating party, or a managing party that is not active. */
export const READ_VEHICLE_PERMISSIONS: readonly string[] = [
  VehiclePermissions.VehicleRead,
  VehiclePermissions.DocumentRead,
  VehiclePermissions.AgreementRead,
];

export function aVehicle(overrides: Partial<Vehicle> = {}): Vehicle {
  return {
    id: '0193a8c0-0000-7000-8000-0000000000f1',
    vehicleCode: 'VH-000001',
    licensePlate: '51C12345',
    vehicleType: 'TRUCK',
    bodyType: 'BOX',
    manufacturer: null,
    model: null,
    manufactureYear: null,
    color: null,
    designGrossWeight: 15000,
    payloadCapacity: 8000,
    length: 9.5,
    width: 2.45,
    height: 3.2,
    volume: null,
    hasTrailer: false,
    trailerType: null,
    trailerGrossWeight: null,
    transmissionType: null,
    specialVehicleType: null,
    status: 'ACTIVE',
    ownershipStatus: 'PENDING_VERIFICATION',
    relation: 'MANAGER',
    // What the API lists for the user's own vehicle (an active managing party).
    permissions: MANAGER_VEHICLE_PERMISSIONS,
    createdAt: '2026-12-01T08:00:00+00:00',
    updatedAt: '2026-12-01T08:00:00+00:00',
    ...overrides,
  };
}

export function aVehicleSummary(
  overrides: Partial<VehicleSummary> = {},
): VehicleSummary {
  return {
    id: '0193a8c0-0000-7000-8000-0000000000f1',
    vehicleCode: 'VH-000001',
    licensePlate: '51C12345',
    vehicleType: 'TRUCK',
    bodyType: 'BOX',
    status: 'ACTIVE',
    relation: 'MANAGER',
    updatedAt: '2026-12-01T08:00:00+00:00',
    ...overrides,
  };
}

/** A small master data set for tests only; the app always reads it from the API. */
export function someVehicleMasterData(): VehicleMasterData {
  return {
    vehicleTypes: [
      {
        code: 'TRUCK',
        name: 'Xe tải',
        isActive: true,
        requiresBodyType: true,
        supportsTrailer: true,
        compatibleBodyTypes: ['BOX', 'FLATBED'],
      },
      {
        code: 'TRACTOR',
        name: 'Đầu kéo',
        isActive: true,
        requiresBodyType: false,
        supportsTrailer: true,
        compatibleBodyTypes: [],
      },
    ],
    bodyTypes: [
      { code: 'BOX', name: 'Thùng kín', isActive: true },
      { code: 'FLATBED', name: 'Thùng lửng', isActive: false },
    ],
  };
}

/** An `OwnershipDto`: by default the registration claim of a user, pending verification. */
export function aVehicleOwnership(
  overrides: Partial<VehicleOwnership> = {},
): VehicleOwnership {
  return {
    id: '0193a8c0-0000-7000-8000-0000000000b1',
    vehicleId: '0193a8c0-0000-7000-8000-0000000000f1',
    ownerType: 'USER',
    ownerUserId: '0193a8c0-0000-7000-8000-0000000000a1',
    ownerOrganizationId: null,
    claimType: 'REGISTRATION',
    ownershipStartDate: '2026-12-01',
    ownershipEndDate: null,
    status: 'PENDING_VERIFICATION',
    supportingDocumentId: null,
    requestedByUserId: '0193a8c0-0000-7000-8000-0000000000a1',
    verifiedAt: null,
    verifiedByUserId: null,
    rejectionReason: null,
    createdAt: '2026-12-01T08:00:00+00:00',
    updatedAt: '2026-12-01T08:00:00+00:00',
    ...overrides,
  };
}

/**
 * An `AgreementDto` as `GET /api/vehicles/{id}/operating-agreements` returns
 * it: by default a user owner's draft LEASE to an organization operator,
 * open-ended, never submitted, without a document. `vehicleCode` and
 * `licensePlate` are null here; the cross-vehicle listing sets them.
 */
export function aVehicleAgreement(
  overrides: Partial<VehicleAgreement> = {},
): VehicleAgreement {
  return {
    id: '0193a8c0-0000-7000-8000-0000000000e1',
    vehicleId: '0193a8c0-0000-7000-8000-0000000000f1',
    ownerType: 'USER',
    ownerUserId: '0193a8c0-0000-7000-8000-0000000000a1',
    ownerOrganizationId: null,
    operatorType: 'ORGANIZATION',
    operatorUserId: null,
    operatorOrganizationId: '0193a8c0-0000-7000-8000-0000000000c1',
    agreementType: 'LEASE',
    exclusiveRights: true,
    startDate: '2026-12-15',
    endDate: null,
    status: 'DRAFT',
    agreementDocumentId: null,
    submittedAt: null,
    verifiedAt: null,
    verifiedByUserId: null,
    rejectionReason: null,
    terminatedAt: null,
    terminationReason: null,
    createdAt: '2026-12-10T08:00:00+00:00',
    updatedAt: '2026-12-10T08:00:00+00:00',
    vehicleCode: null,
    licensePlate: null,
    canTerminate: false,
    ...overrides,
  };
}
