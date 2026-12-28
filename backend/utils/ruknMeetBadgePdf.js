const fs = require('fs');
const path = require('path');
const { pipeline } = require('stream/promises');
const PDFDocument = require('pdfkit');
const QRCode = require('qrcode');
const sharp = require('sharp');

// Rukn Meet entry passes as a print-ready PDF: A3 portrait, 9 badges a page.

// What the "FOR AGENDA" QR opens, the same on every badge.
// It holds the PDF's own address, so it never expires, but the file must stay at
// this address: to change the programme, upload the new PDF over the old one.
// %28 and %29 are the brackets in the file name; some phones cut a link at a bracket.
const AGENDA_QR_TEXT = 'https://d4dx-storage.blr1.cdn.digitaloceanspaces.com/uploads/documents/test/Members%20Conference%20Program%202027%20%281%29.pdf';

const ASSETS = path.join(__dirname, '..', 'assets', 'rukn-meet');
const TEMPLATE = path.join(ASSETS, 'badge.jpg');
// The same artwork without the photo box, for members with no photo.
const TEMPLATE_NO_PHOTO = path.join(ASSETS, 'badge-no-photo.jpg');
const LATIN_FONT = path.join(ASSETS, 'RobotoCondensed-Bold.woff');
const MALAYALAM_FONT = path.join(ASSETS, 'NotoSansMalayalam-Regular.ttf');

const MM = 72 / 25.4;
const PAGE = { w: 297 * MM, h: 420 * MM };
const COLS = 3;
const ROWS = 3;
const PER_PAGE = COLS * ROWS;
// The template is 100 x 150 mm. Nine at that size need 300 x 450 mm, more than
// an A3 sheet (297 x 420), so each badge prints at 91%: 91 x 136.5 mm. Badges
// touch, so one cut separates two. The height is what limits the size: it leaves
// 5.25 mm at the top and bottom, about the edge most printers cannot print on.
const BADGE = { w: 91 * MM, h: 136.5 * MM };
const MARGIN = {
  x: (PAGE.w - COLS * BADGE.w) / 2,
  y: (PAGE.h - ROWS * BADGE.h) / 2
};

// Positions below are in the template artwork's own pixels (6000 x 9000).
const U = BADGE.w / 6000;
const PHOTO = { x: 2437, y: 3799, w: 1260, h: 1500, r: 190 };
// `level` is the QR's error correction: higher survives more wear, lower keeps
// the squares of the small agenda QR big enough to scan.
const AGENDA_QR = { cx: 963.5, cy: 8333.5, size: 830, level: 'L' };
const PASS_QR = { cx: 5074, cy: 7893, size: 1000, level: 'Q' };
const FIELD_X = 1390;
const FIELDS = [
  { key: 'name', baseline: 5778, right: 5550 },
  { key: 'place', baseline: 6389, right: 5550 },
  { key: 'district', baseline: 6999, right: 5550 },
  { key: 'ruknId', baseline: 7606, right: 3745 }
];
const FIELD_SIZE = 320;
const INK = '#0b1a4a';

const PHOTO_TIMEOUT_MS = 15000;
const PHOTO_TRIES = 3;
const MAX_UNWRITTEN_BYTES = 8 * 1024 * 1024;

// The photo cropped to the badge's box at ~350 dpi. Stored photos are up to
// 800 x 800, which would make an all-members file several times larger.
const loadPhoto = async (url) => {
  let lastError;
  for (let i = 0; i < PHOTO_TRIES; i += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(PHOTO_TIMEOUT_MS) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await sharp(Buffer.from(await response.arrayBuffer()))
        .resize(260, 310, { fit: 'cover', position: 'centre' })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: 85 })
        .toBuffer();
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
};

// Vector QR, so it stays sharp at any print size.
const drawQr = (doc, text, { cx, cy, size, level }) => {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: level });
  const cell = size / modules.size;
  for (let row = 0; row < modules.size; row += 1) {
    for (let col = 0; col < modules.size; col += 1) {
      if (!modules.get(row, col)) continue;
      let end = col;
      while (end + 1 < modules.size && modules.get(row, end + 1)) end += 1;
      // The slight overlap keeps viewers from showing hairlines between rows.
      doc.rect(cx - size / 2 + col * cell, cy - size / 2 + row * cell, (end - col + 1) * cell, cell * 1.03);
      col = end;
    }
  }
  doc.fill('#000000');
};

// Text split into runs of one font each: the badge font has no Malayalam and
// the Malayalam font has no Latin. Spaces and joiners stay in the current run.
const fontRuns = (doc, text) => {
  const latin = doc.font(LATIN_FONT)._font.font;
  const runs = [];
  for (const ch of text) {
    const last = runs[runs.length - 1];
    if (last && /[\s\u200c\u200d]/.test(ch)) {
      last.text += ch;
      continue;
    }
    const font = latin.hasGlyphForCodePoint(ch.codePointAt(0)) ? LATIN_FONT : MALAYALAM_FONT;
    if (last && last.font === font) last.text += ch;
    else runs.push({ font, text: ch });
  }
  return runs;
};

