import {
  ChangeDetectionStrategy,
  Component,
  input,
  output,
} from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { TooltipModule } from 'primeng/tooltip';
import { NavSection } from '../navigation';

/** Vertical navigation list. Shows icons only when `collapsed` is true. */
@Component({
  selector: 'fp-ui-sidebar-nav',
  imports: [RouterLink, RouterLinkActive, TooltipModule],
  templateUrl: './sidebar-nav.html',
  styleUrl: './sidebar-nav.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SidebarNav {
  readonly sections = input.required<readonly NavSection[]>();
  readonly collapsed = input(false);
  readonly ariaLabel = input('Main navigation');

  /** Emits when a navigation link is activated (used to close mobile drawers). */
  readonly navigate = output<void>();
}
