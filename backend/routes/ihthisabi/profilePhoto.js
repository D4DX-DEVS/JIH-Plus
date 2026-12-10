const express = require('express');
const multer = require('multer');
const sharp = require('sharp');
const ProfilePhoto = require('../../models/ihthisabi/ProfilePhoto');
const { protect, authorize } = require('../../middlewares/ihthisabi/auth');
const { uploadToDigitalOcean, deleteFromDigitalOcean } = require('../../middlewares/digitalOceanCdn');
const { whiteBackground } = require('../../utils/whiteBackground');

// Mandatory profile photo for every RUKN ID holder: members, unit admins,
// district admins and mekhala nazims. The main admin has no RUKN ID and is
// never asked for one.
// Mounted at /api/ihthisabi/profile-photo

const router = express.Router();

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
// What is stored on Spaces: a square (1:1) JPEG, at most 800 x 800, under 300 KB.
const MAX_STORED_BYTES = 300 * 1024;
const PHOTO_SIDE = 800;
const MIN_PHOTO_SIDE = 100;
const JPEG_QUALITIES = [86, 80, 74, 68, 62];
// Below this, background removal found no one: a blank or plain image would be
// saved as an empty white square.
const MIN_PERSON_SHARE = 0.03;
const PHOTO_ROLES = new Set(['rukn', 'unitAdmin', 'districtAdmin', 'mekhalaNazim']);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PHOTO_BYTES, files: 1 }
});

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// Decide the type from the file's own bytes, not the type the client declared.
const detectImageType = (buf) => {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(PNG_SIGNATURE)) return 'image/png';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
};

// RUKN ID of the signed-in person, or null when the account has none.
const ruknIdOf = (req) => {
  if (!PHOTO_ROLES.has(req.user?.role)) return null;
  const id = String(req.user?.ruknId || '').trim();
  return id || null;
};

const photoError = (message) => Object.assign(new Error(message), { status: 400 });

// Every stored photo is processed here, whatever the client sent: EXIF
// rotation applied, centre-cropped to 1:1 (the photo editor already sends a
// square), background replaced with white, metadata such as GPS stripped.
// Starts at high quality and only steps down quality, then size, until under
// 300 KB.
const compressPhoto = async (buffer) => {
  let meta;
  try {
    meta = await sharp(buffer, { failOn: 'error' }).metadata();
  } catch (error) {
    throw photoError('This photo could not be read. Please choose another image.');
  }
  const turned = (meta.orientation || 1) >= 5; // EXIF 5-8 swap width and height
  const width = turned ? meta.height : meta.width;
  const height = turned ? meta.width : meta.height;
  if (!width || !height) throw photoError('This photo could not be read. Please choose another image.');
  if (Math.min(width, height) < MIN_PHOTO_SIDE) {
    throw photoError('This photo is too small. Please choose a clearer photo.');
  }

  const side = Math.min(width, height, PHOTO_SIDE);
  let square;
  try {
    square = await sharp(buffer, { failOn: 'error' })
      .rotate()
      .resize(side, side, { fit: 'cover', position: 'centre' })
      .flatten({ background: '#ffffff' })
      .raw()
      .toBuffer({ resolveWithObject: true });
  } catch (error) {
    throw photoError('This photo could not be read. Please choose another image.');
  }
  const cleaned = await whiteBackground({
    data: square.data,
    width: square.info.width,
    height: square.info.height,
    channels: square.info.channels
  });
  if (cleaned.personShare < MIN_PERSON_SHARE) {
    throw photoError('No person was found in this photo. Please choose a clear photo of yourself.');
  }
  const raw = { width: cleaned.width, height: cleaned.height, channels: cleaned.channels };

  // 800 -> 640 -> 512 ... ; by ~200 px any JPEG is far below the limit.
  const sides = [side];
  while (sides[sides.length - 1] > 200) sides.push(Math.round(sides[sides.length - 1] * 0.8));

  for (const size of sides) {
    for (const quality of JPEG_QUALITIES) {
      const out = await sharp(cleaned.data, { raw })
        .resize(size, size)
        .jpeg({ quality, mozjpeg: true })
        .toBuffer();
      if (out.length <= MAX_STORED_BYTES) return out;
    }
  }
  throw new Error('Could not compress the photo under the size limit');
};

const present = (doc) => (doc ? { url: doc.url, updatedAt: doc.updatedAt } : null);

