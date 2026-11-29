import type { MemberSummary } from '../types/mess';
import { getCurrentMonthLabel } from './messCalculations';

export type StatementCellTone =
  | 'index'
  | 'label'
  | 'labelTotal'
  | 'indexTotal'
  | 'coralHigh'
  | 'coralMid'
  | 'coralSoft'
  | 'pinkSoft'
  | 'mintSoft'
  | 'greenMed'
  | 'greenDue'
  | 'roseRefund';

export interface StatementRow {
  no: number;
  label: string;
  values: number[];
  decimals: 0 | 2 | 'auto';
  tones: StatementCellTone[];
  isTotalRow?: boolean;
}

export interface MonthlyStatementModel {
  bannerTitle: string;
  memberNames: string[];
  rows: StatementRow[];
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function formatExcelMonthBanner(now = new Date()): string {
  const month = now.toLocaleDateString('en-US', { month: 'long' });
  const year = now.getFullYear();
  return `${month} -${year}`;
}

export function buildStatementFilename(houseName: string, now = new Date()): string {
  const slug = (houseName || 'mess')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'mess';
  const monthSlug = getCurrentMonthLabel(now)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
  return `${slug}-${monthSlug}-statement.xlsx`;
}

function selectMealTones(values: number[]): StatementCellTone[] {
  if (values.length === 0) return [];
  const min = Math.min(...values);
  const max = Math.max(...values);
  return values.map((val) => {
    if (max === min) return val > 0 ? 'coralMid' : 'coralSoft';
    const ratio = (val - min) / (max - min);
    if (ratio >= 0.66) return 'coralHigh';
    if (ratio >= 0.33) return 'coralMid';
    return 'coralSoft';
  });
}

export function buildMonthlyStatementModel(
  summaries: MemberSummary[],
  now = new Date(),
): MonthlyStatementModel {
  const includedSummaries = summaries.filter(
    (s) =>
      s.member.active ||
      s.totalMeals > 0 ||
      s.totalContributed > 0 ||
      s.fixedBillsTotal > 0,
  );

  const memberNames = includedSummaries.map((s) => s.member.name);
  const hasAnyPaidFixedBills = includedSummaries.some((s) => s.fixedBillsPaidTotal > 0);

  const meals = includedSummaries.map((s) => s.totalMeals);
  const mealCosts = includedSummaries.map((s) => round2(s.mealCost));
  const bazars = includedSummaries.map((s) => round2(s.personalExpenseCredits));
  const deposits = includedSummaries.map((s) => round2(s.directDeposits));
  const paidBills = includedSummaries.map((s) => round2(s.fixedBillsPaidTotal));
  const totalGiven = includedSummaries.map((s) =>
    round2(s.totalContributed + s.fixedBillsPaidTotal),
  );
  const seatRents = includedSummaries.map((s) => round2(s.seatRent));
  const serviceCharges = includedSummaries.map((s) => round2(s.serviceCharge));
  const khalaBills = includedSummaries.map((s) => round2(s.khalaBill));
  const totalPayable = includedSummaries.map((s) =>
    round2(s.mealCost + s.fixedBillsTotal),
  );
  const netDues = includedSummaries.map((s, idx) =>
    round2(totalPayable[idx] - totalGiven[idx]),
  );

  const rows: StatementRow[] = [];
  let rowNo = 1;

  rows.push({
    no: rowNo++,
    label: 'মিল সংখ্যা',
    values: meals,
    decimals: 0,
    tones: selectMealTones(meals),
  });

  rows.push({
    no: rowNo++,
    label: 'খাবার বিল',
    values: mealCosts,
    decimals: 2,
    tones: mealCosts.map(() => 'mintSoft'),
  });

  rows.push({
    no: rowNo++,
    label: 'বাজার বাবদ খরচ',
    values: bazars,
    decimals: 'auto',
    tones: bazars.map((v) => (v <= 0 ? 'coralHigh' : 'mintSoft')),
  });

  rows.push({
    no: rowNo++,
    label: 'অগ্রিম জমা',
    values: deposits,
    decimals: 'auto',
    tones: deposits.map((v) => (v <= 0 ? 'coralHigh' : 'pinkSoft')),
  });

  if (hasAnyPaidFixedBills) {
    rows.push({
      no: rowNo++,
      label: 'পরিশোধিত বিল',
      values: paidBills,
      decimals: 'auto',
      tones: paidBills.map((v) => (v > 0 ? 'greenDue' : 'pinkSoft')),
    });
  }

  rows.push({
    no: rowNo++,
    label: 'মোট দেয়া হয়েছে',
    values: totalGiven,
    decimals: 'auto',
    tones: totalGiven.map((v) => (v <= 0 ? 'coralHigh' : 'pinkSoft')),
  });

  rows.push({
    no: rowNo++,
    label: 'সিট ভাড়া',
    values: seatRents,
    decimals: 'auto',
    tones: seatRents.map((v) => (v > 0 ? 'greenMed' : 'coralHigh')),
  });

  rows.push({
    no: rowNo++,
    label: 'সার্ভিস চার্জ',
    values: serviceCharges,
    decimals: 'auto',
    tones: serviceCharges.map(() => 'greenMed'),
  });

  rows.push({
    no: rowNo++,
    label: 'খালা বিল',
    values: khalaBills,
    decimals: 'auto',
    tones: khalaBills.map((v) => (v <= 0 ? 'coralHigh' : 'coralSoft')),
  });

  rows.push({
    no: rowNo++,
    label: 'মোট দিতে হবে',
    values: totalPayable,
    decimals: 2,
    tones: totalPayable.map(() => 'greenMed'),
  });

  rows.push({
    no: rowNo++,
    label: 'পাওনা',
    values: netDues,
    decimals: 'auto',
    tones: netDues.map((v) => (v < -0.005 ? 'roseRefund' : 'greenDue')),
    isTotalRow: true,
  });

  return {
    bannerTitle: formatExcelMonthBanner(now),
    memberNames,
    rows,
  };
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colIndexToLetter(colIndexZeroBased: number): string {
  let n = colIndexZeroBased + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

// Style indices in xl/styles.xml (cellXfs):
// 0: default
// 1: title banner (#CFEBFB, bold 14pt, center, medium border)
// 2: header (#5FD3F7, bold 11pt, center, thin border)
// 3: row index cell (#FDE8E8, bold 10pt, center, thin border)
// 4: row index total cell (#8ED19E, bold 11pt, center, thin border)
// 5: label cell (#FFFFFF, regular 11pt, left, thin border)
// 6: label total cell 'পাওনা' (#FFFFFF, bold 14pt, left, thin border)
// Data cell fills (numFmt 0 = integer/general, numFmt 2 = 0.00):
// 7: coralHigh (0)    | 8: coralHigh (0.00)
// 9: coralMid (0)     | 10: coralMid (0.00)
// 11: coralSoft (0)   | 12: coralSoft (0.00)
// 13: pinkSoft (0)    | 14: pinkSoft (0.00)
// 15: mintSoft (0)    | 16: mintSoft (0.00)
// 17: greenMed (0)    | 18: greenMed (0.00)
// 19: greenDue bold (0)   | 20: greenDue bold (0.00)
// 21: roseRefund bold (0) | 22: roseRefund bold (0.00)
function getDataCellStyleIndex(tone: StatementCellTone, useTwoDecimals: boolean): number {
  const offset = useTwoDecimals ? 1 : 0;
  switch (tone) {
    case 'coralHigh':
      return 7 + offset;
    case 'coralMid':
      return 9 + offset;
    case 'coralSoft':
      return 11 + offset;
    case 'pinkSoft':
      return 13 + offset;
    case 'mintSoft':
      return 15 + offset;
    case 'greenMed':
      return 17 + offset;
    case 'greenDue':
      return 19 + offset;
    case 'roseRefund':
      return 21 + offset;
    default:
      return 15 + offset;
  }
}

function buildStylesXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="5">
    <font><sz val="11"/><name val="Calibri"/><color rgb="FF000000"/></font>
    <font><b/><sz val="11"/><name val="Calibri"/><color rgb="FF000000"/></font>
    <font><b/><sz val="14"/><name val="Calibri"/><color rgb="FF000000"/></font>
    <font><b/><sz val="12"/><name val="Calibri"/><color rgb="FF000000"/></font>
    <font><sz val="10"/><name val="Calibri"/><color rgb="FF000000"/></font>
  </fonts>
  <fills count="13">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFCFEBFB"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF5FD3F7"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF8696B"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFA8B70"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF6A3A3"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFDE8E8"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF2F8F6"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF7CC68D"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFB7E1C1"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF8ED19E"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFECACA"/></patternFill></fill>
  </fills>
  <borders count="3">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FF1E293B"/></left>
      <right style="thin"><color rgb="FF1E293B"/></right>
      <top style="thin"><color rgb="FF1E293B"/></top>
      <bottom style="thin"><color rgb="FF1E293B"/></bottom>
      <diagonal/>
    </border>
    <border>
      <left style="medium"><color rgb="FF0F172A"/></left>
      <right style="medium"><color rgb="FF0F172A"/></right>
      <top style="medium"><color rgb="FF0F172A"/></top>
      <bottom style="medium"><color rgb="FF0F172A"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="23">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="2" fillId="2" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="1" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="7" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="1" fillId="11" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="2" fontId="4" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="2" fontId="4" fillId="5" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="2" fontId="4" fillId="6" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="7" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="2" fontId="4" fillId="7" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="8" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="2" fontId="4" fillId="8" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="9" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="2" fontId="4" fillId="9" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="10" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="2" fontId="3" fillId="10" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="12" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="2" fontId="3" fillId="12" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
  </cellXfs>
  <cellStyles count="1">
    <cellStyle name="Normal" xfId="0" builtinId="0"/>
  </cellStyles>
</styleSheet>`;
}

function buildWorksheetXml(model: MonthlyStatementModel): string {
  const memberCount = Math.max(1, model.memberNames.length);
  const bannerStartCol = memberCount === 1 ? 1 : 2;
  const bannerEndCol = Math.max(bannerStartCol, 1 + memberCount);
  const bannerStartRef = `${colIndexToLetter(bannerStartCol)}1`;
  const bannerEndRef = `${colIndexToLetter(bannerEndCol)}1`;

  const colDefs: string[] = [
    `<col min="1" max="1" width="5.5" customWidth="1"/>`,
    `<col min="2" max="2" width="22" customWidth="1"/>`,
  ];
  for (let i = 0; i < model.memberNames.length; i += 1) {
    const colNum = i + 3;
    const nameLen = model.memberNames[i].length;
    const width = Math.max(12, Math.min(24, nameLen + 4));
    colDefs.push(`<col min="${colNum}" max="${colNum}" width="${width}" customWidth="1"/>`);
  }

  const sheetRows: string[] = [];

  // Row 1: Month Banner (e.g., November -2026)
  const bannerCells: string[] = [];
  for (let c = bannerStartCol; c <= bannerEndCol; c += 1) {
    const ref = `${colIndexToLetter(c)}1`;
    if (c === bannerStartCol) {
      bannerCells.push(`<c r="${ref}" t="inlineStr" s="1"><is><t>${escapeXml(model.bannerTitle)}</t></is></c>`);
    } else {
      bannerCells.push(`<c r="${ref}" s="1"/>`);
    }
  }
  sheetRows.push(`<row r="1" ht="26" customHeight="1">${bannerCells.join('')}</row>`);

  // Row 2: Blank spacer row
  sheetRows.push(`<row r="2" ht="10" customHeight="1"/>`);

  // Row 3: Header Row (No, Name, Member 1, Member 2, ...)
  const headerCells: string[] = [
    `<c r="A3" t="inlineStr" s="2"><is><t>No</t></is></c>`,
    `<c r="B3" t="inlineStr" s="2"><is><t>Name</t></is></c>`,
  ];
  model.memberNames.forEach((name, idx) => {
    const ref = `${colIndexToLetter(idx + 2)}3`;
    headerCells.push(`<c r="${ref}" t="inlineStr" s="2"><is><t>${escapeXml(name)}</t></is></c>`);
  });
  sheetRows.push(`<row r="3" ht="24" customHeight="1">${headerCells.join('')}</row>`);

  // Rows 4+: Statement rows
  model.rows.forEach((row, rIdx) => {
    const excelRow = rIdx + 4;
    const noStyle = row.isTotalRow ? 4 : 3;
    const labelStyle = row.isTotalRow ? 6 : 5;
    const rowHeight = row.isTotalRow ? 26 : 21;

    const cells: string[] = [
      `<c r="A${excelRow}" t="n" s="${noStyle}"><v>${row.no}</v></c>`,
      `<c r="B${excelRow}" t="inlineStr" s="${labelStyle}"><is><t>${escapeXml(row.label)}</t></is></c>`,
    ];

    row.values.forEach((val, mIdx) => {
      const ref = `${colIndexToLetter(mIdx + 2)}${excelRow}`;
      const hasFraction = Math.abs(val - Math.round(val)) > 0.001;
      const useTwoDecimals = row.decimals === 2 || (row.decimals === 'auto' && hasFraction);
      const styleIdx = getDataCellStyleIndex(row.tones[mIdx] ?? 'mintSoft', useTwoDecimals);
      const numericVal = row.decimals === 0 ? Math.round(val) : round2(val);
      cells.push(`<c r="${ref}" t="n" s="${styleIdx}"><v>${numericVal}</v></c>`);
    });

    sheetRows.push(`<row r="${excelRow}" ht="${rowHeight}" customHeight="1">${cells.join('')}</row>`);
  });

  const mergeSection =
    bannerStartRef !== bannerEndRef
      ? `<mergeCells count="1"><mergeCell ref="${bannerStartRef}:${bannerEndRef}"/></mergeCells>`
      : '';

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheetViews>
    <sheetView workbookViewId="0" showGridLines="1"/>
  </sheetViews>
  <sheetFormatPr defaultRowHeight="20"/>
  <cols>${colDefs.join('')}</cols>
  <sheetData>${sheetRows.join('')}</sheetData>
  ${mergeSection}
</worksheet>`;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function concatUint8Arrays(chunks: Uint8Array[]): Uint8Array {
  const totalLength = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function createZipArchive(files: Array<{ path: string; content: string }>): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.path);
    const dataBytes = encoder.encode(file.content);
    const checksum = crc32(dataBytes);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // STORE (no compression)
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x5421, true);
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, dataBytes);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  const centralDirectory = concatUint8Arrays(centralParts);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralDirectory.length, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return concatUint8Arrays([...localParts, centralDirectory, eocd]);
}

export function buildMonthlyStatementXlsx(
  summaries: MemberSummary[],
  now = new Date(),
): Uint8Array {
  const model = buildMonthlyStatementModel(summaries, now);

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="${escapeXml(model.bannerTitle.slice(0, 31))}" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  return createZipArchive([
    { path: '[Content_Types].xml', content: contentTypesXml },
    { path: '_rels/.rels', content: rootRelsXml },
    { path: 'xl/workbook.xml', content: workbookXml },
    { path: 'xl/_rels/workbook.xml.rels', content: workbookRelsXml },
    { path: 'xl/styles.xml', content: buildStylesXml() },
    { path: 'xl/worksheets/sheet1.xml', content: buildWorksheetXml(model) },
  ]);
}
