// @vitest-environment node
// UK payroll figures: the tax year, the period number, the year-to-date sums
// and the "Employee YTD" file with the columns of the sheet it replaces.
import { describe, expect, it } from 'vitest';
import {
  EMPLOYEE_YTD_HEADER, EMPTY_UK_FIGURES, employeeYtdCsv, periodNumber, runFrequency, taxYearOf, ukDeductions, yearToDate,
  type UkFigures, type UkPayslip,
} from '@/lib/ukPayroll';

const figures = (over: Partial<UkFigures> = {}): UkFigures => ({ ...EMPTY_UK_FIGURES, ...over });
const slip = (over: Partial<UkPayslip> = {}): UkPayslip => ({
  userId: 'u1', name: 'Elena Rossi', payDate: '2026-11-30', periodStart: '2026-11-01', periodEnd: '2026-11-30',
  grossPay: 3000, taxPaid: 400, expensesClaim: 0, figures: figures(), ...over,
});

describe('the tax year', () => {
  it('runs from 6 April to 5 April', () => {
    expect(taxYearOf('2026-11-30')).toEqual({ start: '2026-04-06', end: '2027-04-05', label: '2026/27' });
    expect(taxYearOf('2026-04-05').label).toBe('2025/26');
    expect(taxYearOf('2026-04-06').label).toBe('2026/27');
    expect(taxYearOf('2027-01-15').label).toBe('2026/27');
  });
});

describe('the period number', () => {
  it('is the tax month for a monthly pay day', () => {
    expect(periodNumber('2026-04-30', 'monthly')).toBe(1);
    expect(periodNumber('2026-05-05', 'monthly')).toBe(1);
    expect(periodNumber('2026-05-06', 'monthly')).toBe(2);
    expect(periodNumber('2026-11-30', 'monthly')).toBe(8);
    expect(periodNumber('2027-04-05', 'monthly')).toBe(12);
  });

  it('is the tax week for a weekly pay day', () => {
    expect(periodNumber('2026-04-06', 'weekly')).toBe(1);
    expect(periodNumber('2026-04-12', 'weekly')).toBe(1);
    expect(periodNumber('2026-04-13', 'weekly')).toBe(2);
    expect(periodNumber('2027-04-05', 'weekly')).toBe(53);
  });

  it('tells how often a run pays from the length of its period', () => {
    expect(runFrequency('2026-11-01', '2026-11-30')).toBe('monthly');
    expect(runFrequency('2026-11-02', '2026-11-08')).toBe('weekly');
    expect(runFrequency('2026-11-02', '2026-11-15')).toBe('weekly');
    expect(runFrequency('2026-11-16', '2026-11-30')).toBe('monthly');
  });
});

describe('what is taken off the pay', () => {
  it('is the employee’s own NI, pension and loan payments, never the employer’s', () => {
    expect(ukDeductions(figures({ employeeNi: 210.4, employeePension: 150, studentLoan: 45, postgraduateLoan: 20, employerNi: 380, employerPension: 90 }))).toBe(425.4);
    expect(ukDeductions(figures())).toBe(0);
  });
});

describe('the year to date', () => {
  const earlier = [
    slip({ payDate: '2026-04-30', periodStart: '2026-04-01', periodEnd: '2026-04-30', grossPay: 3000, taxPaid: 400, figures: figures({ taxablePay: 3000, nicablePay: 3000, employeeNi: 200, employerNi: 380, employeePension: 150, employerPension: 90, studentLoan: 40, ssp: 0, atLel: 542, lelToPt: 506, ptToUel: 1952 }) }),
    slip({ payDate: '2026-05-29', periodStart: '2026-05-01', periodEnd: '2026-05-31', grossPay: 3200, taxPaid: 440, expensesClaim: 60, figures: figures({ taxablePay: 3200, nicablePay: 3200, employeeNi: 216, employerNi: 410, employeePension: 160, employerPension: 96, studentLoan: 58, ssp: 118.75, mileageClaim: 45, atLel: 542, lelToPt: 506, ptToUel: 2152 }) }),
    // Last tax year: never counted.
    slip({ payDate: '2026-03-31', periodStart: '2026-03-01', periodEnd: '2026-03-31', grossPay: 9999, taxPaid: 999, figures: figures({ taxablePay: 9999, employeeNi: 999 }) }),
    // Somebody else.
    slip({ userId: 'u2', name: 'Tom Okafor', payDate: '2026-05-29', grossPay: 1000, taxPaid: 50 }),
  ];

  it('adds up one person’s payslips of the tax year, up to and including the pay day asked for', () => {
    const ytd = yearToDate(earlier, 'u1', '2026-05-29');
    expect(ytd).toMatchObject({
      grossPay: 6200, taxPaid: 840, taxablePay: 6200, nicablePay: 6200, employeeNi: 416, employerNi: 790,
      employeePension: 310, employerPension: 186, studentLoan: 98, ssp: 118.75, mileageClaim: 45, expensesClaim: 60,
      atLel: 1084, lelToPt: 1012, ptToUel: 4104, payslips: 2,
    });
  });

  it('leaves out what was paid after that day', () => {
    expect(yearToDate(earlier, 'u1', '2026-04-30')).toMatchObject({ grossPay: 3000, taxPaid: 400, payslips: 1 });
  });

  it('is nothing for somebody with no payslip this tax year', () => {
    expect(yearToDate(earlier, 'nobody', '2026-05-29')).toMatchObject({ grossPay: 0, taxPaid: 0, payslips: 0 });
  });
});

