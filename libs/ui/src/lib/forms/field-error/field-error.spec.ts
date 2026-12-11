import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FieldError, fieldErrorId } from './field-error';

@Component({
  imports: [FieldError],
  template: `
    <label for="org-name">Name</label>
    <input
      id="org-name"
      [attr.aria-invalid]="!!error()"
      [attr.aria-describedby]="error() ? describedBy : null"
    />
    <fp-ui-field-error fieldId="org-name" [message]="error()" />
  `,
})
class HostComponent {
  readonly describedBy = fieldErrorId('org-name');
  readonly error = signal<string | null>(null);
}

describe('FieldError', () => {
  it('renders nothing without a message', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.field-error')).toBeNull();
    expect(el.querySelector('input')?.getAttribute('aria-invalid')).toBe(
      'false',
    );
    expect(el.querySelector('input')?.hasAttribute('aria-describedby')).toBe(
      false,
    );
  });

  it('renders the message with the id the input refers to', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.componentInstance.error.set(
      'Tên tổ chức phải dài từ 2 đến 200 ký tự.',
    );
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const error = el.querySelector('.field-error');
    expect(error?.textContent?.trim()).toBe(
      'Tên tổ chức phải dài từ 2 đến 200 ký tự.',
    );
    expect(error?.id).toBe('org-name-error');
    const input = el.querySelector('input');
    expect(input?.getAttribute('aria-invalid')).toBe('true');
    expect(input?.getAttribute('aria-describedby')).toBe(error?.id);
    // The icon is decorative.
    expect(error?.querySelector('i')?.getAttribute('aria-hidden')).toBe('true');
  });
});
