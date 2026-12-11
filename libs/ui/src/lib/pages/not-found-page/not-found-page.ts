import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonModule } from 'primeng/button';
import { EmptyState } from '../../feedback/empty-state/empty-state';

/** Routed page for unknown URLs (`path: '**'`). */
@Component({
  selector: 'fp-ui-not-found-page',
  imports: [ButtonModule, EmptyState, RouterLink],
  template: `
    <fp-ui-empty-state
      icon="pi pi-compass"
      heading="Page not found"
      message="The page you are looking for does not exist or has been moved."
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
export class NotFoundPage {}
