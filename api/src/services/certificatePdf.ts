import path from 'path';
import PDFDocument from 'pdfkit';

/**
 * The certificate of participation for campus sign-up events: one landscape A4 page, light, with
 * teal accents and the Lifeline logo. Fonts (Lato, SIL OFL) and the logo live in api/assets/certificate,
 * which the Dockerfile copies next to dist/.
 */

const ASSETS = path.join(process.cwd(), 'assets', 'certificate');
const FONT = {
  regular: path.join(ASSETS, 'Lato_400Regular.ttf'),
  italic: path.join(ASSETS, 'Lato_400Regular_Italic.ttf'),
  bold: path.join(ASSETS, 'Lato_700Bold.ttf'),
  black: path.join(ASSETS, 'Lato_900Black.ttf'),
};
const LOGO = path.join(ASSETS, 'logo.png');

const TEAL = '#3EC6C9';
const TEAL_DARK = '#2A9FA2';
const TEAL_LIGHT = '#C9F0F1';
const MAT = '#EEF9F9';
const INK = '#2C374D';
const BODY = '#4A4F4E';
const MUTED = '#8A9099';

export const PAKISTAN_TIME = 'Asia/Karachi';

export interface CertificateDetails {
  name: string;
  eventName: string;
  venue: string;
  /** When the event took place; printed as a Pakistan-time date. */
  date: Date;
  /** The certificate's serial number (EventCertificate.number). */
  number: number;
}

/** "9 December 2026", in Pakistan time. */
export const certificateDate = (date: Date): string =>
  new Intl.DateTimeFormat('en-GB', { timeZone: PAKISTAN_TIME, day: 'numeric', month: 'long', year: 'numeric' }).format(date);

/** "LL-2026-000123" (the year of the event, in Pakistan time). */
export const certificateCode = (number: number, date: Date): string => {
  const year = new Intl.DateTimeFormat('en-GB', { timeZone: PAKISTAN_TIME, year: 'numeric' }).format(date);
  return `LL-${year}-${String(number).padStart(6, '0')}`;
};

/** Collapses spaces; a name Lato can't draw (e.g. Urdu script) would print as empty boxes. */
const cleanName = (name: string): string => name.replace(/\s+/g, ' ').trim();

