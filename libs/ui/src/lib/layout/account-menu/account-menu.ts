import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  output,
  signal,
} from '@angular/core';
import { MenuItem } from 'primeng/api';
import { AvatarModule } from 'primeng/avatar';
import { ButtonModule } from 'primeng/button';
import { MenuModule } from 'primeng/menu';

/** An organization the user can act for, as shown in the account menu. */
export interface AccountOrganization {
  readonly id: string;
  readonly name: string;
}

/**
 * Header account control: avatar, name, active organization, and a popup menu
 * with the organization switcher and sign-out. Presentation only: the
 * application supplies the data and handles the outputs.
 */
@Component({
  selector: 'fp-ui-account-menu',
  imports: [AvatarModule, ButtonModule, MenuModule],
  templateUrl: './account-menu.html',
  styleUrl: './account-menu.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccountMenu {
  readonly name = input.required<string>();
  /** Secondary account line, e.g. the e-mail address or phone number. */
  readonly detail = input<string | null>(null);
  /** Show the organization switcher (portal); hidden for platform-only apps. */
  readonly showOrganizations = input(false);
  readonly organizations = input<readonly AccountOrganization[]>([]);
  readonly activeOrganizationId = input<string | null>(null);

  readonly organizationSelected = output<string>();
  readonly signOut = output<void>();

  protected readonly menuId = `fp-account-menu-${nextId++}`;
  protected readonly open = signal(false);

  protected readonly initials = computed(() =>
    this.name()
      .split(/\s+/)
      .filter(Boolean)
      .map((part) => part[0])
      .filter((_, index, all) => index === 0 || index === all.length - 1)
      .join('')
      .toUpperCase(),
  );

  protected readonly activeOrganization = computed(
    () =>
      this.organizations().find((o) => o.id === this.activeOrganizationId()) ??
      null,
  );

  protected readonly items = computed<MenuItem[]>(() => {
    const groups: MenuItem[] = [];
    if (this.showOrganizations()) {
      const organizations = this.organizations();
      groups.push({
        label: 'Organization',
        items: organizations.length
          ? organizations.map((organization) => {
              const active = organization.id === this.activeOrganizationId();
              return {
                id: `organization-${organization.id}`,
                label: organization.name,
                icon: active ? 'pi pi-check' : 'pi pi-building',
                styleClass: active ? 'active-organization' : undefined,
                command: () => {
                  if (!active) {
                    this.organizationSelected.emit(organization.id);
                  }
                },
              } satisfies MenuItem;
            })
          : [{ label: 'No organization', disabled: true }],
      });
    }
    groups.push({
      label: this.detail() ?? this.name(),
      items: [
        {
          id: 'sign-out',
          label: 'Sign out',
          icon: 'pi pi-sign-out',
          command: () => this.signOut.emit(),
        },
      ],
    });
    return groups;
  });
}

let nextId = 0;
