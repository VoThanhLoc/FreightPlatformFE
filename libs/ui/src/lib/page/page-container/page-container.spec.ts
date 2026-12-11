import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PageContainer } from './page-container';

@Component({
  imports: [PageContainer],
  template: `
    <fp-ui-page-container heading="Vehicles" description="All vehicles">
      <button pageActions type="button">Add</button>
      <p class="body-content">Body</p>
    </fp-ui-page-container>
  `,
})
class HostPage {}

describe('PageContainer', () => {
  it('renders heading, description, actions and body', async () => {
    const fixture = TestBed.createComponent(HostPage);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('h1')?.textContent).toBe('Vehicles');
    expect(el.querySelector('.description')?.textContent).toBe('All vehicles');
    expect(el.querySelector('.actions button')?.textContent).toBe('Add');
    expect(el.querySelector('.body .body-content')?.textContent).toBe('Body');
  });

  it('omits the description when none is given', async () => {
    const fixture = TestBed.createComponent(PageContainer);
    fixture.componentRef.setInput('heading', 'Dashboard');
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('h1')?.textContent).toBe('Dashboard');
    expect(el.querySelector('.description')).toBeNull();
  });
});
