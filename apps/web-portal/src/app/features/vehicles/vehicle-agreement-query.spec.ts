import { convertToParamMap } from '@angular/router';
import {
  parseVehicleAgreementQuery,
  parseVehicleDetailTab,
  vehicleAgreementQueryParams,
} from './vehicle-agreement-query';

describe('vehicle agreement query', () => {
  const parse = (params: Record<string, string>) =>
    parseVehicleAgreementQuery(convertToParamMap(params));

  it('reads the agreements tab, in any case, and nothing else', () => {
    const tab = (value?: string) =>
      parseVehicleDetailTab(
        convertToParamMap(value === undefined ? {} : { tab: value }),
      );
    expect(tab()).toBe('overview');
    expect(tab('agreements')).toBe('agreements');
    expect(tab(' Agreements ')).toBe('agreements');
    expect(tab('ownership')).toBe('overview');
    expect(tab('')).toBe('overview');
  });

  it('reads every status the API knows, trimmed and upper-cased', () => {
    for (const status of [
      'DRAFT',
      'PENDING_VERIFICATION',
      'ACTIVE',
      'EXPIRED',
      'TERMINATED',
      'REJECTED',
    ]) {
      expect(parse({ agreementStatus: status }).status).toBe(status);
    }
    expect(parse({ agreementStatus: ' active ' }).status).toBe('ACTIVE');
  });

  it('falls back to every status and the first page for anything else', () => {
    expect(parse({})).toEqual({ status: null, page: 1 });
    expect(parse({ agreementStatus: 'SIGNED' }).status).toBeNull();
    for (const page of ['0', '-1', '1.5', 'abc', '100001', '']) {
      expect(parse({ agreementPage: page }).page).toBe(1);
    }
    expect(parse({ agreementPage: '100000' }).page).toBe(100_000);
    expect(parse({ agreementPage: '3' }).page).toBe(3);
  });

  it('writes the tab with only what is not a default', () => {
    expect(vehicleAgreementQueryParams({ status: null, page: 1 })).toEqual({
      tab: 'agreements',
    });
    expect(vehicleAgreementQueryParams({ status: 'EXPIRED', page: 4 })).toEqual(
      {
        tab: 'agreements',
        agreementStatus: 'EXPIRED',
        agreementPage: '4',
      },
    );
  });

  it('reads back what it writes', () => {
    const query = { status: 'TERMINATED' as const, page: 2 };
    expect(
      parse(vehicleAgreementQueryParams(query) as Record<string, string>),
    ).toEqual(query);
  });
});
