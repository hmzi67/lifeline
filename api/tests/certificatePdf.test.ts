import { certificateCode, certificateDate, renderCertificate } from '../src/services/certificatePdf';

const details = {
  name: 'Ayesha Khan',
  eventName: 'Lifeline Wellness Day',
  venue: 'Kinnaird College for Women, Lahore',
  date: new Date('2026-12-09T08:00:00Z'),
  number: 42,
};

describe('certificate PDF', () => {
  it('is a one-page PDF', async () => {
    const pdf = await renderCertificate(details);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(1);
  });

  it('fits a very long name and accented letters on the page', async () => {
    const long = await renderCertificate({ ...details, name: 'Muhammad Abdul Rehman Siddiqui Qureshi Chaudhry Bin Khalid Al-Hashmi' });
    const accented = await renderCertificate({ ...details, name: 'Zoë Ñúñez-Çelik' });
    expect(long.toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(1);
    expect(accented.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('keeps the longest event name and venue the admin allows on one page', async () => {
    const pdf = await renderCertificate({ ...details, eventName: 'E'.repeat(30) + ' word'.repeat(24), venue: 'Venue '.repeat(33) + 'Ab' });
    expect(pdf.toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(1);
  });

  it('prints the date and number in Pakistan time', () => {
    // 21:00 UTC on 31 Dec is already 1 Jan in Pakistan.
    const newYear = new Date('2026-12-31T21:00:00Z');
    expect(certificateDate(newYear)).toBe('1 January 2027');
    expect(certificateCode(7, newYear)).toBe('LL-2027-000007');
    expect(certificateDate(details.date)).toBe('9 December 2026');
  });
});
