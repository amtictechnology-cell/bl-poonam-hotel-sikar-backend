const ExcelJS = require('exceljs');

const buildEntriesExcelBuffer = async ({ entries, title = 'BL Poonam Hotel - Driver Entries Report', meta = {} }) => {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'BL Poonam Hotel POS';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Driver Entries', {
    views: [{ state: 'frozen', ySplit: 4 }],
  });

  // Title Row
  sheet.mergeCells('A1:O1');
  const titleCell = sheet.getCell('A1');
  titleCell.value = title;
  titleCell.font = { size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A5F' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'center' };
  sheet.getRow(1).height = 28;

  // Meta Row
  sheet.mergeCells('A2:O2');
  const metaParts = [`Generated: ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}`];
  if (meta.branchName) metaParts.push(`Branch Scope: ${meta.branchName}`);
  if (meta.driverName) metaParts.push(`Driver: ${meta.driverName} (#${meta.serialNumber || ''})`);
  if (meta.startDate || meta.endDate) {
    metaParts.push(`Period: ${meta.startDate || 'Start'} to ${meta.endDate || 'Today'}`);
  }
  sheet.getCell('A2').value = metaParts.join('  |  ');
  sheet.getCell('A2').font = { size: 10, italic: true, color: { argb: 'FF334155' } };
  sheet.getCell('A2').alignment = { vertical: 'middle', horizontal: 'left' };
  sheet.getRow(2).height = 20;

  sheet.addRow([]);

  // Headers
  const headers = [
    'Entry Sr. No.',
    'Entry Date',
    'Entry Type',
    'Branch',
    'Driver Sr. No.',
    'Driver Name',
    'Driver Mobile',
    'Party Amount (INR)',
    'Commission (INR)',
    'Cash (INR)',
    'Online (INR)',
    'Food',
    'Status',
    'Created By',
    'Created Time',
  ];

  const headerRow = sheet.addRow(headers);
  headerRow.height = 24;
  headerRow.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
    cell.border = {
      top: { style: 'thin' },
      bottom: { style: 'thin' },
      left: { style: 'thin' },
      right: { style: 'thin' },
    };
  });

  let totalParty = 0;
  let totalCommission = 0;
  let totalCash = 0;
  let totalOnline = 0;

  for (const entry of entries) {
    const driverObj = entry.driverId && typeof entry.driverId === 'object' ? entry.driverId : {};
    const party = Number(entry.partyAmount || 0);
    const commission = Number(entry.commissionAmount || 0);
    const cash = Number(entry.cashAmount || 0);
    const online = Number(entry.onlineAmount || 0);

    totalParty += party;
    totalCommission += commission;
    totalCash += cash;
    totalOnline += online;

    const row = sheet.addRow([
      entry.entrySerialNumber || '-',
      entry.businessDate || (entry.entryDate ? new Date(entry.entryDate).toISOString().slice(0, 10) : '-'),
      entry.entryType,
      entry.branchName || '-',
      driverObj.serialNumber || entry.driverSerialNumber || '-',
      driverObj.name || entry.driverName || '-',
      driverObj.mobile || entry.driverMobile || '-',
      party,
      commission,
      cash,
      online,
      entry.foodOption === 'FOOD' ? 'Food' : 'Without Food',
      entry.commissionStatus === 'APPROVED' ? 'Approved' : 'Pending',
      entry.createdByName || '-',
      entry.createdAt
        ? new Date(entry.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })
        : '-',
    ]);

    row.eachCell((cell, colNumber) => {
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      };
      if (colNumber >= 8 && colNumber <= 11) {
        cell.numFmt = '#,##0.00';
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
      } else {
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
      }
    });
  }

  // Summary Totals Row
  const totalRow = sheet.addRow([
    'TOTAL',
    '',
    `${entries.length} Entries`,
    '',
    '',
    '',
    '',
    totalParty,
    totalCommission,
    totalCash,
    totalOnline,
    '',
    '',
    '',
    '',
  ]);
  totalRow.height = 24;
  totalRow.eachCell((cell, colNumber) => {
    cell.font = { bold: true, size: 11 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    cell.border = {
      top: { style: 'medium' },
      bottom: { style: 'medium' },
    };
    if (colNumber >= 8 && colNumber <= 11) {
      cell.numFmt = '#,##0.00';
      cell.alignment = { horizontal: 'right', vertical: 'middle' };
    }
  });

  const widths = [14, 14, 12, 14, 14, 22, 16, 18, 18, 16, 16, 15, 14, 20, 24];
  sheet.columns.forEach((col, idx) => {
    col.width = widths[idx] || 16;
  });

  return workbook.xlsx.writeBuffer();
};

module.exports = {
  buildEntriesExcelBuffer,
};
