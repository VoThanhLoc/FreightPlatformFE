import { OrganizationStatus, OrganizationType } from '@freight-platform/models';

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

/** A code the API added later is shown as-is rather than hidden. */
export function labelOf(
  labels: Readonly<Record<string, string>>,
  code: string,
): string {
  return labels[code] ?? code;
}
