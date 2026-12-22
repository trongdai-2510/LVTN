'use client';

export type ExportCell = string | number | boolean | Date | null | undefined;

export type ExportTable = {
  title: string;
  /** The import reader looks for field names on row one. */
  headerFirst?: boolean;
  rows: Array<Record<string, ExportCell>>;
};

type ExportFileFormat = 'xlsx' | 'csv';

type DownloadExportFileInput = {
  filename: string;
  title: string;
  tables: ExportTable[];
  format: ExportFileFormat;
};

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const CSV_MIME = 'text/csv;charset=utf-8';
const FORMULA_PREFIX = /^[=+\-@\t\r]/;
const COLORS = {
  navy: 'FF12304D',
  blue: 'FF145A91',
  teal: 'FF11685F',
  muted: 'FF52677C',
  ink: 'FF203248',
  stripe: 'FFF3F7FA',
  input: 'FFFFF5D9',
  divider: 'FFD6E4EC',
  white: 'FFFFFFFF',
};

const stamp = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

// Excel stores wall time without an offset. Write Vietnamese business dates even on overseas devices.
export function exportDate(value: unknown) {
  if (typeof value !== 'string' || !value) return '';
  const dayOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return value;
  return new Date(ms + (dayOnly ? 0 : 7 * 3600000));
}

function normalizeCell(value: ExportCell) {
  return value ?? '';
}

function safeSheetName(value: string, fallback: string) {
  const cleaned = value
    .replace(/[\\/?*:[\]]/g, ' ')
    .replace(/^'+|'+$/g, '')
    .trim();
  return (cleaned || fallback).slice(0, 31);
}

function uniqueSheetName(value: string, usedNames: Set<string>, index: number) {
  const base = safeSheetName(value, `Sheet ${index + 1}`);
  let candidate = base;
  let suffix = 2;

  while (usedNames.has(candidate.toLocaleLowerCase('vi-VN'))) {
    const suffixText = ` ${suffix}`;
    candidate = `${base.slice(0, 31 - suffixText.length)}${suffixText}`;
    suffix += 1;
  }

  usedNames.add(candidate.toLocaleLowerCase('vi-VN'));
  return candidate;
}

const MONEY =
  /^(Số tiền|Giá trị đơn|Đã hoàn|Đối trừ đơn mới|Thu thêm khi đổi|Chờ hoàn|Chênh lệch (?:chờ|đã)|Đơn giá|Giá bán|Doanh số|GTGT sau|Hoa hồng|Giảm hoa hồng|Đã chi|Chưa chi|Hàng trả trước thuế|Thành tiền|Tổng tiền)/;
const INPUT = /^(Căn cứ xác nhận|Thuế suất (xác nhận|đề xuất)|Mã phân loại đối chiếu)/;
const IDENTITY =
  /^(Nhân viên$|Họ và tên|Khách hàng|Tên sản phẩm|Mã sản phẩm|Mã hàng đại diện|Tên thương hiệu|Tên danh mục|Tên tài liệu|Nhóm sản phẩm)/;
const DATE = /^(Cập nhật|Tạo lúc|Hết hiệu lực|Tương tác gần nhất)/;

function columnFormat(header: string, rows: ExportTable['rows']) {
  const money = MONEY.test(header);
  const input = INPUT.test(header);
  const percent = /^(Tỷ lệ|GTGT hiện tại|Mức theo danh mục)/.test(header);
  const score = /^(Điểm khách|Điểm quản lý)$/.test(header);
  const asText = /^(Mã |ID |Số điện thoại|Phiên bản)/.test(header);
  const long = /Mô tả|Ghi chú|Thông số kỹ thuật|Tài liệu kỹ thuật|Nội dung|Địa chỉ|Nhận xét|Căn cứ/.test(header);
  const sample = rows.slice(0, 200).reduce((max, row) => Math.max(max, String(row[header] ?? '').length), 0);
  const width = money
    ? 23
    : DATE.test(header)
      ? 22
      : long
        ? 50
        : /^(Nhân viên$|Họ và tên|Khách hàng|Công ty)/.test(header)
          ? 28
          : /^(Tên |Nhóm sản phẩm|Thư điện tử|Trang web|Biến thể)/.test(header)
            ? 36
            : Math.min(42, Math.max(16, Math.ceil(header.length * 0.65) + 5, sample + 4));
  const numFmt = money
    ? '#,##0 "₫";[Red](#,##0 "₫");0 "₫"'
    : percent
      ? header.startsWith('Tỷ lệ')
        ? '0.0%'
        : '0%'
      : score
        ? '0.00"/5"'
        : undefined;
  return { width, money, input, asText, numFmt, identity: IDENTITY.test(header) };
}

