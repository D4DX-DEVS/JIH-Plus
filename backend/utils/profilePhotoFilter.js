const ProfilePhoto = require('../models/ihthisabi/ProfilePhoto');

// "Photo uploaded / not uploaded" filter for the IHTHISABI member lists (admin,
// district admin, unit admin, mekhala nazim). Photos live in their own
// collection keyed by RUKN ID (see routes/ihthisabi/profilePhoto.js), so the
// filter is a ruknId $in / $nin over the RUKN IDs that have a photo.

const PHOTO_FILTERS = new Set(['uploaded', 'missing']);

// 'uploaded' | 'missing' | '' (all) from a query-string value.
const parsePhotoFilter = (value) => (PHOTO_FILTERS.has(value) ? value : '');

const loadPhotoRuknIds = () => ProfilePhoto.distinct('ruknId');

// The member query narrowed by the photo filter; unchanged for "all".
const applyPhotoFilter = (query, photo, photoRuknIds) => {
  if (!photo) return query;
  const ruknId = photo === 'uploaded' ? { $in: photoRuknIds } : { $nin: photoRuknIds };
  return { $and: [query, { ruknId }] };
};

// How many members of a query have a photo and how many do not.
const countPhotos = async (Model, query, photoRuknIds) => {
  const [all, uploaded] = await Promise.all([
    Model.countDocuments(query),
    Model.countDocuments(applyPhotoFilter(query, 'uploaded', photoRuknIds))
  ]);
  return { all, uploaded, missing: all - uploaded };
};

// Adds photoUrl (or null) to each row of a page of members.
const attachPhotoUrls = async (rows) => {
  const ruknIds = [...new Set(rows.map((row) => row.ruknId).filter(Boolean))];
  if (!ruknIds.length) return rows.map((row) => ({ ...row, photoUrl: null }));
  const photos = await ProfilePhoto.find({ ruknId: { $in: ruknIds } }).select('ruknId url').lean();
  const urlByRuknId = new Map(photos.map((photo) => [photo.ruknId, photo.url]));
  return rows.map((row) => ({ ...row, photoUrl: urlByRuknId.get(row.ruknId) || null }));
};

module.exports = {
  parsePhotoFilter,
  loadPhotoRuknIds,
  applyPhotoFilter,
  countPhotos,
  attachPhotoUrls
};
