import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonModule } from 'primeng/button';
import { EmptyState } from '../../feedback/empty-state/empty-state';

/** `reason` query parameter value: the page needs an active organization. */
const ORGANIZATION_REQUIRED = 'organization-required';

/**
 * Routed page shown when the user lacks permission for a page. The optional
 * `reason` query parameter (bound with `withComponentInputBinding`) refines the message.
 */
@Component({
  selector: 'fp-ui-access-denied-page',
  imports: [ButtonModule, EmptyState, RouterLink],
  template: `
    <fp-ui-empty-state
      icon="pi pi-lock"
      [heading]="content().heading"
      [message]="content().message"
    >
      <a pButton routerLink="/">
        <i class="pi pi-home" pButtonIcon aria-hidden="true"></i>
        <span pButtonLabel>Back to home</span>
      </a>
    </fp-ui-empty-state>
  `,
  styleUrl: '../status-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccessDeniedPage {
  readonly reason = input<string | null | undefined>(null);

  protected readonly content = computed(() =>
    this.reason() === ORGANIZATION_REQUIRED
      ? {
          heading: 'Organization required',
          message:
            'This page is used on behalf of an organization. Select an organization in the account menu, or ask to be invited to one.',
        }
      : {
          heading: 'Access denied',
          message:
            'You do not have permission to view this page. If you believe this is a mistake, contact your administrator.',
        },
  );
}
