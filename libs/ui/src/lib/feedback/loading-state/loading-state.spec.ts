import { TestBed } from '@angular/core/testing';
import { LoadingState } from './loading-state';

describe('LoadingState', () => {
  it('announces a default loading message with a spinner', async () => {
    const fixture = TestBed.createComponent(LoadingState);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('[role="status"]')).not.toBeNull();
    expect(el.querySelector('p-progress-spinner')).not.toBeNull();
    expect(el.textContent).toContain('Loading…');
  });

  it('renders a custom message', async () => {
    const fixture = TestBed.createComponent(LoadingState);
    fixture.componentRef.setInput('message', 'Loading shipments…');
    await fixture.whenStable();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Loading shipments…',
    );
  });
});
