import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ConfirmDialog } from './confirm-dialog';

@Component({
  imports: [ConfirmDialog],
  template: `
    <fp-ui-confirm-dialog
      [(open)]="open"
      heading="Remove member?"
      message="Tran Thi B will lose access to Acme Logistics."
      confirmLabel="Remove"
      cancelLabel="Keep"
      [danger]="true"
      [busy]="busy()"
      (confirmed)="confirmed = confirmed + 1"
      (cancelled)="cancelled = cancelled + 1"
    />
  `,
})
class HostComponent {
  readonly open = signal(false);
  readonly busy = signal(false);
  confirmed = 0;
  cancelled = 0;
}

describe('ConfirmDialog', () => {
  async function render(open = true) {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.componentInstance.open.set(open);
    await fixture.whenStable();
    const root = () => document.body;
    const dialog = () =>
      root().querySelector<HTMLElement>('.p-dialog[role="alertdialog"]');
    const button = (selector: string) =>
      root().querySelector<HTMLButtonElement>(`button${selector}`);
    return { fixture, host: fixture.componentInstance, dialog, button };
  }

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('renders nothing while closed', async () => {
    const { dialog } = await render(false);
    expect(dialog()).toBeNull();
  });

  it('shows an accessible modal with the heading, message and both actions', async () => {
    const { dialog, button } = await render();
    const element = dialog();
    expect(element).not.toBeNull();
    expect(element?.getAttribute('aria-modal')).toBe('true');
    const labelledBy = element?.getAttribute('aria-labelledby');
    expect(
      labelledBy && document.getElementById(labelledBy)?.textContent?.trim(),
    ).toBe('Remove member?');
    expect(element?.textContent).toContain(
      'Tran Thi B will lose access to Acme Logistics.',
    );
    expect(button('.cancel')?.textContent?.trim()).toBe('Keep');
    expect(button('.confirm')?.textContent?.trim()).toBe('Remove');
    expect(button('.confirm')?.className).toContain('p-button-danger');
    // The host element is not a second dialog for assistive technology.
    expect(document.querySelector('p-dialog')?.hasAttribute('role')).toBe(
      false,
    );
    // Cancel comes before Confirm, so focus never lands on the destructive action first.
    const buttons = Array.from(element?.querySelectorAll('button') ?? []);
    expect(buttons.map((b) => b.className.includes('cancel'))).toEqual([
      true,
      false,
    ]);
  });

  it('emits confirmed and leaves closing to the page', async () => {
    const { fixture, host, button } = await render();
    button('.confirm')?.click();
    await fixture.whenStable();
    expect(host.confirmed).toBe(1);
    expect(host.open()).toBe(true);
  });

  it('closes and emits cancelled on Cancel', async () => {
    const { fixture, host, button } = await render();
    button('.cancel')?.click();
    await fixture.whenStable();
    expect(host.cancelled).toBe(1);
    expect(host.open()).toBe(false);
  });

  it('cancels on Escape', async () => {
    const { fixture, host, button } = await render();
    button('.cancel')?.focus();
    button('.cancel')?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    await fixture.whenStable();
    expect(host.open()).toBe(false);
    expect(host.cancelled).toBe(1);
  });

  it('cannot be dismissed or confirmed again while busy', async () => {
    const { fixture, host, button } = await render();
    host.busy.set(true);
    await fixture.whenStable();
    expect(button('.cancel')?.disabled).toBe(true);
    expect(button('.confirm')?.disabled).toBe(true);
    button('.cancel')?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    await fixture.whenStable();
    expect(host.open()).toBe(true);
    expect(host.cancelled).toBe(0);
  });
});
