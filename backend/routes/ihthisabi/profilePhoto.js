const express = require('express');
const multer = require('multer');
const ProfilePhoto = require('../../models/ihthisabi/ProfilePhoto');
const { protect, authorize } = require('../../middlewares/ihthisabi/auth');
const { uploadToDigitalOcean, deleteFromDigitalOcean } = require('../../middlewares/digitalOceanCdn');

// Mandatory profile photo for every RUKN ID holder: members, unit admins,
// district admins and mekhala nazims. The main admin has no RUKN ID and is
// never asked for one.
// Mounted at /api/ihthisabi/profile-photo

const router = express.Router();

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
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

  const mimetype = detectImageType(req.file.buffer);
  if (!mimetype) {
    return res.status(400).json({ success: false, message: 'Only JPG, PNG or WebP photos are allowed' });
  }

  let url;
  try {
    url = await uploadToDigitalOcean(req.file.buffer, req.file.originalname, mimetype);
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
