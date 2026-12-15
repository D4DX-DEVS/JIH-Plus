const express = require('express');
const Mekhala = require('../../models/ihthisabi/Mekhala');
const User = require('../../models/ihthisabi/User');
const { protect } = require('../../middlewares/ihthisabi/auth');
const { parsePagination, buildPaginationMeta } = require('../../utils/pagination');
const {
  parsePhotoFilter,
  loadPhotoRuknIds,
  applyPhotoFilter,
  countPhotos,
  attachPhotoUrls
} = require('../../utils/profilePhotoFilter');

// Mekhala Nazim: the members of the districts in their mekhala.
// Mounted at /api/mekhalanazim

const router = express.Router();

const escapeRegex = (value = '') => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Same district matching as the district admin's member list (districtAdmin.js):
// case-insensitive exact name, as written or with any "(...)" removed.
const districtPatterns = (districts) => [...new Set(districts.flatMap((name) => {
  const raw = String(name || '').trim();
  const stripped = raw.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  return [raw, stripped];
}).filter(Boolean))].map((name) => new RegExp(`^${escapeRegex(name)}$`, 'i'));

const requireNazim = (req, res, next) => {
  if (req.user?.role !== 'mekhalaNazim') {
    return res.status(403).json({ success: false, message: 'Access denied. Mekhala nazim access required.' });
  }
  return next();
};

// @desc    Members of the nazim's mekhala (search, district and photo filters)
// @route   GET /api/mekhalanazim/members?search=&district=&photo=uploaded|missing&page=&limit=
// @access  Private (Mekhala Nazim)
router.get('/members', protect, requireNazim, async (req, res) => {
  try {
    const mekhala = await Mekhala.findById(req.user.mekhala).select('name districts').lean();
    if (!mekhala) {
      return res.status(404).json({ success: false, message: 'Mekhala not found' });
    }

    const districts = [...(mekhala.districts || [])].sort();
    const search = String(req.query.search || '').trim();
    const district = String(req.query.district || '').trim();
    const { page, limit, skip } = parsePagination(req.query);

    // A district filter only ever narrows to one of the mekhala's own districts.
    const scopeDistricts = district ? districts.filter((name) => name === district) : districts;
    const query = { role: 'rukn', district: { $in: districtPatterns(scopeDistricts) } };
    if (search) {
      const searchRegex = { $regex: escapeRegex(search), $options: 'i' };
      query.$or = [{ name: searchRegex }, { ruknId: searchRegex }, { unit: searchRegex }, { area: searchRegex }];
    }

    // Photo filter counts cover search + district but not the photo filter itself.
    const photoRuknIds = await loadPhotoRuknIds();
    const listQuery = applyPhotoFilter(query, parsePhotoFilter(req.query.photo), photoRuknIds);

    const [members, total, photoCounts] = await Promise.all([
      User.find(listQuery)
        .select('ruknId name gender district area unit isActive memberCategory')
        .sort({ district: 1, area: 1, unit: 1, name: 1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      User.countDocuments(listQuery),
      countPhotos(User, query, photoRuknIds)
    ]);

    return res.json({
      success: true,
      data: {
        members: await attachPhotoUrls(members),
        photoCounts,
        mekhala: mekhala.name,
        districts,
        pagination: buildPaginationMeta(total, page, limit)
      }
    });
  } catch (error) {
    console.error('Get mekhala nazim members error:', error);
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

module.exports = router;