function csvText(table: ExportTable) {
  if (table.rows.length === 0) return '';
  const headers = Object.keys(table.rows[0]);
  const lines = [headers.map(csvCell).join(',')];
  for (const row of table.rows) {
    lines.push(headers.map((header) => csvCell(row[header])).join(','));
  }
  return lines.join('\r\n');
}

function csvCell(value: ExportCell) {
  let text =
    value instanceof Date
      ? value.toLocaleString('vi-VN', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' })
      : String(normalizeCell(value));
  if (FORMULA_PREFIX.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function filenameWithExtension(filename: string, extension: ExportFileFormat) {
  const withoutKnownExtension = filename
    .trim()
    .replace(/\.(?:xlsx|xls|csv)$/i, '')
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
    .replace(/[. -]+$/g, '');
  const safeName = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(withoutKnownExtension)
    ? `Song Thanh ${withoutKnownExtension}`
    : withoutKnownExtension || 'Song Thanh';
  return `${safeName}.${extension}`;
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

export async function buildExportWorkbook(input: DownloadExportFileInput) {
  // Keep the Node stream and filesystem adapters out of the Next.js SSR bundle.
  const ExcelJS = (await import('exceljs/dist/exceljs.min.js')).default;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Song Thanh Admin';
  workbook.title = input.title;
  workbook.created = new Date();
  workbook.modified = new Date();

  const usedNames = new Set<string>();
  const fill = (argb: string) => ({ type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb } });
  const font = (argb: string, bold = false, size = 10) => ({ name: 'Aptos', size, bold, color: { argb } });
  const date = stamp.format(workbook.created);

  input.tables.forEach((table, index) => {
    const { rows } = table;
    const headers = Object.keys(rows[0] ?? {});
    const formats = headers.map((header) => columnFormat(header, rows));
    const firstRow = table.headerFirst || headers.length < 2 ? 1 : 3;
    const frozen = headers.includes('Mã sản phẩm') ? 2 : headers.length > 4 ? 1 : 0;
    const tab = index === 0 ? COLORS.blue : headers.some((h) => MONEY.test(h)) ? COLORS.teal : COLORS.muted;
    const sheet = workbook.addWorksheet(uniqueSheetName(table.title, usedNames, index), {
      views: [{ state: 'frozen', xSplit: frozen, ySplit: firstRow, showGridLines: false }],
      properties: { tabColor: { argb: tab } },
    });
    const printWidth = formats.reduce((sum, f) => sum + f.width, 0);
    sheet.pageSetup = {
      paperSize: 9,
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: headers.length <= 12 ? 1 : Math.ceil(printWidth / 230),
      fitToHeight: 0,
      printTitlesRow: '1:' + firstRow,
      printTitlesColumn: frozen ? (frozen === 2 ? 'A:B' : 'A:A') : undefined,
      margins: { left: 0.3, right: 0.3, top: 0.55, bottom: 0.55, header: 0.2, footer: 0.2 },
    };
    if (firstRow === 1)
      sheet.headerFooter.oddHeader = '&L&BSONG THANH&R' + table.title.slice(0, 100).replace(/&/g, '&&');
    sheet.headerFooter.oddFooter = (firstRow === 1 ? '&LNgày xuất ' + date : '') + '&RTrang &P / &N';
    if (!headers.length) {
      sheet.getColumn(1).width = 44;
      const empty = sheet.addRow([table.title + ' · Không có dữ liệu']);
      empty.height = 35;
      empty.font = font(COLORS.muted, true);
      empty.alignment = { vertical: 'middle', indent: 1 };
      return;
    }

    sheet.columns = formats.map(({ width }) => ({ width }));
    if (firstRow === 3) {
      const heading = table.title === 'Khách hàng' ? 'Danh sách khách hàng' : table.title;
      const label =
        input.tables.length > 1 && !input.title.startsWith(heading)
          ? input.title + '   /   ' + heading
          : input.tables.length > 1
            ? input.title
            : heading;
      const subtitle =
        'SONG THANH     •     ' + rows.length.toLocaleString('vi-VN') + ' dòng     •     Xuất lúc ' + date;
      for (const [i, text] of [label, subtitle].entries()) {
        sheet.mergeCells(i + 1, 1, i + 1, headers.length);
        const cell = sheet.getCell(i + 1, 1);
        cell.value = text;
        cell.font = i === 0 ? font(COLORS.white, true, 15) : font(COLORS.muted);
        cell.fill = fill(i === 0 ? COLORS.navy : COLORS.stripe);
        cell.alignment = { vertical: 'middle', indent: 1 };
        sheet.getRow(i + 1).height = i === 0 ? 36 : 24;
      }
    }
    const head = sheet.addRow(headers);
    head.height = 40;
    head.eachCell((cell, col) => {
      const style = formats[col - 1];
      cell.font = font(COLORS.white, true);
      cell.fill = fill(style.input ? 'FF855214' : style.money ? COLORS.teal : COLORS.blue);
      cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true, indent: 1 };
      cell.border = { right: { style: 'thin', color: { argb: COLORS.divider } } };
    });

    const stripe = fill(COLORS.stripe);
    const editable = fill(COLORS.input);
    const normal = font(COLORS.ink);
    const key = font(COLORS.navy, true);
    const price = font(COLORS.teal, true);
    const attention = font('FF8B4B0F', true);
    rows.forEach((row, i) => {
      const record = sheet.addRow(headers.map((header) => normalizeCell(row[header])));
      let lines = 1;
      record.eachCell({ includeEmpty: true }, (cell, col) => {
        const f = formats[col - 1];
        const value = cell.value;
        const numeric = typeof value === 'number';
        const dateValue = value instanceof Date;
        if (typeof value === 'string') {
          const chars = Math.max(1, Math.floor((f.width - 3) * 0.9));
          const count = value.split('\n').reduce((n, part) => n + Math.max(1, Math.ceil(part.length / chars)), 0);
          lines = Math.max(lines, count);
        }
        cell.font =
          value === 'Chưa gán' || value === 'Chờ đối chiếu'
            ? attention
            : f.identity
              ? key
              : f.money && numeric
                ? price
                : normal;
        cell.alignment = {
          vertical: 'middle',
          horizontal: numeric ? 'right' : dateValue ? 'center' : 'left',
          wrapText: !numeric && !dateValue,
          indent: dateValue ? 0 : 1,
        };
        if (dateValue) cell.numFmt = headers[col - 1] === 'Hết hiệu lực' ? 'dd/mm/yyyy' : 'dd/mm/yyyy hh:mm';
        else if (f.asText) cell.numFmt = '@';
        else if (numeric) cell.numFmt = f.numFmt ?? (Number.isInteger(value) ? '#,##0' : '#,##0.##');
        if (f.input) {
          cell.fill = editable;
          const edge = { style: 'thin' as const, color: { argb: 'FFEADAB5' } };
          cell.border = { right: edge, bottom: edge };
          if (headers[col - 1].startsWith('Thuế suất')) {
            cell.numFmt = '0%';
            cell.dataValidation = {
              type: 'decimal', operator: 'between', formulae: [0, 1], allowBlank: true,
              showErrorMessage: true, errorTitle: 'Thuế suất không hợp lệ',
              error: 'Nhập tỷ lệ từ 0% đến 100% hoặc để trống khi chưa xác nhận.',
            };
          }
        } else if (i % 2) cell.fill = stripe;
      });
      record.height = Math.min(400, lines * 15 + 11);
    });
    sheet.autoFilter = {
      from: { row: firstRow, column: 1 },
      to: { row: sheet.rowCount, column: headers.length },
    };
  });
  return workbook;
}

async function downloadXlsx(input: DownloadExportFileInput) {
  const workbook = await buildExportWorkbook(input);
  const buffer = await workbook.xlsx.writeBuffer();
  const bytes = new Uint8Array(buffer);
  triggerDownload(new Blob([bytes], { type: XLSX_MIME }), filenameWithExtension(input.filename, 'xlsx'));
}

function downloadCsv(input: DownloadExportFileInput) {
  if (input.tables.length !== 1) {
    throw new Error('CSV chỉ hỗ trợ một bảng dữ liệu. Hãy chọn Excel cho dữ liệu nhiều sheet.');
  }

  const content = csvText(input.tables[0]);
  triggerDownload(new Blob(['\ufeff', content], { type: CSV_MIME }), filenameWithExtension(input.filename, 'csv'));
}

export async function downloadExportFile(input: DownloadExportFileInput) {
  if (input.format === 'csv') {
    downloadCsv(input);
    return;
  }

  await downloadXlsx(input);
}