// fontkit crashes on this Malayalam font's above/below mark anchors, so those two
// features stay off; letters still join as they should. A new object each time
// because fontkit writes into the one it is given.
const shaping = (font) => (font === MALAYALAM_FONT ? { features: { abvm: false, blwm: false } } : {});

// One line that always fits: long values get a smaller font, never cut off.
const drawField = (doc, value, { baseline, right }) => {
  const text = String(value || '').trim().replace(/\s+/g, ' ')
    // Accented Latin the badge font lacks ("ā") prints as the plain letter.
    .replace(/[\u0100-\u024f\u1e00-\u1eff]/g, (ch) => ch.normalize('NFD')[0]);
  if (!text) return;
  const runs = fontRuns(doc, text).map((run) => ({
    ...run,
    width: doc.font(run.font).fontSize(FIELD_SIZE).widthOfString(run.text, shaping(run.font))
  }));
  const scale = Math.min(1, (right - FIELD_X) / runs.reduce((sum, run) => sum + run.width, 0));
  let x = FIELD_X;
  runs.forEach((run) => {
    doc.font(run.font).fontSize(FIELD_SIZE * scale).fillColor(INK)
      .text(run.text, x, baseline, { baseline: 'alphabetic', lineBreak: false, ...shaping(run.font) });
    x += run.width * scale;
  });
};

const drawBadge = (doc, templates, member, photo, x, y) => {
  doc.save();
  doc.translate(x, y).scale(U);
  doc.image(photo ? templates.photo : templates.noPhoto, 0, 0, { width: 6000, height: 9000 });
  if (photo) {
    doc.save();
    doc.roundedRect(PHOTO.x, PHOTO.y, PHOTO.w, PHOTO.h, PHOTO.r).clip();
    doc.image(photo, PHOTO.x, PHOTO.y, { cover: [PHOTO.w, PHOTO.h], align: 'center', valign: 'center' });
    doc.restore();
  }
  FIELDS.forEach((field) => drawField(doc, member[field.key], field));
  drawQr(doc, AGENDA_QR_TEXT, AGENDA_QR);
  drawQr(doc, member.code, PASS_QR);
  doc.restore();
};

// Short cutting guides in the page margin, in line with every badge edge.
const drawCropMarks = (doc) => {
  const gapToBadge = 1 * MM;
  const length = 3 * MM;
  for (let i = 0; i <= COLS; i += 1) {
    const x = MARGIN.x + i * BADGE.w;
    doc.moveTo(x, MARGIN.y - gapToBadge - length).lineTo(x, MARGIN.y - gapToBadge);
    doc.moveTo(x, PAGE.h - MARGIN.y + gapToBadge).lineTo(x, PAGE.h - MARGIN.y + gapToBadge + length);
  }
  for (let i = 0; i <= ROWS; i += 1) {
    const y = MARGIN.y + i * BADGE.h;
    doc.moveTo(MARGIN.x - gapToBadge - length, y).lineTo(MARGIN.x - gapToBadge, y);
    doc.moveTo(PAGE.w - MARGIN.x + gapToBadge, y).lineTo(PAGE.w - MARGIN.x + gapToBadge + length, y);
  }
  doc.lineWidth(0.4).stroke('#000000');
};

// Writes the badges to `outPath` in the order given. Members are
// { ruknId, name, place, district, photoUrl, code }. Pages go to disk as they
// are drawn, so memory stays flat however many members there are.
// Resolves to the members whose photo could not be loaded.
const writeBadgePdf = async (members, outPath, onProgress = () => {}) => {
  const doc = new PDFDocument({
    size: [PAGE.w, PAGE.h],
    margin: 0,
    autoFirstPage: false,
    info: { Title: 'Rukn Meet entry passes' }
  });
  const written = pipeline(doc, fs.createWriteStream(outPath));
  written.catch(() => {}); // awaited at the end; don't crash the process first

  const templates = { photo: doc.openImage(TEMPLATE), noPhoto: doc.openImage(TEMPLATE_NO_PHOTO) };
  const photoFailures = [];

  for (let start = 0; start < members.length; start += PER_PAGE) {
    const group = members.slice(start, start + PER_PAGE);
    const photos = await Promise.all(group.map(async (member) => {
      if (!member.photoUrl) return null;
      try {
        return await loadPhoto(member.photoUrl);
      } catch (error) {
        console.error('Rukn Meet badge photo failed:', member.ruknId, error.message);
        photoFailures.push({ ruknId: member.ruknId, name: member.name });
        return null;
      }
    }));

    doc.addPage();
    drawCropMarks(doc);
    group.forEach((member, i) => {
      drawBadge(
        doc, templates, member, photos[i],
        MARGIN.x + (i % COLS) * BADGE.w,
        MARGIN.y + Math.floor(i / COLS) * BADGE.h
      );
    });
    onProgress(start + group.length);
    // Give other requests a turn, and the disk time to catch up, between pages.
    do {
      await Promise.race([new Promise((resolve) => setTimeout(resolve, 5)), written]);
    } while (doc.readableLength > MAX_UNWRITTEN_BYTES);
  }

  doc.end();
  await written;
  return photoFailures;
};

module.exports = { writeBadgePdf };
