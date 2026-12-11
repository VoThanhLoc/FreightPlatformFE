import { HttpErrorResponse } from '@angular/common/http';
import { OrganizationErrorCodes as E } from '@freight-platform/models';
import { ApiError, toApiError } from './api-error';
import { SessionChangedError, SessionUnavailableError } from './session-errors';

/**
 * What kind of failure an API call met, decided from the HTTP status (and the
 * client-side session errors), never from message text.
 */
export type ApiErrorKind =
  /** The signed-in user changed mid-request: drop the result silently. */
  | 'session-changed'
  /** 401 that reached the page: the session has ended. */
  | 'unauthenticated'
  /** 400: invalid input (see `fieldErrors`). */
  | 'validation'
  /** 403: signed in, but not allowed. */
  | 'forbidden'
  /** 404: missing, or (for organizations) no access; deliberately indistinguishable. */
  | 'not-found'
  /** 409: conflicts with the current state (e.g. changed by someone else). */
  | 'conflict'
  /** 422: a business rule refused the change. */
  | 'business-rule'
  /** 429: rate limited (see `error.retryAfterSeconds`). */
  | 'rate-limited'
  /** Network failure, 5xx, or the session could not be renewed for now. */
  | 'unavailable'
  /** Anything else. */
  | 'unexpected';

/** A failed API call, ready to show. */
export interface ApiErrorDescription {
  readonly kind: ApiErrorKind;
  /** User-facing Vietnamese message. Never contains server internals. Empty for `session-changed`. */
  readonly message: string;
  /** Whether repeating the same action may succeed (network, 5xx, 429 after waiting). */
  readonly retryable: boolean;
  /** Form field name (camelCase request property) → Vietnamese message. */
  readonly fieldErrors: Readonly<Record<string, string>>;
  /** Status, `errorCode`, `Retry-After` and trace id, as `toApiError` reads them. */
  readonly error: ApiError;
  /** The original error object. */
  readonly cause: unknown;
}

export interface DescribeApiErrorOptions {
  /** Messages for specific `errorCode`s, overriding the built-in ones. */
  readonly messages?: Readonly<Record<string, string>>;
}

