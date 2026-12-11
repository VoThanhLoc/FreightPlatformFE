import { TestBed } from '@angular/core/testing';
import { StatusTag, statusSeverity } from './status-tag';

describe('StatusTag', () => {
  async function render(inputs: Record<string, unknown>) {
    const fixture = TestBed.createComponent(StatusTag);
    for (const [key, value] of Object.entries(inputs)) {
      fixture.componentRef.setInput(key, value);
    }
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  it.each([
    ['ACTIVE', 'success'],
    ['ACCEPTED', 'success'],
    ['VERIFIED', 'success'],
    ['PENDING', 'info'],
    ['PENDING_UPLOAD', 'info'],
    ['SUSPENDED', 'warn'],
    ['REJECTED', 'danger'],
    ['CLOSED', 'secondary'],
    ['REMOVED', 'secondary'],
    ['REVOKED', 'secondary'],
    ['EXPIRED', 'secondary'],
    ['ARCHIVED', 'secondary'],
    ['SOMETHING_NEW', 'secondary'],
  ])('shows %s with the %s severity', async (status, severity) => {
    expect(statusSeverity(status)).toBe(severity);
    const el = await render({ status });
    const tag = el.querySelector('.p-tag');
    expect(tag?.textContent?.trim()).toBe(status);
    expect(tag?.className).toContain(`p-tag-${severity}`);
  });

  it('shows a label instead of the code, keeping the code as data', async () => {
    const el = await render({ status: 'SUSPENDED', label: 'Tạm ngưng' });
    expect(el.querySelector('.p-tag')?.textContent?.trim()).toBe('Tạm ngưng');
    expect(el.querySelector('[data-status]')?.getAttribute('data-status')).toBe(
      'SUSPENDED',
    );
  });

  it('lets the caller override the severity', async () => {
    const el = await render({ status: 'Active', severity: 'success' });
    expect(el.querySelector('.p-tag')?.className).toContain('p-tag-success');
  });
});
