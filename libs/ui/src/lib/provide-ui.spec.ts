import { TestBed } from '@angular/core/testing';
import { PrimeNG } from 'primeng/config';
import { provideUi } from './provide-ui';

describe('provideUi', () => {
  it('configures PrimeNG with a theme', () => {
    TestBed.configureTestingModule({ providers: [provideUi()] });

    const primeng = TestBed.inject(PrimeNG);
    expect(primeng.theme()).toBeTruthy();
  });
});
