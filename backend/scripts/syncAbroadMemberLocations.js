/**
 * Repair: abroad members' location strings → their abroad country > area > unit
 *
 * The Abroad Members page places a member by the abroadCountry / abroadArea /
 * abroadUnit refs; All Members, its filters, rosters and the submission form
 * read the plain country / district / area / unit strings. Transfers and "Mark
 * as Abroad" used to set only the refs, so the strings kept the member's old
 * Kerala place (or an old country). This copies each abroad member's refs into
 * the strings, the same way the admin routes now do on every save
 * (utils/abroadLocation.js):
 *
 *   country title → country (upper case) and district
 *   area title    → area   (blank when the member has no area)
 *   unit title    → unit   ('-' when the member has no unit)
 *
 * An area ref outside the member's country, or a unit ref outside the area,
 * is cleared. Before writing, every changed member's old values are saved to
 * abroad-member-locations-backup-<time>.json next to this backend.
 *
 * Usage:
 *   node scripts/syncAbroadMemberLocations.js --dry-run  (preview only)
 *   node scripts/syncAbroadMemberLocations.js            (interactive confirm)
 *   node scripts/syncAbroadMemberLocations.js --yes      (no prompt)
 */

const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const ihthisabiConnection = require('../config/ihthisabiConnection');
const User = require('../models/ihthisabi/User');
const AbroadCountry = require('../models/ihthisabi/AbroadCountry');
const AbroadArea = require('../models/ihthisabi/AbroadArea');
const AbroadUnit = require('../models/ihthisabi/AbroadUnit');
const { abroadLocationFields } = require('../utils/abroadLocation');

const FIELDS = ['country', 'district', 'area', 'unit', 'abroadCountry', 'abroadArea', 'abroadUnit'];
const same = (a, b) => String(a ?? '') === String(b ?? '');

const askConfirmation = (question) =>
  new Promise((resolve) => {
    const readline = require('readline');
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim().toLowerCase() === 'yes');
    });
  });

const main = async () => {
  const dryRun = process.argv.includes('--dry-run');
  const autoYes = process.argv.includes('--yes');
  await ihthisabiConnection.asPromise();

  const [countries, areas, units, members] = await Promise.all([
    AbroadCountry.find().lean(),
    AbroadArea.find().lean(),
    AbroadUnit.find().lean(),
    User.find({ isAbroad: true }).select(['ruknId', 'name', ...FIELDS].join(' ')).lean()
  ]);
  const byId = (rows) => new Map(rows.map((r) => [String(r._id), r]));
  const countryById = byId(countries);
  const areaById = byId(areas);
  const unitById = byId(units);

  const changes = [];
  const noCountry = [];
  const clearedRefs = [];
  for (const m of members) {
    const country = countryById.get(String(m.abroadCountry));
    if (!country) { noCountry.push(m); continue; }
    const area = areaById.get(String(m.abroadArea));
    const areaInCountry = area && same(area.countryId, country._id) ? area : null;
    const unit = unitById.get(String(m.abroadUnit));
    const unitInArea = areaInCountry && unit && same(unit.areaId, areaInCountry._id) ? unit : null;
    if ((m.abroadArea && !areaInCountry) || (m.abroadUnit && !unitInArea)) clearedRefs.push(m);

    const next = abroadLocationFields({ country, area: areaInCountry, unit: unitInArea });
    const changed = FIELDS.filter((f) => !same(m[f], next[f]));
    if (changed.length) changes.push({ member: m, next, changed });
  }

  // Kerala members placed in a district that is really an abroad country:
  // reported only, since their abroad area and unit are unknown.
  const titles = countries.map((c) => c.title);
  const domesticInAbroadDistrict = await User.find({
    role: 'rukn', isAbroad: { $ne: true },
    district: { $in: titles.map((t) => new RegExp(`^${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i')) }
  }).select('ruknId name district area unit').lean();

  console.log(`Abroad members: ${members.length}`);
  console.log(`To update:      ${changes.length}`);
  const fieldCounts = {};
  changes.forEach((c) => c.changed.forEach((f) => { fieldCounts[f] = (fieldCounts[f] || 0) + 1; }));
  console.log('Fields changing:', fieldCounts);
  console.log('\nSample (first 15):');
  changes.slice(0, 15).forEach(({ member: m, next }) => {
    const from = [m.country || '∅', m.district || '∅', m.area || '∅', m.unit || '∅'].join(' / ');
    const to = [next.country, next.district, next.area || '∅', next.unit].join(' / ');
    console.log(`  ${m.ruknId.padEnd(8)} ${from}  →  ${to}`);
  });
  if (clearedRefs.length) {
    console.log(`\nArea/unit refs outside the member's country/area (cleared): ${clearedRefs.length}`);
    clearedRefs.forEach((m) => console.log(`  ${m.ruknId} ${m.name}`));
  }
  if (noCountry.length) {
    console.log(`\nAbroad members with no valid abroad country (skipped, fix by hand): ${noCountry.length}`);
    noCountry.forEach((m) => console.log(`  ${m.ruknId} ${m.name}`));
  }
  if (domesticInAbroadDistrict.length) {
    console.log(`\nKerala members whose district is an abroad country (not changed, review by hand): ${domesticInAbroadDistrict.length}`);
    domesticInAbroadDistrict.forEach((m) => console.log(`  ${m.ruknId} ${m.name}: ${m.district} / ${m.area} / ${m.unit}`));
  }

  if (dryRun || changes.length === 0) {
    console.log(dryRun ? '\nDry run: nothing written.' : '\nNothing to update.');
    return;
  }
  if (!autoYes && !(await askConfirmation(`\nUpdate ${changes.length} abroad members? Type "yes": `))) {
    console.log('Cancelled.');
    return;
  }

  const backupPath = path.join(__dirname, '..', `abroad-member-locations-backup-${Date.now()}.json`);
  fs.writeFileSync(backupPath, JSON.stringify(changes.map(({ member: m }) => m), null, 2));
  console.log(`Backup written: ${backupPath}`);

  const result = await User.bulkWrite(changes.map(({ member, next }) => ({
    updateOne: { filter: { _id: member._id, isAbroad: true }, update: { $set: next } }
  })), { ordered: false });
  console.log(`Updated ${result.modifiedCount} of ${changes.length}.`);
};

main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(() => ihthisabiConnection.close());
