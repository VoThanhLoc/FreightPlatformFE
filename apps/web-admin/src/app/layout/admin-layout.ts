import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { AuthSession } from '@freight-platform/auth';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { distinctUntilChanged, map, skip } from 'rxjs';
import { AccountMenu, AppShell, BreadcrumbLabels } from '@freight-platform/ui';
import { ADMIN_NAVIGATION } from './navigation';

@Component({
  selector: 'fpa-admin-layout',
  imports: [AccountMenu, AppShell, RouterOutlet],
  template: `
    <fp-ui-app-shell
      productName="FreightPlatform"
      productLabel="Admin"
      sidebarTone="dark"
      [navigation]="navigation"
    >
      @if (user(); as user) {
        <!-- Platform operators act platform-wide: no organization switcher. -->
        <fp-ui-account-menu
          fpHeaderAccount
          [name]="user.fullName"
          [detail]="user.email ?? user.phoneNumber"
          (signOut)="signOut()"
        />
      }
      <router-outlet />
    </fp-ui-app-shell>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AdminLayout {
  private readonly session = inject(AuthSession);

  protected readonly navigation = ADMIN_NAVIGATION;
  protected readonly user = this.session.user;

  constructor() {
    // Dynamic breadcrumb labels (e.g. an organization name) belong to the user
    // who loaded them: drop them as soon as the signed-in user changes.
    const labels = inject(BreadcrumbLabels);
    this.session.userChanges
      .pipe(
        map((user) => user?.id ?? null),
        distinctUntilChanged(),
        skip(1),
        takeUntilDestroyed(),
      )
      .subscribe(() => labels.clear());
  }

  protected signOut(): void {
    void this.session.signOut();
  }
}
