import {
  InvitationRecipientType,
  InvitationStatus,
  OrganizationMemberStatus,
  OrganizationStatus,
  OrganizationType,
} from '@freight-platform/models';

/**
 * Vietnamese display text for the Organizations API codes. Display only: access
 * is never decided from these labels, only from `membership.permissions`.
 */
export const ORGANIZATION_TYPE_LABELS: Readonly<
  Record<OrganizationType, string>
> = {
  SHIPPER: 'Chủ hàng',
  TRANSPORT_COMPANY: 'Công ty vận tải',
  WAREHOUSE_OPERATOR: 'Đơn vị kho bãi',
  OTHER: 'Khác',
};

export const ORGANIZATION_STATUS_LABELS: Readonly<
  Record<OrganizationStatus, string>
> = {
  ACTIVE: 'Đang hoạt động',
  SUSPENDED: 'Tạm ngưng',
  CLOSED: 'Đã đóng',
};

/** Member statuses (`OrganizationMemberStatus`). */
export const MEMBER_STATUS_LABELS: Readonly<
  Record<OrganizationMemberStatus, string>
> = {
  ACTIVE: 'Đang hoạt động',
  SUSPENDED: 'Tạm ngưng',
  REMOVED: 'Đã rời tổ chức',
};

/** Invitation statuses (`InvitationStatus`); every one but PENDING is final. */
export const INVITATION_STATUS_LABELS: Readonly<
  Record<InvitationStatus, string>
> = {
  PENDING: 'Đang chờ',
  ACCEPTED: 'Đã chấp nhận',
  REJECTED: 'Đã từ chối',
  REVOKED: 'Đã thu hồi',
  EXPIRED: 'Đã hết hạn',
};

/** How an invitation's recipient is identified (`InvitationRecipientType`). */
export const INVITATION_RECIPIENT_TYPE_LABELS: Readonly<
  Record<InvitationRecipientType, string>
> = {
  EMAIL: 'E-mail',
  PHONE: 'Số điện thoại',
};

/** Names of the backend's default roles (`OrganizationRole.CreateDefault`). */
export const ORGANIZATION_ROLE_LABELS: Readonly<Record<string, string>> = {
  OWNER: 'Chủ sở hữu',
  ADMIN: 'Quản trị viên',
  MANAGER: 'Quản lý',
  DISPATCHER: 'Điều phối viên',
  ACCOUNTANT: 'Kế toán',
  DRIVER: 'Tài xế',
  MEMBER: 'Thành viên',
};

/**
 * What each organization permission lets the member do (the backend's
 * `OrganizationPermissions`), in the order shown on the profile.
 */
export const ORGANIZATION_PERMISSION_LABELS: Readonly<Record<string, string>> =
  {
    'ORGANIZATIONS.ORGANIZATION.READ': 'Xem thông tin tổ chức',
    'ORGANIZATIONS.ORGANIZATION.UPDATE': 'Cập nhật thông tin tổ chức',
    'ORGANIZATIONS.MEMBER.READ': 'Xem thành viên',
    'ORGANIZATIONS.MEMBER.MANAGE': 'Quản lý thành viên',
    'ORGANIZATIONS.ROLE.ASSIGN': 'Phân vai trò cho thành viên',
    'ORGANIZATIONS.OWNERSHIP.TRANSFER': 'Chuyển giao quyền sở hữu',
    'ORGANIZATIONS.INVITATION.READ': 'Xem lời mời',
    'ORGANIZATIONS.INVITATION.MANAGE': 'Gửi và thu hồi lời mời',
    'ORGANIZATIONS.DOCUMENT.READ': 'Xem tài liệu',
    'ORGANIZATIONS.DOCUMENT.MANAGE': 'Quản lý tài liệu',
    'ORGANIZATIONS.ADDRESS.READ': 'Xem địa chỉ',
    'ORGANIZATIONS.ADDRESS.MANAGE': 'Quản lý địa chỉ',
  };

/** A code the API added later is shown as-is rather than hidden. */
export function labelOf(
  labels: Readonly<Record<string, string>>,
  code: string,
): string {
  return labels[code] ?? code;
}

/** Shown when the API sends no name for a member (`fullName` null or blank). */
export const UNKNOWN_MEMBER_NAME = 'Người dùng không xác định';

/** A member's name as sent, trimmed; `null` when there is none. */
export function memberNameOf(member: { readonly fullName: string | null }) {
  return member.fullName?.trim() || null;
}

// Intl rather than DatePipe (no locale data in the bundle); the browser's time
// zone, Vietnamese format.
const MEMBER_DATE_FORMAT = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'medium',
});

/** Membership dates (joined, suspended, left, updated); an unreadable one as is. */
export function formatMemberDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : MEMBER_DATE_FORMAT.format(date);
}

const DATE_TIME_FORMAT = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

/** A date with its time (e.g. an invitation's expiry); an unreadable one as is. */
export function formatDateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : DATE_TIME_FORMAT.format(date);
}

/** Organization and member ids are GUIDs: compared without regard to case. */
export function sameId(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}