/** Messages of the Organizations `errorCode`s (FreightPlatformBE docs/api/organizations.md). */
// Built in a pure IIFE: the computed keys would otherwise keep this module in
// the initial bundle of apps that never use it (esbuild keeps top-level code
// it cannot prove side-effect free).
export const ORGANIZATION_ERROR_MESSAGES: Readonly<Record<string, string>> =
  /* @__PURE__ */ (() => ({
    // 404
    [E.NotFound]: 'Không tìm thấy tổ chức hoặc bạn không có quyền truy cập.',
    [E.MemberNotFound]: 'Không tìm thấy thành viên trong tổ chức này.',
    [E.InvitationNotFound]: 'Không tìm thấy lời mời.',
    [E.DocumentNotFound]: 'Không tìm thấy tài liệu.',
    [E.AddressNotFound]: 'Không tìm thấy địa chỉ.',
    // 403
    [E.Forbidden]: 'Bạn không có quyền thực hiện thao tác này trong tổ chức.',
    [E.RoleNotGrantable]:
      'Bạn chỉ có thể cấp vai trò thấp hơn vai trò của mình. Vai trò Chủ sở hữu chỉ được chuyển giao.',
    [E.MemberNotManageable]:
      'Bạn chỉ có thể quản lý thành viên có vai trò thấp hơn vai trò của mình.',
    [E.InvitationRecipientMismatch]:
      'Lời mời này được gửi tới một e-mail hoặc số điện thoại khác với tài khoản của bạn.',
    [E.InvitationAccountInactive]: 'Tài khoản của bạn không hoạt động.',
    // 409
    [E.CodeAlreadyExists]: 'Mã tổ chức này đã được sử dụng.',
    [E.ConcurrentModification]:
      'Dữ liệu vừa được người khác thay đổi. Vui lòng tải lại và thử lại.',
    [E.AlreadyMember]: 'Bạn đã là thành viên của tổ chức này.',
    [E.InvitationAlreadyPending]:
      'Người nhận này đã có một lời mời đang chờ. Hãy thu hồi lời mời đó trước khi gửi lời mời mới.',
    [E.RegisteredAddressExists]:
      'Tổ chức đã có địa chỉ đăng ký. Hãy cập nhật địa chỉ đó thay vì thêm mới.',
    // 422
    [E.NotActive]:
      'Tổ chức không ở trạng thái hoạt động nên không thể thay đổi.',
    [E.LastOwner]:
      'Không thể thực hiện vì đây là chủ sở hữu cuối cùng của tổ chức.',
    [E.NotOwner]: 'Chỉ chủ sở hữu mới có thể chuyển giao quyền sở hữu.',
    [E.TransferToSelf]: 'Không thể chuyển giao quyền sở hữu cho chính bạn.',
    [E.TransferTargetNotActive]:
      'Chỉ có thể chuyển giao quyền sở hữu cho thành viên đang hoạt động.',
    [E.CannotManageSelf]:
      'Bạn không thể thay đổi tư cách thành viên hoặc vai trò của chính mình.',
    [E.MemberNotActive]: 'Thành viên không ở trạng thái hoạt động.',
    [E.MemberNotSuspended]: 'Thành viên không ở trạng thái tạm ngưng.',
    [E.MemberAlreadyRemoved]: 'Thành viên đã bị xóa khỏi tổ chức.',
    [E.MemberRoleRequired]: 'Thành viên phải có ít nhất một vai trò.',
    [E.OwnerRequiresTransfer]:
      'Vai trò Chủ sở hữu chỉ có thể thay đổi bằng cách chuyển giao quyền sở hữu.',
    [E.InvitationExpired]:
      'Lời mời đã hết hạn. Vui lòng đề nghị gửi lời mời mới.',
    [E.InvitationAlreadyAccepted]: 'Lời mời đã được chấp nhận trước đó.',
    [E.InvitationAlreadyRejected]: 'Lời mời đã bị từ chối trước đó.',
    [E.InvitationRevoked]: 'Lời mời đã bị thu hồi.',
    [E.DocumentAlreadyArchived]: 'Tài liệu đã được lưu trữ.',
    // 400
    [E.CodeInvalid]:
      'Mã tổ chức phải dài 3–32 ký tự gồm chữ, số hoặc dấu gạch ngang đơn, bắt đầu và kết thúc bằng chữ hoặc số.',
    [E.TypeInvalid]: 'Loại tổ chức không hợp lệ.',
    [E.NameInvalid]: 'Tên tổ chức phải dài từ 2 đến 200 ký tự.',
    [E.TaxCodeInvalid]:
      'Mã số thuế phải dài 5–20 ký tự gồm chữ, số hoặc dấu gạch ngang.',
    [E.EmailInvalid]: 'Địa chỉ e-mail không hợp lệ.',
    [E.PhoneNumberInvalid]: 'Số điện thoại không hợp lệ.',
    [E.RoleUnknown]: 'Vai trò không tồn tại.',
    [E.MemberStatusInvalid]: 'Bộ lọc trạng thái thành viên không hợp lệ.',
    [E.InvitationRecipientRequired]:
      'Vui lòng nhập e-mail hoặc số điện thoại của người nhận.',
    [E.InvitationRecipientEmailInvalid]: 'E-mail người nhận không hợp lệ.',
    [E.InvitationRecipientPhoneInvalid]:
      'Số điện thoại người nhận không hợp lệ.',
    [E.InvitationTokenRequired]: 'Vui lòng nhập mã lời mời.',
    [E.InvitationStatusInvalid]: 'Bộ lọc trạng thái lời mời không hợp lệ.',
    [E.DocumentTypeInvalid]: 'Loại tài liệu không hợp lệ.',
    [E.DocumentStatusInvalid]: 'Bộ lọc trạng thái tài liệu không hợp lệ.',
    [E.DocumentFileNameInvalid]: 'Tên tệp không hợp lệ.',
    [E.DocumentContentTypeNotAllowed]: 'Chỉ chấp nhận tệp PDF, JPEG hoặc PNG.',
    [E.DocumentFileSizeInvalid]: 'Kích thước tệp phải từ 1 byte đến 20 MB.',
    [E.AddressTypeInvalid]: 'Loại địa chỉ không hợp lệ.',
    [E.AddressLabelInvalid]: 'Nhãn địa chỉ không hợp lệ.',
    [E.AddressLineInvalid]: 'Dòng địa chỉ không hợp lệ.',
    [E.AddressWardInvalid]: 'Phường/xã không hợp lệ.',
    [E.AddressDistrictInvalid]: 'Quận/huyện không hợp lệ.',
    [E.AddressCityInvalid]: 'Tỉnh/thành phố không hợp lệ.',
    [E.AddressPostalCodeInvalid]: 'Mã bưu chính không hợp lệ.',
    [E.AddressCountryCodeInvalid]: 'Mã quốc gia không hợp lệ.',
    [E.AddressContactNameInvalid]: 'Tên người liên hệ không hợp lệ.',
    [E.AddressContactPhoneInvalid]: 'Số điện thoại liên hệ không hợp lệ.',
    [E.AddressCoordinatesIncomplete]: 'Vui lòng nhập đủ cả vĩ độ và kinh độ.',
    [E.AddressCoordinatesOutOfRange]:
      'Vĩ độ hoặc kinh độ nằm ngoài phạm vi cho phép.',
    [E.PagingInvalid]: 'Tham số phân trang không hợp lệ.',
  }))();