// Turn multer failures (file too large, unexpected field) into a 400.
const receivePhoto = (req, res, next) => {
  upload.single('photo')(req, res, (err) => {
    if (!err) return next();
    const message = err.code === 'LIMIT_FILE_SIZE'
      ? 'This photo is too large. Please choose an image under 5 MB.'
      : 'Could not read the uploaded photo. Please try again.';
    return res.status(400).json({ success: false, message });
  });
};

// @desc    The signed-in person's profile photo, and whether one is required
// @route   GET /api/ihthisabi/profile-photo
// @access  Private (any signed-in role)
router.get('/', protect, async (req, res) => {
  try {
    const ruknId = ruknIdOf(req);
    if (!ruknId) {
      return res.json({ success: true, data: { required: false, photo: null } });
    }

    const doc = await ProfilePhoto.findOne({ ruknId }).lean();
    return res.json({ success: true, data: { required: true, photo: present(doc) } });
  } catch (error) {
    console.error('Profile photo fetch error:', error);
    return res.status(500).json({ success: false, message: 'Could not load your profile photo' });
  }
});

// @desc    Profile photos for a page of RUKN IDs (admin member lists)
// @route   GET /api/ihthisabi/profile-photo/lookup?ruknIds=110346,110347
// @access  Private (main admin)
const MAX_LOOKUP_IDS = 200;
router.get('/lookup', protect, authorize('admin', 'mainAdmin'), async (req, res) => {
  try {
    const ruknIds = [...new Set(
      String(req.query.ruknIds || '')
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean)
    )];

    if (ruknIds.length > MAX_LOOKUP_IDS) {
      return res.status(400).json({ success: false, message: `At most ${MAX_LOOKUP_IDS} RUKN IDs per request` });
    }

    const photos = {};
    if (ruknIds.length) {
      const docs = await ProfilePhoto.find({ ruknId: { $in: ruknIds } }).lean();
      docs.forEach((doc) => { photos[doc.ruknId] = present(doc); });
    }

    return res.json({ success: true, data: { photos } });
  } catch (error) {
    console.error('Profile photo lookup error:', error);
    return res.status(500).json({ success: false, message: 'Could not load profile photos' });
  }
});

// @desc    Upload or replace the signed-in person's profile photo
// @route   POST /api/ihthisabi/profile-photo   (multipart, field "photo")
// @access  Private (rukn, unitAdmin, districtAdmin, mekhalaNazim)
router.post('/', protect, receivePhoto, async (req, res) => {
  const ruknId = ruknIdOf(req);
  if (!ruknId) {
    return res.status(403).json({ success: false, message: 'Profile photos are only for accounts with a RUKN ID' });
  }

  if (!req.file?.buffer?.length) {
    return res.status(400).json({ success: false, message: 'Please choose a photo to upload' });
  }

  if (!detectImageType(req.file.buffer)) {
    return res.status(400).json({ success: false, message: 'Only JPG, PNG or WebP photos are allowed' });
  }

  let compressed;
  try {
    compressed = await compressPhoto(req.file.buffer);
  } catch (error) {
    if (error.status === 400) return res.status(400).json({ success: false, message: error.message });
    console.error('Profile photo compress error:', error);
    return res.status(500).json({ success: false, message: 'Could not process this photo. Please try another one.' });
  }

  let url;
  try {
    url = await uploadToDigitalOcean(compressed, 'profile-photo.jpg', 'image/jpeg');
  } catch (error) {
    console.error('Profile photo upload error:', error);
    return res.status(502).json({ success: false, message: 'Photo upload failed. Please try again.' });
  }

  try {
    const previous = await ProfilePhoto.findOne({ ruknId }).lean();
    const doc = await ProfilePhoto.findOneAndUpdate(
      { ruknId },
      { $set: { url, uploadedByRole: req.user.role } },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
    ).lean();

    // Replaced photo: remove the old file. deleteFromDigitalOcean never throws.
    if (previous?.url && previous.url !== url) deleteFromDigitalOcean(previous.url);

    console.log('Profile photo saved:', ruknId, req.user.role);
    return res.json({
      success: true,
      message: 'Profile photo saved',
      data: { required: true, photo: present(doc) }
    });
  } catch (error) {
    console.error('Profile photo save error:', error);
    // The file is on Spaces but nothing points at it; don't leave it behind.
    deleteFromDigitalOcean(url);
    return res.status(500).json({ success: false, message: 'Could not save your profile photo. Please try again.' });
  }
});

module.exports = router;
