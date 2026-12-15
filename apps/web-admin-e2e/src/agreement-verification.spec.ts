import { expect, test, type Page } from '@playwright/test';
import type {
  PendingVehicleVerification,
  VehicleAgreement,
} from '@freight-platform/models';
import {
  aPlatformAdmin,
  aVehicleAgreement,
} from '@freight-platform/models/testing';
import { FakeApi, signIn } from './support/fake-api';

const ADMIN = aPlatformAdmin();
const VEHICLE = '0193a8c0-0000-7000-8000-0000000000f1';
const FIRST = '0193a8c0-0000-7000-8000-0000000000e1';
const SECOND = '0193a8c0-0000-7000-8000-0000000000e2';
const OWNER = '0193a8c0-0000-7000-8000-0000000000b1';
const OPERATOR_ORG = '0193a8c0-0000-7000-8000-0000000000c1';
const QUEUE = '/api/platform/vehicle-verifications/operating-agreements';
const reviewPath = (agreement: string, action: 'verify' | 'reject') =>
  `/api/platform/vehicle-verifications/vehicles/${VEHICLE}/operating-agreements/${agreement}/${action}`;

function anEntry(
  id: string,
  plate: string,
  overrides: Partial<VehicleAgreement> = {},
): PendingVehicleVerification<VehicleAgreement> {
  return {
    vehicleId: VEHICLE,
    vehicleCode: `VH-${plate}`,
    licensePlate: plate,
    item: aVehicleAgreement({
      id,
      vehicleId: VEHICLE,
      agreementType: 'LEASE',
      exclusiveRights: true,
      ownerType: 'USER',
      ownerUserId: OWNER,
      operatorType: 'ORGANIZATION',
      operatorOrganizationId: OPERATOR_ORG,
      startDate: '2026-03-01',
      endDate: '2027-02-28',
      status: 'PENDING_VERIFICATION',
      submittedAt: '2026-02-20T03:00:00+00:00',
      ...overrides,
    }),
  };
}

const records = (page: Page) => page.locator('li.record');
const notice = (page: Page) => page.locator('[data-notice]');
const dialog = (page: Page) => page.getByRole('alertdialog');
const posts = (api: FakeApi, path: string) =>
  api.verificationRequests.filter(
    (r) => r.method === 'POST' && r.path === path,
  );
const queueReads = (api: FakeApi) =>
  api.verificationRequests.filter((r) => r.path === QUEUE).length;
const detailReads = (api: FakeApi, agreement: string) =>
  api.verificationRequests.filter(
    (r) =>
      r.method === 'GET' &&
      r.path ===
        `/api/platform/vehicle-verifications/vehicles/${VEHICLE}/operating-agreements/${agreement}`,
  ).length;

