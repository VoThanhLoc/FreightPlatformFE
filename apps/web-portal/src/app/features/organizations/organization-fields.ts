import { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms';
import { OrganizationType, OrganizationTypes } from '@freight-platform/models';

/*
 * Normalization and validation of the organization profile fields, written to
 * the same rules as FreightPlatformBE (read at commit 3841616):
 * - code: `Organization.NormalizeCode`
 * - name, tax code: `OrganizationDetails.TryCreate`
 * - e-mail, phone: `ContactIdentifiers.NormalizeEmail` / `NormalizePhoneNumber`
 * - type: `EnumCode.TryParse` (trimmed, case-insensitive)
 *
 * Each `normalize…` returns the value the API would store, or `null` when the
 * API would reject it. The API stays the authority: anything these rules let
 * through and the API refuses comes back as a field error (`errorCode`).
 */

export const ORGANIZATION_CODE_MIN_LENGTH = 3;
export const ORGANIZATION_CODE_MAX_LENGTH = 32;
export const ORGANIZATION_NAME_MIN_LENGTH = 2;
export const ORGANIZATION_NAME_MAX_LENGTH = 200;
export const TAX_CODE_MIN_LENGTH = 5;
export const TAX_CODE_MAX_LENGTH = 20;
export const EMAIL_MAX_LENGTH = 254;
/** `NormalizePhoneNumber` refuses longer raw input before compacting it. */
export const PHONE_INPUT_MAX_LENGTH = 32;

const CODE_PATTERN = /^[A-Z0-9]+(?:-[A-Z0-9]+)*$/;
const TAX_CODE_PATTERN = /^[A-Z0-9-]+$/;
/** `+`, a non-zero digit, then digits: 9–16 characters in all (E.164). */
const E164_PATTERN = /^\+[1-9]\d{7,14}$/;

/** Upper-case code of 3–32 letters, digits and single inner dashes. */
export function normalizeOrganizationCode(input: string): string | null {
  const value = input.trim().toUpperCase();
  return value.length >= ORGANIZATION_CODE_MIN_LENGTH &&
    value.length <= ORGANIZATION_CODE_MAX_LENGTH &&
    CODE_PATTERN.test(value)
    ? value
    : null;
}

/** Whitespace collapsed to single spaces and trimmed (`CollapseWhitespace`). */
export function collapseWhitespace(input: string): string {
  return input.split(/\s+/).filter(Boolean).join(' ');
}

/** 2–200 characters once whitespace is collapsed. */
export function normalizeOrganizationName(input: string): string | null {
  const value = collapseWhitespace(input);
  return value.length >= ORGANIZATION_NAME_MIN_LENGTH &&
    value.length <= ORGANIZATION_NAME_MAX_LENGTH
    ? value
    : null;
}

export function normalizeOrganizationType(
  input: string,
): OrganizationType | null {
  const value = input.trim().toUpperCase();
  return OrganizationTypes.find((type) => type === value) ?? null;
}

/** All whitespace removed, upper-cased; 5–20 letters, digits or dashes. */
export function normalizeTaxCode(input: string): string | null {
  const value = input.replace(/\s/g, '').toUpperCase();
  return value.length >= TAX_CODE_MIN_LENGTH &&
    value.length <= TAX_CODE_MAX_LENGTH &&
    TAX_CODE_PATTERN.test(value)
    ? value
    : null;
}

/**
 * Trimmed and lower-cased; no whitespace; one `@`; a host with a dot that
 * neither starts nor ends with one. The API's `MailAddress` parsing is
 * stricter in rare cases (e.g. some quoted local parts); those come back as
 * `Organization.EmailInvalid` on the field.
 */
export function normalizeEmail(input: string): string | null {
  const value = input.trim();
  if (!value || value.length > EMAIL_MAX_LENGTH || /\s/.test(value)) {
    return null;
  }
  const at = value.lastIndexOf('@');
  const local = value.slice(0, at);
  const host = value.slice(at + 1);
  const valid =
    at > 0 &&
    !local.includes('@') &&
    !local.startsWith('.') &&
    !local.endsWith('.') &&
    !local.includes('..') &&
    host.includes('.') &&
    !host.startsWith('.') &&
    !host.endsWith('.') &&
    !host.includes('..') &&
    /^[^()<>,;:\\"[\]]+$/.test(local) &&
    /^[^()<>,;:\\"[\]@]+$/.test(host);
  return valid ? value.toLowerCase() : null;
}

/**
 * E.164 (`+84901234567`): spaces, dashes, dots and parentheses are dropped and
 * a leading `00` becomes `+`. National formats (`0901…`) are refused, as the
 * API refuses them as ambiguous.
 */
export function normalizePhoneNumber(input: string): string | null {
  if (!input.trim() || input.length > PHONE_INPUT_MAX_LENGTH) {
    return null;
  }
  let compact = input.replace(/[ \-.()]/g, '');
  if (compact.startsWith('00')) {
    compact = '+' + compact.slice(2);
  }
  return E164_PATTERN.test(compact) ? compact : null;
}

/** Vietnamese messages of the client-side checks (same wording as the API's). */
export const ORGANIZATION_FIELD_MESSAGES = {
  organizationCodeRequired: 'Vui lòng nhập mã tổ chức.',
  organizationCode:
    'Mã tổ chức phải dài 3–32 ký tự gồm chữ, số hoặc dấu gạch ngang đơn, bắt đầu và kết thúc bằng chữ hoặc số.',
  organizationNameRequired: 'Vui lòng nhập tên tổ chức.',
  organizationName: 'Tên tổ chức phải dài từ 2 đến 200 ký tự.',
  organizationTypeRequired: 'Vui lòng chọn loại tổ chức.',
  organizationType: 'Loại tổ chức không hợp lệ.',
  taxCode: 'Mã số thuế phải dài 5–20 ký tự gồm chữ, số hoặc dấu gạch ngang.',
  email: 'Địa chỉ e-mail không hợp lệ.',
  phoneNumber:
    'Số điện thoại phải ở dạng quốc tế, ví dụ +84901234567 hoặc 0084 901 234 567.',
} as const;

/**
 * A validator from a `normalize…` function: `{ format: true }` when the API
 * would refuse the value. Blank values pass (use `required` separately).
 */
export function normalizableValidator(
  normalize: (input: string) => unknown,
): ValidatorFn {
  return (control: AbstractControl<string>): ValidationErrors | null => {
    const value = control.value ?? '';
    return !value.trim() || normalize(value) !== null ? null : { format: true };
  };
}

/** `Validators.required`, but whitespace-only counts as empty (as on the API). */
export const requiredText: ValidatorFn = (
  control: AbstractControl<string>,
): ValidationErrors | null =>
  (control.value ?? '').trim() ? null : { required: true };