export const renderCertificate = (details: CertificateDetails): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      layout: 'landscape',
      margin: 0,
      info: { Title: 'Certificate of Participation', Author: 'Lifeline', Subject: details.eventName },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.registerFont('regular', FONT.regular);
    doc.registerFont('italic', FONT.italic);
    doc.registerFont('bold', FONT.bold);
    doc.registerFont('black', FONT.black);

    const W = doc.page.width; // 841.89
    const H = doc.page.height; // 595.28
    const CX = W / 2;

    /**
     * Sets the font at the largest size (max → min) at which the text fits on one line of the given
     * width, and returns that size and how tall the text is (one line, or wrapped at the minimum size).
     */
    const fit = (text: string, font: string, max: number, min: number, width: number) => {
      doc.font(font);
      let size = max;
      while (size > min && doc.fontSize(size).widthOfString(text) > width) size -= 0.5;
      doc.fontSize(size);
      const oneLine = doc.widthOfString(text) <= width;
      const height = oneLine ? doc.currentLineHeight() : doc.heightOfString(text, { width, align: 'center' });
      return { size, oneLine, height };
    };
    const centred = (text: string, y: number, width: number, oneLine: boolean, options: PDFKit.Mixins.TextOptions = {}) =>
      doc.text(text, CX - width / 2, y, { width, align: 'center', lineBreak: !oneLine, ...options });

    // Mat and frame: a pale teal border around a white sheet, a teal rule, a hairline inside it,
    // and teal corner brackets on the hairline.
    doc.rect(0, 0, W, H).fillColor(MAT).fill();
    doc.rect(22, 22, W - 44, H - 44).fillColor('#FFFFFF').fill();
    doc.rect(22, 22, W - 44, H - 44).lineWidth(2.5).strokeColor(TEAL).stroke();
    const inset = 34;
    doc.rect(inset, inset, W - inset * 2, H - inset * 2).lineWidth(0.75).strokeColor(TEAL_LIGHT).stroke();
    const arm = 34;
    const corners: [number, number, number, number][] = [
      [inset, inset, 1, 1],
      [W - inset, inset, -1, 1],
      [inset, H - inset, 1, -1],
      [W - inset, H - inset, -1, -1],
    ];
    for (const [x, y, dx, dy] of corners) {
      doc.moveTo(x, y + dy * arm).lineTo(x, y).lineTo(x + dx * arm, y).lineWidth(2.5).strokeColor(TEAL).stroke();
      const d = 4; // a small diamond just inside each bracket
      const ox = x + dx * 12;
      const oy = y + dy * 12;
      doc.polygon([ox, oy - d], [ox + d, oy], [ox, oy + d], [ox - d, oy]).fillColor(TEAL).fill();
    }

    // Logo and wordmark.
    const logoW = 84;
    doc.image(LOGO, CX - logoW / 2, 52, { width: logoW });
    doc.font('black').fontSize(13).fillColor(TEAL);
    doc.text('LIFELINE', CX - 150, 109, { width: 300, align: 'center', characterSpacing: 3 });

    // Title, with short rules either side of the subtitle.
    doc.font('black').fontSize(40).fillColor(INK);
    doc.text('CERTIFICATE', 60, 136, { width: W - 120, align: 'center', characterSpacing: 7 });
    doc.font('bold').fontSize(13).fillColor(TEAL);
    const subtitle = 'OF PARTICIPATION';
    const subtitleW = doc.widthOfString(subtitle, { characterSpacing: 5 });
    doc.text(subtitle, 60, 186, { width: W - 120, align: 'center', characterSpacing: 5 });
    const ruleY = 193;
    doc.moveTo(CX - subtitleW / 2 - 64, ruleY).lineTo(CX - subtitleW / 2 - 16, ruleY).lineWidth(1).strokeColor(TEAL).stroke();
    doc.moveTo(CX + subtitleW / 2 + 12, ruleY).lineTo(CX + subtitleW / 2 + 60, ruleY).stroke();

    doc.font('italic').fontSize(14).fillColor(MUTED);
    doc.text('This certificate is proudly presented to', 80, 226, { width: W - 160, align: 'center' });

    // Name: as large as fits on one line (down to 24pt); a very long name takes two smaller lines.
    // It sits on a teal rule with a diamond in the middle.
    const name = cleanName(details.name) || 'Lifeline Member';
    const nameW = W - 240;
    const lineY = 312;
    let nameFit = fit(name, 'bold', 44, 24, nameW);
    if (!nameFit.oneLine) {
      let size = 24;
      doc.font('bold');
      while (size > 14 && doc.fontSize(size).heightOfString(name, { width: nameW, align: 'center' }) > 62) size -= 0.5;
      nameFit = { size, oneLine: false, height: Math.min(62, doc.heightOfString(name, { width: nameW, align: 'center' })) };
    }
    doc.fillColor(INK);
    centred(name, lineY - 6 - nameFit.height, nameW, nameFit.oneLine, nameFit.oneLine ? {} : { height: nameFit.height, ellipsis: true });
    doc.moveTo(CX - 220, lineY).lineTo(CX - 10, lineY).lineWidth(1.2).strokeColor(TEAL).stroke();
    doc.moveTo(CX + 10, lineY).lineTo(CX + 220, lineY).stroke();
    doc.polygon([CX, lineY - 4.5], [CX + 4.5, lineY], [CX, lineY + 4.5], [CX - 4.5, lineY]).fillColor(TEAL).fill();

    // What they took part in, one part per line.
    // Long event names or venues shrink, and wrap to two lines only as a last resort.
    const date = certificateDate(details.date);
    const bodyW = 600;
    const lead = 'for taking part in';
    const event = cleanName(details.eventName);
    const venue = cleanName(details.venue);
    // Venue and date share a line when that fits at a readable size; otherwise the venue stands alone
    // (the date is in the footer too).
    doc.font('regular').fontSize(12);
    const together = doc.widthOfString(`${venue}  ·  ${date}`) <= bodyW;
    const where = together
      ? { text: `${venue}  ·  ${date}`, font: 'regular', max: 15, min: 12, color: TEAL_DARK, gap: 12 }
      : { text: venue, font: 'regular', max: 13, min: 12, color: TEAL_DARK, gap: 10 };
    const closing = 'and for taking the first step towards a healthier life with Lifeline.';
    const parts = [
      { text: lead, font: 'regular', max: 14, min: 14, color: BODY, gap: 5 },
      { text: event, font: 'bold', max: 24, min: 15, color: INK, gap: 6 },
      where,
      { text: closing, font: 'italic', max: 13, min: 11, color: MUTED, gap: 0 },
    ].map((part) => ({ ...part, ...fit(part.text, part.font, part.max, part.min, bodyW) }));
    // Anything that wraps gets at most two lines.
    for (const part of parts) {
      doc.font(part.font).fontSize(part.size);
      part.height = Math.min(part.height, doc.currentLineHeight(true) * 2 + 1);
    }
    const bodyH = parts.reduce((sum, part) => sum + part.height + part.gap, 0);
    // Centred between the name's rule and the seal.
    let y = Math.max(lineY + 14, (lineY + 12 + 448) / 2 - bodyH / 2);
    for (const part of parts) {
      doc.font(part.font).fontSize(part.size).fillColor(part.color);
      centred(part.text, y, bodyW, part.oneLine, part.oneLine ? {} : { height: part.height, ellipsis: true });
      y += part.height + part.gap;
    }

    // Footer: date on the left, a seal in the middle, the certificate number on the right.
    const footY = H - 104;
    const col = 180;
    const leftX = 120;
    const rightX = W - 120 - col;
    doc.moveTo(leftX, footY).lineTo(leftX + col, footY).lineWidth(0.8).strokeColor(MUTED).stroke();
    doc.moveTo(rightX, footY).lineTo(rightX + col, footY).stroke();
    doc.font('bold').fontSize(13).fillColor(INK);
    doc.text(date, leftX, footY - 20, { width: col, align: 'center' });
    doc.text(certificateCode(details.number, details.date), rightX, footY - 20, { width: col, align: 'center' });
    doc.font('regular').fontSize(9.5).fillColor(MUTED);
    doc.text('DATE', leftX, footY + 7, { width: col, align: 'center', characterSpacing: 1.5 });
    doc.text('CERTIFICATE NO.', rightX, footY + 7, { width: col, align: 'center', characterSpacing: 1.5 });

    const sealY = footY - 4;
    doc.circle(CX, sealY, 40).fillColor(TEAL).fill();
    doc.circle(CX, sealY, 35).lineWidth(1).strokeColor('#FFFFFF').stroke();
    doc.circle(CX, sealY, 31.5).lineWidth(0.5).strokeColor('#FFFFFF').stroke();
    const year = new Intl.DateTimeFormat('en-GB', { timeZone: PAKISTAN_TIME, year: 'numeric' }).format(details.date);
    doc.fillColor('#FFFFFF').font('black').fontSize(8).text('LIFELINE', CX - 30, sealY - 18, { width: 60, align: 'center', characterSpacing: 1.5 });
    doc.font('black').fontSize(15).text(year, CX - 30, sealY - 8, { width: 60, align: 'center' });
    doc.font('bold').fontSize(6).text('PARTICIPANT', CX - 30, sealY + 9, { width: 60, align: 'center', characterSpacing: 1 });

    doc.font('bold').fontSize(10).fillColor(TEAL);
    doc.text('makelifeline.com', CX - 100, H - 56, { width: 200, align: 'center', characterSpacing: 0.5 });

    doc.end();
  });