/**
 * The request field an `errorCode` refers to, for showing it next to the
 * input. Only codes that name exactly one field are listed.
 */
export const ORGANIZATION_ERROR_FIELDS: Readonly<Record<string, string>> =
  /* @__PURE__ */ (() => ({
    [E.CodeInvalid]: 'organizationCode',
    [E.CodeAlreadyExists]: 'organizationCode',
    [E.TypeInvalid]: 'organizationType',
    [E.NameInvalid]: 'organizationName',
    [E.TaxCodeInvalid]: 'taxCode',
    [E.EmailInvalid]: 'email',
    [E.PhoneNumberInvalid]: 'phoneNumber',
    [E.InvitationRecipientEmailInvalid]: 'email',
    [E.InvitationRecipientPhoneInvalid]: 'phoneNumber',
    [E.InvitationTokenRequired]: 'token',
    [E.DocumentTypeInvalid]: 'documentType',
    [E.DocumentFileNameInvalid]: 'originalFileName',
    [E.DocumentContentTypeNotAllowed]: 'contentType',
    [E.DocumentFileSizeInvalid]: 'fileSize',
    [E.AddressTypeInvalid]: 'addressType',
    [E.RegisteredAddressExists]: 'addressType',
    [E.AddressLabelInvalid]: 'label',
    [E.AddressWardInvalid]: 'ward',
    [E.AddressDistrictInvalid]: 'district',
    [E.AddressCityInvalid]: 'city',
    [E.AddressPostalCodeInvalid]: 'postalCode',
    [E.AddressCountryCodeInvalid]: 'countryCode',
    [E.AddressContactNameInvalid]: 'contactName',
    [E.AddressContactPhoneInvalid]: 'contactPhone',
  }))();

const STATUS_MESSAGES: Readonly<
  Record<Exclude<ApiErrorKind, 'session-changed'>, string>
> = {
  unauthenticated: 'Phiên đăng nhập đã kết thúc. Vui lòng đăng nhập lại.',
  validation: 'Dữ liệu chưa hợp lệ. Vui lòng kiểm tra lại.',
  forbidden: 'Bạn không có quyền thực hiện thao tác này.',
  'not-found': 'Không tìm thấy dữ liệu hoặc bạn không có quyền truy cập.',
  conflict:
    'Dữ liệu vừa được người khác thay đổi. Vui lòng tải lại và thử lại.',
  'business-rule': 'Không thể thực hiện thao tác này ở trạng thái hiện tại.',
  'rate-limited': 'Bạn thao tác quá nhiều lần. Vui lòng thử lại sau ít phút.',
  unavailable: 'Không thể kết nối tới hệ thống. Vui lòng thử lại.',
  unexpected: 'Đã xảy ra lỗi không mong muốn. Vui lòng thử lại.',
};

