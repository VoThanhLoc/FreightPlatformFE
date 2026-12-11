import { inject, Injectable, Injector } from '@angular/core';
import { AuthSession, OrganizationContext } from '@freight-platform/auth';
import {
  AccessDecision,
  AccessRequirement,
  evaluateAccess,
  OrganizationScope,
  requiresOrganization,
} from './access';
import { evaluateOrganizationAccess } from './organization-access';

/**
 * Evaluates access requirements against the current session. Reading it inside
 * a template, `computed` or `effect` re-evaluates when the session changes.
 */
@Injectable({ providedIn: 'root' })
export class AccessControl {
  private readonly session = inject(AuthSession);
  private readonly injector = inject(Injector);

  /** Decides against the **active** organization. */
  decide(requirement: AccessRequirement): AccessDecision {
    // The organization context (and its API call) is only created when a
    // requirement actually involves organizations; the admin app never does.
    const activeOrganization = requiresOrganization(requirement)
      ? this.organizations().activeOrganization()
      : null;
    return evaluateAccess(
      { user: this.session.user(), activeOrganization },
      requirement,
    );
  }

  can(requirement: AccessRequirement): boolean {
    return this.decide(requirement) === 'granted';
  }

  /**
   * Decides against `organization`, the one being viewed, whatever the active
   * organization is. Never reads (or creates) the organization context.
   */
  decideFor(
    organization: OrganizationScope | null,
    requirement: AccessRequirement,
  ): AccessDecision {
    return evaluateOrganizationAccess(
      this.session.user(),
      organization,
      requirement,
    );
  }

  canFor(
    organization: OrganizationScope | null,
    requirement: AccessRequirement,
  ): boolean {
    return this.decideFor(organization, requirement) === 'granted';
  }

  /** Waits for the data a requirement depends on, then decides. */
  async decideWhenReady(
    requirement: AccessRequirement,
  ): Promise<AccessDecision> {
    if (requiresOrganization(requirement) && this.session.isAuthenticated()) {
      await this.organizations().whenSettled();
    }
    return this.decide(requirement);
  }

  private organizations(): OrganizationContext {
    return this.injector.get(OrganizationContext);
  }
}
