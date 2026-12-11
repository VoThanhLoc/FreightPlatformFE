import {
  ChangeDetectionStrategy,
  Component,
  input,
  output,
} from '@angular/core';
import { ButtonModule } from 'primeng/button';
import { Breadcrumb } from '../breadcrumb/breadcrumb';

/**
 * Top bar: navigation toggle, breadcrumb, notifications and account area.
 * The account area is projected by the application (see `AccountMenu`).
 * The notification control is a presentation-only placeholder.
 */
@Component({
  selector: 'fp-ui-app-header',
  imports: [ButtonModule, Breadcrumb],
  templateUrl: './app-header.html',
  styleUrl: './app-header.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppHeader {
  /** Whether the navigation the toggle controls is currently expanded. */
  readonly sidebarExpanded = input(false);
  /** `id` of the navigation element the toggle controls. */
  readonly sidebarId = input<string | null>(null);

  readonly toggleSidebar = output<void>();
}
