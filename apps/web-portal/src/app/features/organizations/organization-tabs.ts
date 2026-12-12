import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
} from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import {
  Organization,
  OrganizationPermissions,
} from '@freight-platform/models';
import { AccessControl } from '@freight-platform/permissions';

/**
 * The sections of one organization (profile, members, invitations). A
 * section is listed
 * only when this organization's own `membership` grants the permission its
 * API requires (decision B1); the API stays the authority.
 */
@Component({
  selector: 'fp-organization-tabs',
  imports: [RouterLink, RouterLinkActive],
  template: `
    <nav class="tabs" aria-label="Mục của tổ chức">
      <a
        class="tab"
        [routerLink]="base()"
        routerLinkActive="active"
        [routerLinkActiveOptions]="{ exact: true }"
        ariaCurrentWhenActive="page"
        >Hồ sơ</a
      >
      @if (canReadMembers()) {
        <a
          class="tab"
          [routerLink]="[...base(), 'members']"
          routerLinkActive="active"
          ariaCurrentWhenActive="page"
          >Thành viên</a
        >
      }
      @if (canSeeInvitations()) {
        <a
          class="tab"
          [routerLink]="[...base(), 'invitations']"
          routerLinkActive="active"
          ariaCurrentWhenActive="page"
          >Lời mời</a
        >
      }
    </nav>
  `,
  styles: `
    :host {
      display: block;
      margin-bottom: var(--fp-space-6);
    }

    .tabs {
      display: flex;
      gap: var(--fp-space-1);
      overflow-x: auto;
      border-bottom: 1px solid var(--fp-color-border);
    }

    .tab {
      margin-bottom: -1px;
      padding: var(--fp-space-2) var(--fp-space-4);
      color: var(--fp-color-text-muted);
      font-weight: var(--fp-font-weight-semibold);
      white-space: nowrap;
      text-decoration: none;
      border-bottom: 2px solid transparent;

      &:hover {
        color: var(--fp-color-text);
      }

      &:focus-visible {
        outline: 2px solid var(--fp-color-primary);
        outline-offset: -2px;
      }

      &.active {
        color: var(--fp-color-primary);
        border-bottom-color: var(--fp-color-primary);
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OrganizationTabs {
  private readonly access = inject(AccessControl);

  /** The organization as its own `GET /api/organizations/{id}` returned it. */
  readonly organization = input.required<Organization>();

  protected readonly base = computed(() => [
    '/organizations',
    this.organization().id,
  ]);
  protected readonly canReadMembers = computed(() =>
    this.access.canFor(this.organization(), {
      organizationPermissions: [OrganizationPermissions.MemberRead],
    }),
  );
  /** INVITATION.READ (the list) or INVITATION.MANAGE (creating): either. */
  protected readonly canSeeInvitations = computed(
    () =>
      this.access.canFor(this.organization(), {
        organizationPermissions: [OrganizationPermissions.InvitationRead],
      }) ||
      this.access.canFor(this.organization(), {
        organizationPermissions: [OrganizationPermissions.InvitationManage],
      }),
  );
}
