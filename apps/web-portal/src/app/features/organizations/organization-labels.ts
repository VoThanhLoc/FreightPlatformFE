import {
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
