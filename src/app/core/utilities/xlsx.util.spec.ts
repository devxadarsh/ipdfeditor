import { readXlsx, writeXlsx } from './xlsx.util';

describe('xlsx utilities', () => {
  it('round-trips string and numeric cells', () => {
    const bytes = writeXlsx([
      {
        name: 'Extract',
        rows: [
          ['Name', 'Amount'],
          ['Alpha', 42],
          ['Beta', 7.5],
        ],
      },
    ]);
    const workbook = readXlsx(bytes);
    expect(workbook.sheets.length).toBe(1);
    expect(workbook.sheets[0].name).toBe('Extract');
    expect(workbook.sheets[0].rows[0]).toEqual(['Name', 'Amount']);
    expect(workbook.sheets[0].rows[1]).toEqual(['Alpha', '42']);
    expect(workbook.sheets[0].rows[2]).toEqual(['Beta', '7.5']);
  });

  it('escapes XML-sensitive cell text', () => {
    const bytes = writeXlsx([
      { name: 'Sheet1', rows: [['<tag> & "quote"']] },
    ]);
    const workbook = readXlsx(bytes);
    expect(workbook.sheets[0].rows[0][0]).toBe('<tag> & "quote"');
  });

  it('creates a fallback worksheet when empty', () => {
    const workbook = readXlsx(writeXlsx([]));
    expect(workbook.sheets.length).toBe(1);
    expect(workbook.sheets[0].rows[0][0]).toBe('No data extracted');
  });
});
