import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { LoginPanel } from './login-panel';

@Component({
  imports: [LoginPanel],
  template: `
    <fp-ui-login-panel productName="FreightPlatform">
      <button type="button" class="retry">Try again</button>
    </fp-ui-login-panel>
  `,
})
class PanelWithAction {}

describe('LoginPanel', () => {
  async function render(inputs: Record<string, unknown> = {}) {
    const fixture = TestBed.createComponent(LoginPanel);
    fixture.componentRef.setInput('productName', 'FreightPlatform');
    fixture.componentRef.setInput('productLabel', 'Portal');
    for (const [key, value] of Object.entries(inputs)) {
      fixture.componentRef.setInput(key, value);
    }
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const submitted = vi.fn();
    fixture.componentInstance.submitted.subscribe(submitted);
    const input = (id: string) =>
      el.querySelector<HTMLInputElement>(`#${id}`) as HTMLInputElement;
    const type = async (id: string, value: string) => {
      input(id).value = value;
      input(id).dispatchEvent(new Event('input'));
      await fixture.whenStable();
    };
    const submit = async () => {
      el.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
      await fixture.whenStable();
    };
    return { fixture, el, submitted, input, type, submit };
  }

  it('renders labelled identifier and password fields with autocomplete hints', async () => {
    const { el, input } = await render();

    expect(el.querySelector('h1')?.textContent).toBe('Sign in');
    expect(el.querySelector('label[for="fp-login-identifier"]')).not.toBeNull();
    expect(input('fp-login-identifier').getAttribute('autocomplete')).toBe(
      'username',
    );
    expect(input('fp-login-password').type).toBe('password');
    expect(input('fp-login-password').getAttribute('autocomplete')).toBe(
      'current-password',
    );
  });

  it('validates required fields before submitting', async () => {
    const { el, submitted, submit, input } = await render();

    await submit();

    expect(submitted).not.toHaveBeenCalled();
    expect(input('fp-login-identifier').getAttribute('aria-invalid')).toBe(
      'true',
    );
    expect(el.querySelectorAll('.field-error')).toHaveLength(2);
  });

  it('emits the trimmed identifier and the password as typed', async () => {
    const { submitted, type, submit } = await render();
    await type('fp-login-identifier', '  dispatcher@example.test ');
    await type('fp-login-password', ' pass with spaces ');

    await submit();

    expect(submitted).toHaveBeenCalledWith({
      identifier: 'dispatcher@example.test',
      password: ' pass with spaces ',
    });
  });

  it('does not submit while busy', async () => {
    const { el, submitted, type, fixture } = await render({ busy: true });
    await type('fp-login-identifier', 'a@example.test');
    await type('fp-login-password', 'pw');

    el.querySelector('form')?.dispatchEvent(new Event('submit'));
    await fixture.whenStable();

    expect(submitted).not.toHaveBeenCalled();
    expect(
      el.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled,
    ).toBe(true);
  });

  it('shows an error as an alert and clears the password', async () => {
    const { fixture, el, type, input } = await render();
    await type('fp-login-identifier', 'a@example.test');
    await type('fp-login-password', 'wrong-password');

    fixture.componentRef.setInput(
      'error',
      'The identifier or password is incorrect.',
    );
    await fixture.whenStable();

    expect(el.querySelector('[role="alert"]')?.textContent).toContain(
      'incorrect',
    );
    expect(input('fp-login-password').value).toBe('');
    expect(input('fp-login-identifier').value).toBe('a@example.test');
  });

  it('shows a notice such as an expired session', async () => {
    const { el } = await render({ notice: 'Your session has ended.' });

    expect(el.querySelector('[role="status"]')?.textContent).toContain(
      'Your session has ended.',
    );
  });

  it('shows projected actions under the messages, outside the form', async () => {
    const fixture = TestBed.createComponent(PanelWithAction);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;

    const action = el.querySelector('.supplement button.retry');
    expect(action?.textContent).toBe('Try again');
    expect(action?.closest('form')).toBeNull();
  });

  it('renders no empty action area without projected content', async () => {
    const { el } = await render();

    expect(el.querySelector('.supplement')?.childElementCount).toBe(0);
  });
});