describe('the Employee YTD file', () => {
  it('has exactly the columns of the sheet, in its order', () => {
    expect(EMPLOYEE_YTD_HEADER.join(',')).toBe(
      'Payroll ID,Employee Name,Current Gross Pay,Gross Pay YTD,Taxable Pay YTD,Current Tax Paid,Tax Paid YTD,YTD figures upto period number,Student Loan Payment,SMP YTD,SSP YTD,OSPP YTD,ASPP YTD,SAP YTD,Employee Pension Contribution,Employer Pension Contribution,Mileage Claim,Expenses Claim,NI Category,NIC-able Pay YTD,Employee NI YTD,Employer NI YTD,At LEL,LEL To PT,PT To UEL,PostGraduate Loan Payment,SNCP YTD,SPBPYTD,SPBPYTDNIRE',
    );
  });

  it('writes one row for each person of the run: this pay day’s figures and the year to date', () => {
    const april = slip({ payDate: '2026-04-30', periodStart: '2026-04-01', periodEnd: '2026-04-30', grossPay: 3000, taxPaid: 400, figures: figures({ payrollId: '7', taxablePay: 3000, nicablePay: 3000, employeeNi: 200, employerNi: 380, employeePension: 150, employerPension: 90, studentLoan: 40, atLel: 542, lelToPt: 506, ptToUel: 1952 }) });
    const may = slip({ payDate: '2026-05-29', periodStart: '2026-05-01', periodEnd: '2026-05-31', grossPay: 3200, taxPaid: 440, expensesClaim: 60, figures: figures({ payrollId: '7', niCategory: 'A', taxablePay: 3200, nicablePay: 3200, employeeNi: 216, employerNi: 410, employeePension: 160, employerPension: 96, studentLoan: 58, ssp: 118.75, mileageClaim: 45, atLel: 542, lelToPt: 506, ptToUel: 2152 }) });
    const lines = employeeYtdCsv([may], [april, may]).split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe('7,Elena Rossi,3200.00,6200.00,6200.00,440.00,840.00,2,98.00,0.00,118.75,0.00,0.00,0.00,310.00,186.00,45.00,60.00,A,6200.00,416.00,790.00,1084.00,1012.00,4104.00,0.00,0.00,0.00,0.00');
  });

  it('quotes a name with a comma, and cannot be made to run a formula', () => {
    const odd = slip({ name: 'Rossi, Elena', figures: figures({ payrollId: '=1+1' }) });
    const line = employeeYtdCsv([odd], [odd]).split('\r\n')[1];
    expect(line.startsWith(`"'=1+1","Rossi, Elena",`)).toBe(true);
  });

  it('counts a person once when the run is also in the list of the year', () => {
    const one = slip({ payDate: '2026-04-30', periodStart: '2026-04-01', periodEnd: '2026-04-30' });
    const line = employeeYtdCsv([one], [one, { ...one }]).split('\r\n')[1];
    // 3000 this pay day, 3000 in the year so far: the same payslip given twice is not added twice.
    expect(line.split(',').slice(2, 4)).toEqual(['3000.00', '3000.00']);
  });
});
