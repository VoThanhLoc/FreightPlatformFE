import { FormControl } from '@angular/forms';
import { OrganizationTypes } from '@freight-platform/models';
import {
  collapseWhitespace,
  normalizableValidator,
  normalizeEmail,
  normalizeOrganizationCode,
  normalizeOrganizationName,
  normalizeOrganizationType,
  normalizePhoneNumber,
  normalizeTaxCode,
  requiredText,
} from './organization-fields';

// Cases follow the API's rules (Organization.NormalizeCode,
// OrganizationDetails.TryCreate, ContactIdentifiers).

describe('normalizeOrganizationCode', () => {
  it.each([
    ['acme', 'ACME'],
    ['  acme-logistics ', 'ACME-LOGISTICS'],
    ['A1B', 'A1B'],
    ['a-b-c', 'A-B-C'],
    ['X'.repeat(32), 'X'.repeat(32)],
    ['2024-FREIGHT', '2024-FREIGHT'],
  ])('accepts %j as %j', (input, expected) => {
    expect(normalizeOrganizationCode(input)).toBe(expected);
  });

  it.each([
    ['', 'empty'],
    ['   ', 'blank'],
    ['AB', 'too short'],
    ['X'.repeat(33), 'too long'],
    ['-ACME', 'leading dash'],
    ['ACME-', 'trailing dash'],
    ['AC--ME', 'consecutive dashes'],
    ['AC ME', 'inner space'],
    ['AC_ME', 'underscore'],
    ['CÔNGTY', 'non-ASCII letter'],
    ['ACME.VN', 'dot'],
  ])('refuses %j (%s)', (input) => {
    expect(normalizeOrganizationCode(input)).toBeNull();
  });
});

describe('normalizeOrganizationName', () => {
  it('collapses whitespace as the API does', () => {
    expect(collapseWhitespace('  Công ty \t  Vận\n tải  ')).toBe(
      'Công ty Vận tải',
    );
    expect(normalizeOrganizationName('  Acme   Logistics ')).toBe(
      'Acme Logistics',
    );
  });

  it('accepts 2 to 200 characters after collapsing', () => {
    expect(normalizeOrganizationName('AB')).toBe('AB');
    expect(normalizeOrganizationName('x'.repeat(200))).toBe('x'.repeat(200));
    // 210 characters typed, 200 once the extra spaces go.
    expect(
      normalizeOrganizationName(
        `${'x'.repeat(100)}${' '.repeat(11)}${'y'.repeat(99)}`,
      ),
    ).toHaveLength(200);
  });

  it.each(['', '   ', 'A', ' A ', 'x'.repeat(201)])('refuses %j', (input) => {
    expect(normalizeOrganizationName(input)).toBeNull();
  });
});

describe('normalizeOrganizationType', () => {
  it.each(OrganizationTypes)('accepts %s', (type) => {
    expect(normalizeOrganizationType(type)).toBe(type);
    expect(normalizeOrganizationType(` ${type.toLowerCase()} `)).toBe(type);
  });

  it.each(['', 'PIRATE', 'SHIPPERS', 'TRANSPORT COMPANY'])(
    'refuses %j',
    (input) => {
      expect(normalizeOrganizationType(input)).toBeNull();
    },
  );
});

describe('normalizeTaxCode', () => {
  it.each([
    ['0101234567', '0101234567'],
    [' 0101 234 567 ', '0101234567'],
    ['0101234567-001', '0101234567-001'],
    ['ab-123', 'AB-123'],
    ['12345', '12345'],
    ['1'.repeat(20), '1'.repeat(20)],
  ])('accepts %j as %j', (input, expected) => {
    expect(normalizeTaxCode(input)).toBe(expected);
  });

  it.each(['1234', '1'.repeat(21), '0101.234567', '0101_234', 'MST:0101'])(
    'refuses %j',
    (input) => {
      expect(normalizeTaxCode(input)).toBeNull();
    },
  );
});

describe('normalizeEmail', () => {
  it.each([
    ['ops@acme.vn', 'ops@acme.vn'],
    ['  Ops.Team+freight@Acme.COM.vn ', 'ops.team+freight@acme.com.vn'],
    ['a@b.co', 'a@b.co'],
  ])('accepts %j as %j', (input, expected) => {
    expect(normalizeEmail(input)).toBe(expected);
  });

  it.each([
    ['ops@localhost', 'host without a dot'],
    ['ops@.acme.vn', 'host starting with a dot'],
    ['ops@acme.vn.', 'host ending with a dot'],
    ['ops@acme..vn', 'empty host label'],
    ['ops acme@acme.vn', 'whitespace'],
    ['ops@ac me.vn', 'whitespace in host'],
    ['acme.vn', 'no @'],
    ['@acme.vn', 'no local part'],
    ['ops@', 'no host'],
    ['a@b@acme.vn', 'two @'],
    ['.ops@acme.vn', 'local part starting with a dot'],
    ['ops.@acme.vn', 'local part ending with a dot'],
    ['o..ps@acme.vn', 'consecutive dots'],
    ['Ops <ops@acme.vn>', 'display name'],
    [`${'a'.repeat(250)}@b.vn`, 'longer than 254'],
  ])('refuses %j (%s)', (input) => {
    expect(normalizeEmail(input)).toBeNull();
  });
});

describe('normalizePhoneNumber', () => {
  it.each([
    ['+84901234567', '+84901234567'],
    ['+84 901 234 567', '+84901234567'],
    ['+84-901-234-567', '+84901234567'],
    ['+84 (901) 234.567', '+84901234567'],
    ['0084 901 234 567', '+84901234567'],
    ['+12345678', '+12345678'],
    ['+123456789012345', '+123456789012345'],
  ])('accepts %j as %j', (input, expected) => {
    expect(normalizePhoneNumber(input)).toBe(expected);
  });

  it.each([
    ['0901234567', 'national format'],
    ['84901234567', 'no + or 00'],
    ['+0901234567', 'leading zero after +'],
    ['+1234567', 'too short'],
    ['+1234567890123456', 'too long'],
    ['+84 901 234 56x', 'a letter'],
    ['+84\t901234567', 'a tab (not a supported separator)'],
    ['+84/901234567', 'a slash'],
    [`+84${' '.repeat(30)}901234567`, 'longer than 32 characters typed'],
  ])('refuses %j (%s)', (input) => {
    expect(normalizePhoneNumber(input)).toBeNull();
  });
});

describe('validators', () => {
  it('requiredText treats whitespace as empty', () => {
    expect(requiredText(new FormControl('  '))).toEqual({ required: true });
    expect(requiredText(new FormControl(' a '))).toBeNull();
  });

  it('normalizableValidator lets blank values through and flags refused ones', () => {
    const validator = normalizableValidator(normalizeTaxCode);
    expect(validator(new FormControl(''))).toBeNull();
    expect(validator(new FormControl('   '))).toBeNull();
    expect(validator(new FormControl('12'))).toEqual({ format: true });
    expect(validator(new FormControl('0101234567'))).toBeNull();
  });
});
