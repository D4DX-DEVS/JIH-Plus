const AbroadCountry = require('../models/ihthisabi/AbroadCountry');
const AbroadArea = require('../models/ihthisabi/AbroadArea');
const AbroadUnit = require('../models/ihthisabi/AbroadUnit');

// An abroad member's place is their abroad country > area > unit refs (the
// Abroad Members page reads those). The plain location strings that All
// Members, its filters, district rosters and the submission form read are
// copied from the refs, mapped the way report consolidation and Master Data
// already place abroad members:
//   country title -> country and district, area title -> area, unit title -> unit
// so every page shows the same place.

const abroadError = (message) => Object.assign(new Error(message), { status: 400 });

// The member's refs as one chain: an area outside the country, or a unit
// outside the area (left over from a country or area change), is dropped.
const resolveAbroadChain = async ({ abroadCountry, abroadArea, abroadUnit }) => {
  const [country, area, unit] = await Promise.all([
    abroadCountry ? AbroadCountry.findById(abroadCountry).lean() : null,
    abroadArea ? AbroadArea.findById(abroadArea).lean() : null,
    abroadUnit ? AbroadUnit.findById(abroadUnit).lean() : null
  ]);
  if (!country) throw abroadError('Choose the abroad country for this member');
  const areaInCountry = area && String(area.countryId) === String(country._id) ? area : null;
  const unitInArea = areaInCountry && unit && String(unit.areaId) === String(areaInCountry._id) ? unit : null;
  return { country, area: areaInCountry, unit: unitInArea };
};

const abroadLocationFields = ({ country, area, unit }) => ({
  abroadCountry: country._id,
  abroadArea: area ? area._id : null,
  abroadUnit: unit ? unit._id : null,
  country: country.title.toUpperCase(),
  district: country.title,
  area: area ? area.title : '',
  unit: unit ? unit.title : '-' // abroad members with no unit yet keep the '-' placeholder
});

// Sets the refs and location strings of an abroad member document from its
// current refs. Throws (status 400) when the member has no abroad country.
const applyAbroadLocation = async (user) => {
  Object.assign(user, abroadLocationFields(await resolveAbroadChain(user)));
  return user;
};

// Master Data lists the abroad countries as districts, so the Kerala location
// pickers offer them too. A member placed there must be made abroad instead,
// or the Abroad Members page (which reads the refs) would not list them.
const rejectAbroadDistrict = async (district) => {
  const name = String(district || '').trim();
  if (!name) return;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const country = await AbroadCountry.findOne({ title: new RegExp(`^${escaped}$`, 'i') }).select('title').lean();
  if (country) {
    throw abroadError(`${country.title} is an abroad country. Mark the member as abroad and choose it there.`);
  }
};

module.exports = { resolveAbroadChain, abroadLocationFields, applyAbroadLocation, rejectAbroadDistrict };
