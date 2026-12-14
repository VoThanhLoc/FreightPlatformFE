import { HttpTestingController } from '@angular/common/http/testing';
import { Component, signal, viewChild } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
  provideAuthTesting,
  signInForTest,
} from '@freight-platform/auth/testing';
import { VehicleAgreementType } from '@freight-platform/models';
import { aUser } from '@freight-platform/models/testing';
import {
  VehicleOperatorSelection,
  VehiclePartyRef,
} from './vehicle-agreement-operator';
import { VehicleAgreementOperatorField } from './vehicle-agreement-operator-field';

const VEHICLE = '0193a8c0-0000-7000-8000-0000000000f1';
const OWNER = '0193a8c0-0000-7000-8000-0000000000a2';
const OTHER = '0193a8c0-0000-7000-8000-0000000000a9';

@Component({
  imports: [VehicleAgreementOperatorField],
  template: `
    <fp-vehicle-agreement-operator-field
      [agreementType]="type()"
      [vehicleId]="vehicleId"
      [owner]="owner"
      [showErrors]="showErrors()"
      [(selection)]="selection"
    />
  `,
})
class Host {
  readonly type = signal<VehicleAgreementType>('OWNER_OPERATED');
  readonly vehicleId = VEHICLE;
  readonly owner: VehiclePartyRef = { type: 'USER', id: OWNER };
  readonly showErrors = signal(false);
  readonly selection = signal<VehicleOperatorSelection | null>(null);
  readonly field = viewChild.required(VehicleAgreementOperatorField);
}

describe('VehicleAgreementOperatorField', () => {
  let fixture: ComponentFixture<Host>;

  beforeEach(async () => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [provideAuthTesting()] });
    await signInForTest(aUser());
    fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
  });

  afterEach(() => TestBed.inject(HttpTestingController).verify());

  const el = () => fixture.nativeElement as HTMLElement;
  const host = () => fixture.componentInstance;
  const picker = () => el().querySelector('fp-vehicle-operator-picker');
  const error = () =>
    el().querySelector('.field-error')?.textContent?.trim() ?? null;

  it('OWNER_OPERATED: no picker, only a note, and nothing to object to', () => {
    expect(picker()).toBeNull();
    expect(el().querySelector('[data-owner-operated]')?.textContent).toContain(
      'tự khai thác',
    );
    host().showErrors.set(true);
    fixture.detectChanges();
    expect(host().field().error()).toBeNull();
    expect(error()).toBeNull();
  });

  it.each(['LEASE', 'AFFILIATION', 'SERVICE_CONTRACT'] as const)(
    '%s: shows the picker and requires an operator',
    (type) => {
      host().type.set(type);
      fixture.detectChanges();
      expect(picker()).not.toBeNull();
      expect(host().field().error()).toBe('required');
      // Not shown before a submit attempt.
      expect(error()).toBeNull();
      host().showErrors.set(true);
      fixture.detectChanges();
      expect(error()).toBe('Vui lòng chọn bên khai thác.');

      host().selection.set({ type: 'USER', userId: OTHER, fullName: 'Bình' });
      fixture.detectChanges();
      expect(host().field().error()).toBeNull();
      expect(error()).toBeNull();
    },
  );

  it('refuses the current owner as operator of another type', () => {
    host().type.set('LEASE');
    host().showErrors.set(true);
    host().selection.set({ type: 'USER', userId: OWNER, fullName: 'An' });
    fixture.detectChanges();
    expect(host().field().error()).toBe('owner');
    expect(error()).toContain('Bên khai thác phải khác chủ sở hữu.');
  });

  it('keeps a selection while OWNER_OPERATED is chosen, for switching back', () => {
    host().type.set('LEASE');
    host().selection.set({ type: 'USER', userId: OTHER, fullName: 'Bình' });
    fixture.detectChanges();
    host().type.set('OWNER_OPERATED');
    fixture.detectChanges();
    expect(picker()).toBeNull();
    host().type.set('AFFILIATION');
    fixture.detectChanges();
    expect(host().selection()?.type).toBe('USER');
    expect(el().querySelector('[data-selected]')?.textContent).toContain(
      'Bình',
    );
  });
});