const SERVER_ERROR_MESSAGE = 'Hệ thống đang gặp sự cố. Vui lòng thử lại sau.';
const FIELD_FORMAT_MESSAGE = 'Giá trị này không hợp lệ.';

/**
 * Turns any error of an API call into what a page needs to show it. Reuses
 * `toApiError` for status, `errorCode`, `Retry-After` and trace id; decides the
 * kind from the status only (never from `detail` or other message text).
 */
export function describeApiError(
  cause: unknown,
  options: DescribeApiErrorOptions = {},
): ApiErrorDescription {
  const error = toApiError(cause);
  const kind = kindOf(cause, error.status);
  if (kind === 'session-changed') {
    return {
      kind,
      message: '',
      retryable: false,
      fieldErrors: {},
      error,
      cause,
    };
  }

  const code = error.errorCode;
  const codeMessage = code
    ? (options.messages?.[code] ?? ORGANIZATION_ERROR_MESSAGES[code])
    : undefined;
  const fieldErrors = fieldErrorsOf(cause, code, codeMessage);

  return {
    kind,
    message: messageFor(kind, error, codeMessage),
    retryable: kind === 'unavailable' || kind === 'rate-limited',
    fieldErrors,
    error,
    cause,
  };
}

function kindOf(cause: unknown, status: number): ApiErrorKind {
  if (cause instanceof SessionChangedError) {
    return 'session-changed';
  }
  if (
    cause instanceof SessionUnavailableError ||
    status === 0 ||
    status >= 500
  ) {
    return 'unavailable';
  }
  switch (status) {
    case 400:
      return 'validation';
    case 401:
      return 'unauthenticated';
    case 403:
      return 'forbidden';
    case 404:
      return 'not-found';
    case 409:
      return 'conflict';
    case 422:
      return 'business-rule';
    case 429:
      return 'rate-limited';
    default:
      return 'unexpected';
  }
}

function messageFor(
  kind: Exclude<ApiErrorKind, 'session-changed'>,
  error: ApiError,
  codeMessage: string | undefined,
): string {
  if (kind === 'rate-limited') {
    return error.retryAfterSeconds
      ? `Bạn thao tác quá nhiều lần. Vui lòng thử lại sau ${error.retryAfterSeconds} giây.`
      : STATUS_MESSAGES['rate-limited'];
  }
  if (kind === 'unavailable') {
    return error.status >= 500
      ? SERVER_ERROR_MESSAGE
      : STATUS_MESSAGES.unavailable;
  }
  return codeMessage ?? STATUS_MESSAGES[kind];
}

/**
 * Field errors from the `errorCode` (business validation) and from the
 * `errors` dictionary of ASP.NET model validation (keys such as
 * `OrganizationName` or `$.organizationName`). The server's English texts are
 * not shown; a Vietnamese message is used instead.
 */
function fieldErrorsOf(
  cause: unknown,
  code: string | null,
  codeMessage: string | undefined,
): Record<string, string> {
  const fields: Record<string, string> = {};
  const body = cause instanceof HttpErrorResponse ? cause.error : null;
  const errors: unknown =
    typeof body === 'object' && body !== null
      ? (body as { errors?: unknown }).errors
      : undefined;
  if (typeof errors === 'object' && errors !== null) {
    for (const key of Object.keys(errors)) {
      const field = fieldName(key);
      if (field) {
        fields[field] = FIELD_FORMAT_MESSAGE;
      }
    }
  }
  const codeField = code ? ORGANIZATION_ERROR_FIELDS[code] : undefined;
  if (codeField) {
    fields[codeField] = codeMessage ?? FIELD_FORMAT_MESSAGE;
  }
  return fields;
}

/** `OrganizationName` / `$.organizationName` / `request.Email` → `organizationName` / `email`. */
function fieldName(key: string): string | null {
  const last =
    key
      .replace(/^\$\.?/, '')
      .split('.')
      .pop() ?? '';
  if (!/^[A-Za-z][A-Za-z0-9]*$/.test(last)) {
    return null;
  }
  return last.charAt(0).toLowerCase() + last.slice(1);
}
