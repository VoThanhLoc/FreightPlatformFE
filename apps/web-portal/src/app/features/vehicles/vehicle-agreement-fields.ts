import { VehicleAgreement, VehiclePartyType } from '@freight-platform/models';
import { StatusSeverity } from '@freight-platform/ui';
import {
  formatVehicleDate,
  formatVehicleDateTime,
  VEHICLE_AGREEMENT_STATUS_LABELS,
  VEHICLE_AGREEMENT_STATUS_SEVERITIES,
  VEHICLE_AGREEMENT_TYPE_LABELS,
  VEHICLE_PARTY_TYPE_LABELS,
  vehicleLabelOf,
} from './vehicle-labels';

/** One labelled value; `null` is shown as "none". `code`: an id, shown as code. */
export interface VehicleAgreementField {
  readonly label: string;
  readonly value: string | null;
  readonly code?: boolean;
}

export interface VehicleAgreementSection {
  readonly id: string;
  readonly title: string;
  readonly fields: readonly VehicleAgreementField[];
}

/** No end date: the agreement runs until it is terminated. */
export const OPEN_ENDED = 'Không thời hạn';

/** How one agreement is presented: labels only, nothing is authorized here. */
export interface VehicleAgreementSummary {
  readonly type: string;
  readonly status: string;
  readonly severity: StatusSeverity;
}

export function summarizeVehicleAgreement(
  agreement: VehicleAgreement,
): VehicleAgreementSummary {
  return {
    type: vehicleLabelOf(
      VEHICLE_AGREEMENT_TYPE_LABELS,
      agreement.agreementType,
    ),
    status: vehicleLabelOf(VEHICLE_AGREEMENT_STATUS_LABELS, agreement.status),
    severity:
      (VEHICLE_AGREEMENT_STATUS_SEVERITIES as Record<string, StatusSeverity>)[
        agreement.status
      ] ?? 'secondary',
  };
}

/**
 * A party by its type and id: the API returns ids, never names, so none is
 * shown or made up.
 */
function partyFields(
  role: string,
  type: VehiclePartyType,
  userId: string | null,
  organizationId: string | null,
): VehicleAgreementField[] {
  const fields: VehicleAgreementField[] = [
    { label: role, value: vehicleLabelOf(VEHICLE_PARTY_TYPE_LABELS, type) },
  ];
  if (userId) {
    fields.push({ label: 'Mã người dùng', value: userId, code: true });
  }
  if (organizationId) {
    fields.push({ label: 'Mã tổ chức', value: organizationId, code: true });
  }
  return fields;
}

/** "Verified at" or, for a rejection (which sets the same fields), "rejected at". */
function reviewLabels(agreement: VehicleAgreement) {
  const rejected =
    agreement.status === 'REJECTED' || agreement.rejectionReason !== null;
  return rejected
    ? { at: 'Từ chối lúc', by: 'Người từ chối' }
    : { at: 'Xác minh lúc', by: 'Người xác minh' };
}

/** The fields of one row of the agreement list. */
export function vehicleAgreementListFields(
  agreement: VehicleAgreement,
): readonly VehicleAgreementField[] {
  const operator = partyFields(
    'Bên vận hành',
    agreement.operatorType,
    agreement.operatorUserId,
    agreement.operatorOrganizationId,
  ).map((field, index) =>
    index === 0 ? field : { ...field, label: `${field.label} vận hành` },
  );
  const fields: VehicleAgreementField[] = [
    ...operator,
    { label: 'Từ ngày', value: formatVehicleDate(agreement.startDate) },
    {
      label: 'Đến ngày',
      value: agreement.endDate
        ? formatVehicleDate(agreement.endDate)
        : OPEN_ENDED,
    },
    { label: 'Tạo lúc', value: formatVehicleDateTime(agreement.createdAt) },
  ];
  if (agreement.verifiedAt) {
    fields.push({
      label: reviewLabels(agreement).at,
      value: formatVehicleDateTime(agreement.verifiedAt),
    });
  }
  return fields;
}

/** Every field of the agreement detail page, by section. */
export function vehicleAgreementSections(
  agreement: VehicleAgreement,
): readonly VehicleAgreementSection[] {
  const review = reviewLabels(agreement);
  const time = (value: string | null) =>
    value === null ? null : formatVehicleDateTime(value);
  const sections: VehicleAgreementSection[] = [
    {
      id: 'terms',
      title: 'Thông tin hợp đồng',
      fields: [
        {
          label: 'Loại hợp đồng',
          value: summarizeVehicleAgreement(agreement).type,
        },
        {
          label: 'Quyền khai thác',
          value: agreement.exclusiveRights ? 'Độc quyền' : 'Không độc quyền',
        },
        { label: 'Từ ngày', value: formatVehicleDate(agreement.startDate) },
        {
          label: 'Đến ngày',
          value: agreement.endDate
            ? formatVehicleDate(agreement.endDate)
            : OPEN_ENDED,
        },
        {
          label: 'Mã giấy tờ hợp đồng',
          value: agreement.agreementDocumentId,
          code: true,
        },
      ],
    },
    {
      id: 'owner',
      title: 'Chủ xe',
      fields: partyFields(
        'Loại chủ xe',
        agreement.ownerType,
        agreement.ownerUserId,
        agreement.ownerOrganizationId,
      ),
    },
    {
      id: 'operator',
      title: 'Bên vận hành',
      fields: partyFields(
        'Loại bên vận hành',
        agreement.operatorType,
        agreement.operatorUserId,
        agreement.operatorOrganizationId,
      ),
    },
    {
      id: 'verification',
      title: 'Xác minh',
      fields: [
        { label: 'Gửi xác minh lúc', value: time(agreement.submittedAt) },
        { label: review.at, value: time(agreement.verifiedAt) },
        {
          label: review.by,
          value: agreement.verifiedByUserId,
          code: true,
        },
        ...(agreement.rejectionReason !== null
          ? [{ label: 'Lý do từ chối', value: agreement.rejectionReason }]
          : []),
      ],
    },
  ];
  if (agreement.terminatedAt !== null || agreement.terminationReason !== null) {
    sections.push({
      id: 'termination',
      title: 'Chấm dứt',
      fields: [
        { label: 'Chấm dứt lúc', value: time(agreement.terminatedAt) },
        { label: 'Lý do chấm dứt', value: agreement.terminationReason },
      ],
    });
  }
  sections.push({
    id: 'record',
    title: 'Bản ghi',
    fields: [
      { label: 'Mã hợp đồng', value: agreement.id, code: true },
      { label: 'Tạo lúc', value: formatVehicleDateTime(agreement.createdAt) },
      {
        label: 'Cập nhật lúc',
        value: formatVehicleDateTime(agreement.updatedAt),
      },
    ],
  });
  return sections;
}