test.describe('agreement verification', () => {
  let api: FakeApi;

  test.beforeEach(async ({ page }) => {
    api = new FakeApi(ADMIN);
    api.agreements.push(
      anEntry(SECOND, '51C22222', { submittedAt: '2026-02-21T03:00:00+00:00' }),
      anEntry(FIRST, '51C11111'),
    );
    await api.install(page);
  });

  async function openQueue(page: Page) {
    await signIn(page, 'login?returnUrl=%2Fagreement-verifications');
    await expect(page).toHaveURL(/\/agreement-verifications$/);
    await expect(records(page)).toHaveCount(
      api.agreements.filter((e) => e.item.status === 'PENDING_VERIFICATION')
        .length,
    );
  }

  async function openReview(page: Page, plate = '51C11111') {
    await openQueue(page);
    await page
      .getByRole('link', { name: `Review the lease agreement of ${plate}` })
      .click();
    await expect(
      page.getByRole('heading', {
        level: 1,
        name: `Lease agreement · ${plate}`,
      }),
    ).toBeVisible();
  }

  test('lists the queue, oldest submission first, from the navigation', async ({
    page,
  }) => {
    await signIn(page, 'login?returnUrl=%2F');
    await page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: 'Agreement Verification' })
      .click();

    await expect(
      page.getByRole('heading', { level: 1, name: 'Agreement Verification' }),
    ).toBeVisible();
    await expect(page.locator('.summary')).toHaveText('2 agreements waiting');
    await expect(records(page).locator('.plate')).toHaveText([
      '51C11111',
      '51C22222',
    ]);
    await expect(records(page).first()).toContainText('Pending verification');
    await expect(records(page).first()).toContainText(
      'Mar 1, 2026 – Feb 28, 2027',
    );
    await expect(page.locator('main')).not.toContainText(VEHICLE);
    // Read only: listing sends nothing but the GET.
    expect(api.verificationRequests.every((r) => r.method === 'GET')).toBe(
      true,
    );
  });

  test('pages through a long queue', async ({ page }) => {
    for (let n = 10; n < 33; n++) {
      api.agreements.push(
        anEntry(`0193a8c0-0000-7000-8000-0000000001${n}`, `51C000${n}`, {
          submittedAt: `2026-03-${String(n - 5).padStart(2, '0')}T03:00:00+00:00`,
        }),
      );
    }
    await signIn(page, 'login?returnUrl=%2Fagreement-verifications');
    await expect(records(page)).toHaveCount(20);
    await expect(page.locator('.page-info')).toHaveText('Page 1 of 2');

    await page.getByRole('button', { name: 'Next' }).click();
    await expect(page).toHaveURL(/\?page=2$/);
    await expect(records(page)).toHaveCount(5);
    await expect(page.locator('.page-info')).toHaveText('Page 2 of 2');

    // The review links back to the page it came from.
    await records(page).first().getByRole('link').click();
    await page.getByRole('link', { name: 'Back to the queue' }).click();
    await expect(page).toHaveURL(/\/agreement-verifications\?page=2$/);
  });

  test('verifies after confirmation, once, and shows the API’s answer', async ({
    page,
  }) => {
    await openReview(page);
    await expect(page.locator('section[data-section="owner"]')).toContainText(
      OWNER,
    );

    // Cancelling sends nothing.
    await page.getByRole('button', { name: 'Verify', exact: true }).click();
    await expect(dialog(page)).toContainText('Verify this agreement?');
    await dialog(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog(page)).toBeHidden();
    expect(posts(api, reviewPath(FIRST, 'verify'))).toHaveLength(0);

    await page.getByRole('button', { name: 'Verify', exact: true }).click();
    await dialog(page)
      .getByRole('button', { name: 'Verify agreement' })
      .dblclick();

    await expect(notice(page)).toHaveText(
      'Agreement verified. The API now reports it as Active.',
    );
    await expect(page.locator('.summary')).toContainText('Active');
    await expect(
      page.getByRole('button', { name: 'Verify', exact: true }),
    ).toHaveCount(0);
    const sent = posts(api, reviewPath(FIRST, 'verify'));
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toBeNull();

    // The queue is read again, without it.
    await page.getByRole('link', { name: 'Back to the queue' }).click();
    await expect(records(page)).toHaveCount(1);
    await expect(records(page).locator('.plate')).toHaveText(['51C22222']);
  });

  test('rejects with a required reason', async ({ page }) => {
    await openReview(page);
    await page.getByRole('button', { name: 'Reject', exact: true }).click();
    const reason = dialog(page).getByLabel('Reason (required)');

    // Cancelling sends nothing.
    await reason.fill('Draft');
    await dialog(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog(page)).toBeHidden();
    expect(posts(api, reviewPath(FIRST, 'reject'))).toHaveLength(0);

    await page.getByRole('button', { name: 'Reject', exact: true }).click();
    await reason.fill('   ');
    await dialog(page)
      .getByRole('button', { name: 'Reject agreement' })
      .click();
    await expect(reason).toHaveAttribute('aria-invalid', 'true');
    await expect(dialog(page)).toContainText(
      'Enter a reason of at most 500 characters.',
    );
    expect(posts(api, reviewPath(FIRST, 'reject'))).toHaveLength(0);
    await expect(reason).toHaveAttribute('maxlength', '500');

    await reason.fill('  The signed lease is missing  ');
    await expect(dialog(page)).toContainText('31/500 characters.');
    await dialog(page)
      .getByRole('button', { name: 'Reject agreement' })
      .click();

    await expect(notice(page)).toHaveText(
      'Agreement rejected. The API now reports it as Rejected.',
    );
    await expect(page.locator('section[data-section="review"]')).toContainText(
      'The signed lease is missing',
    );
    const sent = posts(api, reviewPath(FIRST, 'reject'));
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toEqual({ reason: 'The signed lease is missing' });
  });

  test('refuses a self-review and keeps the agreement pending', async ({
    page,
  }) => {
    api.agreements.push(
      anEntry('0193a8c0-0000-7000-8000-0000000000e3', '51C33333', {
        operatorType: 'USER',
        operatorOrganizationId: null,
        operatorUserId: ADMIN.id,
        submittedAt: '2026-02-22T03:00:00+00:00',
      }),
    );
    const third = '0193a8c0-0000-7000-8000-0000000000e3';
    // A stale canReview offered it (e.g. the admin joined a party since):
    // the API refuses it on verify all the same.
    api.canReviewOverrides.set(third, true);
    await openReview(page, '51C33333');
    const reads = detailReads(api, third);
    await page.getByRole('button', { name: 'Verify', exact: true }).click();
    await dialog(page)
      .getByRole('button', { name: 'Verify agreement' })
      .click();

    await expect(notice(page)).toContainText('The agreement was not verified.');
    await expect(notice(page)).toContainText(
      'you created it, or you (or an organization you belong to) are a party to it',
    );
    await expect(notice(page)).toContainText('Reference: e2e');
    // Read again, still pending; nothing sent again.
    await expect.poll(() => detailReads(api, third)).toBe(reads + 1);
    await expect(page.locator('.summary')).toContainText(
      'Pending verification',
    );
    expect(
      api.verificationRequests.filter((r) => r.method === 'POST'),
    ).toHaveLength(1);
  });

  test.describe('who may review (canReview)', () => {
    const PARTY = '0193a8c0-0000-7000-8000-0000000000e4';
    const CREATED = '0193a8c0-0000-7000-8000-0000000000e5';
    const reviewUrl = (agreement: string) =>
      `agreement-verifications/${VEHICLE}/${agreement}`;
    const accessNote = (page: Page) => page.locator('[data-access-note]');
    const actions = (page: Page) =>
      page.getByRole('button', { name: /^(Verify|Reject)$/ });

    test.beforeEach(() => {
      // The admin is the operator of one, and created the other.
      api.agreements.push(
        anEntry(PARTY, '51C44444', {
          operatorType: 'USER',
          operatorOrganizationId: null,
          operatorUserId: ADMIN.id,
          submittedAt: '2026-02-23T03:00:00+00:00',
        }),
        anEntry(CREATED, '51C55555', {
          submittedAt: '2026-02-24T03:00:00+00:00',
        }),
      );
      api.agreementCreators.set(CREATED, ADMIN.id);
    });

    test('the queue offers Review only where the API allows it', async ({
      page,
    }) => {
      await openQueue(page);
      const row = (plate: string) => records(page).filter({ hasText: plate });
      await expect(
        row('51C11111').getByRole('link', {
          name: 'Review the lease agreement of 51C11111',
        }),
      ).toBeVisible();
      await expect(row('51C11111').locator('[data-access-note]')).toHaveCount(
        0,
      );
      for (const plate of ['51C44444', '51C55555']) {
        await expect(
          row(plate).getByRole('link', {
            name: `View the lease agreement of ${plate}`,
          }),
        ).toBeVisible();
        await expect(row(plate).locator('[data-access-note]')).toContainText(
          'You cannot review this agreement',
        );
      }
      expect(api.verificationRequests.every((r) => r.method === 'GET')).toBe(
        true,
      );
    });

    test('an eligible admin sees Verify and Reject, from the queue and by direct link', async ({
      page,
    }) => {
      await openReview(page, '51C11111');
      await expect(actions(page)).toHaveCount(2);
      await expect(accessNote(page)).toHaveCount(0);

      const queue = queueReads(api);
      await page.goto(reviewUrl(SECOND));
      await expect(page.locator('.summary')).toContainText(
        'Pending verification',
      );
      await expect(actions(page)).toHaveCount(2);
      // The direct link reads the detail only, never the queue.
      expect(detailReads(api, SECOND)).toBe(1);
      expect(queueReads(api)).toBe(queue);
    });

    test('an ineligible admin sees the agreement and why, with no action and nothing sent', async ({
      page,
    }) => {
      await openQueue(page);
      await page
        .getByRole('link', { name: 'View the lease agreement of 51C44444' })
        .click();
      await expect(page.locator('.summary')).toContainText(
        'Pending verification',
      );
      await expect(accessNote(page)).toContainText(
        'you created it, or you (or an organization you belong to) are a party to it',
      );
      await expect(actions(page)).toHaveCount(0);

      // The creator, opened directly: the same answer.
      await page.goto(reviewUrl(CREATED));
      await expect(page.locator('.summary')).toContainText(
        'Pending verification',
      );
      await expect(accessNote(page)).toContainText(
        'You cannot review this agreement',
      );
      await expect(actions(page)).toHaveCount(0);
      expect(
        api.verificationRequests.filter((r) => r.method === 'POST'),
      ).toHaveLength(0);
    });

    test('a missing or invalid canReview offers nothing, in the queue and the detail', async ({
      page,
    }) => {
      api.canReviewOverrides.set(FIRST, 'omit');
      api.canReviewOverrides.set(SECOND, 'yes');
      await openQueue(page);
      for (const plate of ['51C11111', '51C22222']) {
        const row = records(page).filter({ hasText: plate });
        await expect(
          row.getByRole('link', {
            name: `View the lease agreement of ${plate}`,
          }),
        ).toBeVisible();
        await expect(row.locator('[data-access-note]')).toContainText(
          'could not be confirmed',
        );
      }
      await page.goto(reviewUrl(FIRST));
      await expect(page.locator('.summary')).toContainText(
        'Pending verification',
      );
      await expect(accessNote(page)).toContainText('could not be confirmed');
      await expect(actions(page)).toHaveCount(0);
      expect(
        api.verificationRequests.filter((r) => r.method === 'POST'),
      ).toHaveLength(0);
    });
  });

  test('explains an owner change and suggests rejecting instead', async ({
    page,
  }) => {
    api.ownerChanged.add(FIRST);
    await openReview(page);
    await page.getByRole('button', { name: 'Verify', exact: true }).click();
    await dialog(page)
      .getByRole('button', { name: 'Verify agreement' })
      .click();

    await expect(notice(page)).toContainText('Reject it instead.');
    await expect(dialog(page)).toBeHidden();
    // Rejecting is still possible.
    await page.getByRole('button', { name: 'Reject', exact: true }).click();
    await dialog(page)
      .getByLabel('Reason (required)')
      .fill('The owner has changed');
    await dialog(page)
      .getByRole('button', { name: 'Reject agreement' })
      .click();
    await expect(notice(page)).toContainText('Agreement rejected.');
  });

  test('a lost verify reply is reconciled with the agreement, never resent', async ({
    page,
  }) => {
    api.verificationFailures.push({ on: 'verify', status: 0, applied: true });
    await openReview(page);
    const queue = queueReads(api);
    const reads = detailReads(api, FIRST);
    await page.getByRole('button', { name: 'Verify', exact: true }).click();
    await dialog(page)
      .getByRole('button', { name: 'Verify agreement' })
      .click();

    await expect(notice(page)).toHaveAttribute('data-notice', 'verified');
    await expect(notice(page)).toHaveText(
      'The reply was lost, but the agreement read again shows your verification: it is now Active.',
    );
    await expect(page.locator('.summary')).toContainText('Active');
    expect(posts(api, reviewPath(FIRST, 'verify'))).toHaveLength(1);
    // One read of the agreement; the queue is not scanned.
    expect(detailReads(api, FIRST)).toBe(reads + 1);
    expect(queueReads(api)).toBe(queue);
  });

  test('a lost reject reply is reconciled with the agreement, never resent', async ({
    page,
  }) => {
    api.verificationFailures.push({ on: 'reject', status: 502, applied: true });
    await openReview(page);
    const queue = queueReads(api);
    await page.getByRole('button', { name: 'Reject', exact: true }).click();
    await dialog(page).getByLabel('Reason (required)').fill('Missing papers');
    await dialog(page)
      .getByRole('button', { name: 'Reject agreement' })
      .click();

    await expect(notice(page)).toHaveAttribute('data-notice', 'rejected');
    await expect(notice(page)).toContainText('shows your rejection');
    await expect(page.locator('section[data-section="review"]')).toContainText(
      'Missing papers',
    );
    expect(posts(api, reviewPath(FIRST, 'reject'))).toHaveLength(1);
    expect(queueReads(api)).toBe(queue);
  });

  test('another reviewer’s decision is never shown as this one’s success', async ({
    page,
  }) => {
    api.verificationFailures.push({ on: 'verify', status: 0 });
    await openReview(page);
    // Meanwhile another administrator rejects it.
    const index = api.agreements.findIndex((e) => e.item.id === FIRST);
    api.agreements[index] = {
      ...api.agreements[index],
      item: {
        ...api.agreements[index].item,
        status: 'REJECTED',
        verifiedAt: '2026-12-15T08:00:00+00:00',
        verifiedByUserId: '0193a8c0-0000-7000-8000-0000000000a9',
        rejectionReason: 'Duplicate',
      },
    };
    await page.getByRole('button', { name: 'Verify', exact: true }).click();
    await dialog(page)
      .getByRole('button', { name: 'Verify agreement' })
      .click();

    await expect(notice(page)).toHaveAttribute('data-notice', 'other-status');
    await expect(notice(page)).toContainText(
      'The agreement read again is Rejected, not verified by you',
    );
    await expect(page.locator('main')).not.toContainText('Agreement verified');
    await expect(
      page.getByRole('button', { name: 'Verify', exact: true }),
    ).toHaveCount(0);
  });

  test('when the agreement cannot be read: unknown, then Check again reads only', async ({
    page,
  }) => {
    await openReview(page);
    api.verificationFailures.push(
      { on: 'verify', status: 0, applied: true },
      { on: 'detail', status: 503 },
    );
    const queue = queueReads(api);
    const reads = detailReads(api, FIRST);
    await page.getByRole('button', { name: 'Verify', exact: true }).click();
    await dialog(page)
      .getByRole('button', { name: 'Verify agreement' })
      .click();

    await expect(notice(page)).toHaveAttribute('data-notice', 'unknown');
    await expect(notice(page)).toContainText(
      'may or may not have been verified',
    );
    await expect(
      page.getByRole('button', { name: 'Verify', exact: true }),
    ).toHaveCount(0);

    await page.getByRole('button', { name: 'Check again' }).click();
    // While it reads, "checking" shows beside the previous notice: wait for
    // the outcome, then it is the only notice left.
    await expect(page.locator('[data-notice="verified"]')).toBeVisible();
    await expect(notice(page)).toHaveCount(1);
    expect(detailReads(api, FIRST)).toBe(reads + 2);
    expect(posts(api, reviewPath(FIRST, 'verify'))).toHaveLength(1);
    expect(queueReads(api)).toBe(queue);
  });

  test('opens a reviewed agreement as it is, and an unknown one as not found', async ({
    page,
  }) => {
    api.agreements.push(
      anEntry('0193a8c0-0000-7000-8000-0000000000e4', '51C44444', {
        status: 'ACTIVE',
        verifiedAt: '2026-12-01T08:00:00+00:00',
        verifiedByUserId: '0193a8c0-0000-7000-8000-0000000000a9',
      }),
    );
    await openQueue(page);
    await page.goto(
      `agreement-verifications/${VEHICLE}/0193a8c0-0000-7000-8000-0000000000e4`,
    );
    await expect(page.locator('.summary')).toContainText('Active');
    await expect(page.locator('.summary')).toContainText(
      'Not waiting for verification.',
    );
    await expect(
      page.getByRole('button', { name: 'Verify', exact: true }),
    ).toHaveCount(0);

    // Another vehicle's id with this agreement: 404 Agreement.NotFound.
    const otherVehicle = '0193a8c0-0000-7000-8000-0000000000f9';
    api.agreements.push({
      ...anEntry('0193a8c0-0000-7000-8000-0000000000e5', '51C55555'),
      vehicleId: otherVehicle,
    });
    await page.goto(`agreement-verifications/${otherVehicle}/${FIRST}`);
    await expect(
      page.getByRole('heading', { name: 'Agreement not found' }),
    ).toBeVisible();
  });

  test('a request that never arrived can be retried by choice', async ({
    page,
  }) => {
    api.verificationFailures.push({ on: 'reject', status: 503 });
    await openReview(page);
    await page.getByRole('button', { name: 'Reject', exact: true }).click();
    await dialog(page).getByLabel('Reason (required)').fill('Missing papers');
    await dialog(page)
      .getByRole('button', { name: 'Reject agreement' })
      .click();

    await expect(notice(page)).toHaveAttribute('data-notice', 'still-pending');
    expect(posts(api, reviewPath(FIRST, 'reject'))).toHaveLength(1);

    await page.getByRole('button', { name: 'Reject', exact: true }).click();
    await dialog(page)
      .getByRole('button', { name: 'Reject agreement' })
      .click();
    await expect(notice(page)).toContainText('Agreement rejected.');
    expect(posts(api, reviewPath(FIRST, 'reject'))).toHaveLength(2);
  });

  test('a failed queue is read again only on request', async ({ page }) => {
    api.verificationFailures.push({ on: 'queue', status: 503 });
    await signIn(page, 'login?returnUrl=%2Fagreement-verifications');
    await expect(
      page.getByRole('heading', { name: 'The queue could not be loaded' }),
    ).toBeVisible();
    expect(queueReads(api)).toBe(1);

    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(records(page)).toHaveCount(2);
    expect(queueReads(api)).toBe(2);
  });

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 375, height: 740 } });

    test('the queue and the review fit the screen', async ({ page }) => {
      const overflow = () =>
        page.evaluate(
          () =>
            document.documentElement.scrollWidth >
            document.documentElement.clientWidth,
        );
      await openQueue(page);
      expect(await overflow()).toBe(false);

      await page
        .getByRole('link', { name: 'Review the lease agreement of 51C11111' })
        .click();
      await expect(page.locator('section[data-section="owner"]')).toBeVisible();
      expect(await overflow()).toBe(false);

      await page.getByRole('button', { name: 'Reject', exact: true }).click();
      await expect(dialog(page).getByLabel('Reason (required)')).toBeVisible();
      expect(await overflow()).toBe(false);
    });
  });
});
