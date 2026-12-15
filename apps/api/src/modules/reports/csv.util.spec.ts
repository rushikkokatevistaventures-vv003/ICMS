import { escapeCsvCell, toCsv } from './csv.util';

describe('csv.util', () => {
  it('neutralizes formula injection characters and quotes commas/newlines', () => {
    expect(escapeCsvCell('=CMD("calc")')).toBe('"\'=CMD(""calc"")"');
    expect(escapeCsvCell('+SUM(A1:A2)')).toBe("'+SUM(A1:A2)");
    expect(escapeCsvCell('Hello, World')).toBe('"Hello, World"');
  });

  it('formats complete CSV with header and rows', () => {
    const csv = toCsv(
      ['Code', 'Name', 'Hours'],
      [
        ['PRJ-01', 'Core Platform', 12.5],
        ['PRJ-02', 'Client "Alpha"', 4],
      ],
    );
    expect(csv).toBe('Code,Name,Hours\r\nPRJ-01,Core Platform,12.5\r\nPRJ-02,"Client ""Alpha""",4');
  });
});
