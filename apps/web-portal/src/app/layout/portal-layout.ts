import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { AuthSession, OrganizationContext } from '@freight-platform/auth';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { distinctUntilChanged, map, skip } from 'rxjs';
import { AccountMenu, AppShell, BreadcrumbLabels } from '@freight-platform/ui';
import { PORTAL_NAVIGATION } from './navigation';

@Component({
  selector: 'fp-portal-layout',
  imports: [AccountMenu, AppShell, RouterOutlet],
  template: `
    <fp-ui-app-shell
      productName="FreightPlatform"
      productLabel="Portal"
      sidebarTone="light"
      [navigation]="navigation"
    >
      @if (user(); as user) {
        <fp-ui-account-menu
          fpHeaderAccount
          [name]="user.fullName"
          [detail]="user.email ?? user.phoneNumber"
          [showOrganizations]="true"
          [organizations]="organizations()"
          [activeOrganizationId]="activeOrganizationId()"
          (organizationSelected)="selectOrganization($event)"
          (signOut)="signOut()"
        />
      }
      <router-outlet />
    </fp-ui-app-shell>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PortalLayout {
  private readonly session = inject(AuthSession);
  private readonly organizationContext = inject(OrganizationContext);

  protected readonly navigation = PORTAL_NAVIGATION;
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
  protected readonly organizations = computed(() =>
    this.organizationContext
      .organizations()
      .map((o) => ({ id: o.id, name: o.organizationName })),
  );
  protected readonly activeOrganizationId = computed(
    () => this.organizationContext.activeOrganization()?.id ?? null,
  );

  protected selectOrganization(organizationId: string): void {
    this.organizationContext.select(organizationId);
  }

  protected signOut(): void {
    void this.session.signOut();
  }
}
