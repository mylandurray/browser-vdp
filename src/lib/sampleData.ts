import { PDFDocument, StandardFonts, cmyk } from 'pdf-lib';
import { mmToPt } from './coordinates';
import { inspectBasePdfBytes } from './pdfLoader';
import type { LoadedPdf, SpreadsheetData } from '../types/vdp';

/**
 * Generate a clean 2-page vector sample postcard/ticket PDF (A6 + 3mm bleed = 154x111 mm)
 * with proper TrimBox, BleedBox, and CMYK vector artwork for instant testing.
 */
export async function generateSampleBasePdf(): Promise<LoadedPdf> {
  const doc = await PDFDocument.create();
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await doc.embedFont(StandardFonts.Helvetica);

  const bleed = mmToPt(3);
  const trimW = mmToPt(148);
  const trimH = mmToPt(105);
  const fullW = trimW + bleed * 2;
  const fullH = trimH + bleed * 2;

  // Page 1: Front (Event Ticket / VIP Pass)
  const p1 = doc.addPage([fullW, fullH]);
  p1.setTrimBox(bleed, bleed, trimW, trimH);
  p1.setBleedBox(0, 0, fullW, fullH);

  // Subtle top banner extending into bleed
  p1.drawRectangle({
    x: 0,
    y: fullH - mmToPt(28),
    width: fullW,
    height: mmToPt(28),
    color: cmyk(0.85, 0.55, 0.0, 0.15),
  });

  // Left stub divider line
  p1.drawLine({
    start: { x: bleed + mmToPt(104), y: bleed + mmToPt(6) },
    end: { x: bleed + mmToPt(104), y: fullH - mmToPt(32) },
    thickness: 0.75,
    color: cmyk(0, 0, 0, 0.35),
    dashArray: [3, 3],
  });

  p1.drawText('ANNUAL DESIGN & PRINT SUMMIT', {
    x: bleed + mmToPt(8),
    y: fullH - mmToPt(15),
    size: 13,
    font: fontBold,
    color: cmyk(0, 0, 0, 0),
  });
  p1.drawText('OFFICIAL ADMISSION PASS  |  MAIN HALL', {
    x: bleed + mmToPt(8),
    y: fullH - mmToPt(22),
    size: 7.5,
    font: fontReg,
    color: cmyk(0.15, 0.05, 0, 0),
  });

  p1.drawText('ATTENDEE', {
    x: bleed + mmToPt(8),
    y: bleed + mmToPt(64),
    size: 7,
    font: fontBold,
    color: cmyk(0, 0, 0, 0.55),
  });

  p1.drawText('TICKET STUB', {
    x: bleed + mmToPt(110),
    y: bleed + mmToPt(64),
    size: 7,
    font: fontBold,
    color: cmyk(0, 0, 0, 0.55),
  });

  // Page 2: Back (Mailing Address Side)
  const p2 = doc.addPage([fullW, fullH]);
  p2.setTrimBox(bleed, bleed, trimW, trimH);
  p2.setBleedBox(0, 0, fullW, fullH);

  // Postage box top-right
  p2.drawRectangle({
    x: bleed + mmToPt(116),
    y: fullH - bleed - mmToPt(26),
    width: mmToPt(24),
    height: mmToPt(18),
    borderColor: cmyk(0, 0, 0, 0.45),
    borderWidth: 0.75,
  });
  p2.drawText('POSTAGE', {
    x: bleed + mmToPt(120),
    y: fullH - bleed - mmToPt(16),
    size: 6.5,
    font: fontBold,
    color: cmyk(0, 0, 0, 0.5),
  });
  p2.drawText('PAID', {
    x: bleed + mmToPt(124),
    y: fullH - bleed - mmToPt(21),
    size: 6.5,
    font: fontReg,
    color: cmyk(0, 0, 0, 0.5),
  });

  // Center divider
  p2.drawLine({
    start: { x: bleed + mmToPt(68), y: bleed + mmToPt(10) },
    end: { x: bleed + mmToPt(68), y: fullH - bleed - mmToPt(10) },
    thickness: 0.5,
    color: cmyk(0, 0, 0, 0.25),
  });

  p2.drawText('Thank you for registering! Present this pass at check-in.', {
    x: bleed + mmToPt(8),
    y: fullH - bleed - mmToPt(18),
    size: 8,
    font: fontReg,
    color: cmyk(0, 0, 0, 0.75),
  });

  const bytes = await doc.save();
  return inspectBasePdfBytes(bytes, 'sample-event-pass-A6-bleed.pdf');
}

export function generateSampleSpreadsheet(): SpreadsheetData {
  return {
    fileName: 'sample-attendees.csv',
    columns: ['FirstName', 'LastName', 'Company', 'Address1', 'Address2', 'City', 'Postcode', 'Tier'],
    rows: [
      {
        FirstName: 'Claire',
        LastName: 'Henderson',
        Company: 'Northstar Print Group',
        Address1: '42 Fleet Street',
        Address2: 'Suite 400',
        City: 'London',
        Postcode: 'EC4Y 1BT',
        Tier: 'VIP',
      },
      {
        FirstName: 'Marcus',
        LastName: 'Vance',
        Company: 'Alder & Co.',
        Address1: '18 King Street',
        Address2: '',
        City: 'Manchester',
        Postcode: 'M2 6AG',
        Tier: 'Standard',
      },
      {
        FirstName: 'Priya',
        LastName: 'Subramanian-Kulkarni',
        Company: 'ChromaPress Commercial Litho Ltd.',
        Address1: '125 Commercial Road',
        Address2: 'Unit 12, Riverside Industrial Park',
        City: 'Bristol',
        Postcode: 'BS1 6TR',
        Tier: 'VIP',
      },
      {
        FirstName: 'David',
        LastName: 'Okafor',
        Company: '',
        Address1: '9 George Square',
        Address2: '',
        City: 'Edinburgh',
        Postcode: 'EH8 9JZ',
        Tier: 'Standard',
      },
      {
        FirstName: 'Hannah',
        LastName: 'Lindqvist',
        Company: 'Nordic Paper Mills',
        Address1: '77 Victoria Embankment',
        Address2: 'Floor 3',
        City: 'London',
        Postcode: 'WC2R 0LA',
        Tier: 'Speaker',
      },
      {
        FirstName: 'Tom',
        LastName: 'Bramwell',
        Company: 'Bramwell Packaging',
        Address1: '304 Deansgate',
        Address2: '',
        City: 'Manchester',
        Postcode: 'M3 4LQ',
        Tier: 'Standard',
      },
      {
        FirstName: 'Sofia',
        LastName: 'Castellanos',
        Company: 'Studio Indigo',
        Address1: '14 Broad Street',
        Address2: 'Studio B',
        City: 'Oxford',
        Postcode: 'OX1 3AS',
        Tier: 'VIP',
      },
      {
        FirstName: 'Liam',
        LastName: 'Gallagher-Smith',
        Company: 'Apex Direct Mail Solutions',
        Address1: '88 Park Row',
        Address2: '',
        City: 'Leeds',
        Postcode: 'LS1 5JN',
        Tier: 'Standard',
      },
    ],
  };
}
