import { BreakpointObserver } from '@angular/cdk/layout';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { AppHeader } from '../app-header/app-header';
import { NavSection } from '../navigation';
import { SidebarNav } from '../sidebar-nav/sidebar-nav';

/** Viewports at or above this width show a persistent sidebar. */
export const DESKTOP_MEDIA_QUERY = '(min-width: 1024px)';

/**
 * Application frame: sidebar, header (with breadcrumb) and main content.
 *
 * - Desktop: persistent sidebar that can collapse to an icon rail.
 * - Tablet / mobile: off-canvas drawer, closed by backdrop, Escape or navigation.
 *
 * Page content is projected into the main area (typically a `<router-outlet />`);
 * an element marked `fpHeaderAccount` is projected into the header's account area.
 */
@Component({
  selector: 'fp-ui-app-shell',
  imports: [AppHeader, SidebarNav],
  templateUrl: './app-shell.html',
  styleUrl: './app-shell.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.data-sidebar-tone]': 'sidebarTone()',
    '(document:keydown.escape)': 'closeDrawer()',
  },
})
export class AppShell {
  private readonly breakpoints = inject(BreakpointObserver);

  readonly navigation = input.required<readonly NavSection[]>();
  readonly productName = input.required<string>();
  /** Short label shown under the product name, e.g. "Portal" or "Admin". */
  readonly productLabel = input<string>();
  readonly sidebarTone = input<'light' | 'dark'>('light');

  protected readonly sidebarId = 'fp-sidebar';
  private readonly main = viewChild.required<ElementRef<HTMLElement>>('main');

  protected readonly isDesktop = toSignal(
    this.breakpoints.observe(DESKTOP_MEDIA_QUERY).pipe(map((s) => s.matches)),
    { initialValue: this.breakpoints.isMatched(DESKTOP_MEDIA_QUERY) },
  );
  private readonly collapsed = signal(false);
  private readonly drawerOpen = signal(false);

  /** Desktop sidebar showing icons only. */
  protected readonly rail = computed(
    () => this.isDesktop() && this.collapsed(),
  );
  /** Mobile drawer currently visible. */
  protected readonly drawerVisible = computed(
    () => !this.isDesktop() && this.drawerOpen(),
  );
  protected readonly sidebarExpanded = computed(() =>
    this.isDesktop() ? !this.collapsed() : this.drawerOpen(),
  );

  protected toggleSidebar(): void {
    if (this.isDesktop()) {
      this.collapsed.update((value) => !value);
    } else {
      this.drawerOpen.update((value) => !value);
    }
  }

  protected closeDrawer(): void {
    this.drawerOpen.set(false);
  }

  protected skipToContent(event: Event): void {
    event.preventDefault();
    this.main().nativeElement.focus();
  }
}
