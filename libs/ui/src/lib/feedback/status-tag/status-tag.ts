import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
} from '@angular/core';
import { Tag } from 'primeng/tag';

export type StatusSeverity =
  'success' | 'info' | 'warn' | 'danger' | 'secondary';

/**
 * Severity of the status codes the FreightPlatform API returns
 * (organization, member, invitation and document statuses). Unknown codes
 * are shown neutrally.
 */
const STATUS_SEVERITIES: Readonly<Record<string, StatusSeverity>> = {
  ACTIVE: 'success',
  ACCEPTED: 'success',
  VERIFIED: 'success',
  PENDING: 'info',
  PENDING_UPLOAD: 'info',
  UPLOADED: 'info',
  SUSPENDED: 'warn',
  REJECTED: 'danger',
  CLOSED: 'secondary',
  REMOVED: 'secondary',
  REVOKED: 'secondary',
  EXPIRED: 'secondary',
  ARCHIVED: 'secondary',
};

export function statusSeverity(status: string): StatusSeverity {
  return STATUS_SEVERITIES[status] ?? 'secondary';
}

/**
 * A status code as a coloured tag. The colour is never the only signal: the
 * tag always shows the label (default: the code itself).
 */
@Component({
  selector: 'fp-ui-status-tag',
  imports: [Tag],
  template: `<p-tag
    [value]="label() ?? status()"
    [severity]="resolvedSeverity()"
    [attr.data-status]="status()"
  />`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StatusTag {
  /** The status code, e.g. `ACTIVE`. */
  readonly status = input.required<string>();
  /** Text to show instead of the code (e.g. a translated label). */
  readonly label = input<string | null>(null);
  /** Overrides the severity derived from the code. */
  readonly severity = input<StatusSeverity | null>(null);

  protected readonly resolvedSeverity = computed(
    () => this.severity() ?? statusSeverity(this.status()),
  );
}
