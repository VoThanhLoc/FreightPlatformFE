import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { EmptyState } from './empty-state';

@Component({
  imports: [EmptyState],
  template: `
    <fp-ui-empty-state
      icon="pi pi-truck"
      heading="No vehicles"
      message="Nothing yet."
    >
      <button type="button">Create</button>
    </fp-ui-empty-state>
  `,
})
class HostPage {}

describe('EmptyState', () => {
  it('renders icon, heading, message and projected actions', async () => {
    const fixture = TestBed.createComponent(HostPage);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('.state-icon i')?.className).toBe('pi pi-truck');
    expect(el.querySelector('h2')?.textContent).toBe('No vehicles');
    expect(el.querySelector('.state-message')?.textContent).toBe(
      'Nothing yet.',
    );
    expect(el.querySelector('.state-actions button')?.textContent).toBe(
      'Create',
    );
  });

  it('uses the default icon and omits an empty message', async () => {
    const fixture = TestBed.createComponent(EmptyState);
    fixture.componentRef.setInput('heading', 'Empty');
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('.state-icon i')?.className).toBe('pi pi-inbox');
    expect(el.querySelector('.state-message')).toBeNull();
  });
});
