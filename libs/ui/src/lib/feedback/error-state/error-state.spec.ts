import { TestBed } from '@angular/core/testing';
import { ErrorState } from './error-state';

describe('ErrorState', () => {
  async function render(inputs: Record<string, unknown> = {}) {
    const fixture = TestBed.createComponent(ErrorState);
    for (const [key, value] of Object.entries(inputs)) {
      fixture.componentRef.setInput(key, value);
    }
    await fixture.whenStable();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('renders an alert with the default heading and a retry button', async () => {
    const { el } = await render();

    expect(el.querySelector('[role="alert"]')).not.toBeNull();
    expect(el.querySelector('h2')?.textContent).toBe('Something went wrong');
    expect(el.querySelector('button')?.textContent?.trim()).toBe('Try again');
  });

  it('emits retry when the retry button is clicked', async () => {
    const { fixture, el } = await render({ message: 'Request failed.' });
    const retry = vi.fn();
    fixture.componentInstance.retry.subscribe(retry);

    el.querySelector('button')?.click();

    expect(el.querySelector('.state-message')?.textContent).toBe(
      'Request failed.',
    );
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('hides the retry button when retryLabel is null', async () => {
    const { el } = await render({ retryLabel: null });

    expect(el.querySelector('button')).toBeNull();
  });
});
