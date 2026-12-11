import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AuthSession, OrganizationContext } from '@freight-platform/auth';
import { OrganizationPermissions } from '@freight-platform/models';
import {
  anOrganization,
  aPlatformAdmin,
  aUser,
} from '@freight-platform/models/testing';
import { PLATFORM_ADMIN_ACCESS } from './access';
import { IfAllowed } from './if-allowed';
import {
  provideAuthTesting,
  respondToLogout,
  respondWithOrganizations,
  signInForTest as signIn,
} from '@freight-platform/auth/testing';

@Component({
  imports: [IfAllowed],
  template: `
    <button class="admin" *fpPermIfAllowed="admin">Admin</button>
    <button class="manage" *fpPermIfAllowed="manage; else readOnly">
      Manage
    </button>
    <ng-template #readOnly
      ><span class="read-only">Read only</span></ng-template
    >
  `,
})
class HostComponent {
  readonly admin = PLATFORM_ADMIN_ACCESS;
  readonly manage = {
    organizationPermissions: [OrganizationPermissions.MemberManage],
  };
}

describe('IfAllowed', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: provideAuthTesting() });
  });

  async function render() {
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    return {
      fixture,
      has: (selector: string) => el.querySelector(selector) !== null,
    };
  }

  it('renders nothing (or the else template) without a session', async () => {
    const { has } = await render();
    expect(has('.admin')).toBe(false);
    expect(has('.manage')).toBe(false);
    expect(has('.read-only')).toBe(true);
  });

  it('shows platform controls to platform administrators only', async () => {
    await signIn(aPlatformAdmin());
    const { has } = await render();
    await respondWithOrganizations([]);
    expect(has('.admin')).toBe(true);
  });

  it('updates when the active organization changes', async () => {
    const owner = anOrganization({
      id: 'org-owner',
      membership: {
        memberId: 'm',
        roles: ['OWNER'],
        permissions: [OrganizationPermissions.MemberManage],
      },
    });
    await signIn(aUser());
    const { fixture, has } = await render();
    await respondWithOrganizations([anOrganization(), owner]);
    await fixture.whenStable();
    expect(has('.manage')).toBe(false);
    expect(has('.read-only')).toBe(true);

    TestBed.inject(OrganizationContext).select('org-owner');
    await fixture.whenStable();

    expect(has('.manage')).toBe(true);
    expect(has('.read-only')).toBe(false);
  });

  it('hides controls again after sign-out', async () => {
    await signIn(aPlatformAdmin());
    const { fixture, has } = await render();
    await respondWithOrganizations([]);
    const out = TestBed.inject(AuthSession).signOut({ navigate: false });
    await respondToLogout();
    await out;
    await fixture.whenStable();

    expect(has('.admin')).toBe(false);
  });
});
