/**
 * Sync: Abroad Countries catalogue → IHTHISABI Master Data
 *
 * Report forms fill their District / Area / Unit ("masterdata") dropdowns from
 * Master Data (LocationMaster + rukn user strings), not from the Abroad
 * Countries catalogue. This copies every abroad country, area and unit into
 * LocationMaster so an abroad unit admin can pick them in a report:
 *
 *   country title → district
 *   area          → area under that district
 *   unit          → unit under that district and area
 *
 * A district row that differs from the country title only in case is renamed
 * (with the rows under it) to the catalogue spelling, so the dropdown does not
 * list the country twice. Inactive matching rows are reactivated. Nothing is
 * deleted. Safe to re-run after abroad areas/units are added.
 *
 * Usage:
 *   node scripts/syncAbroadMasterData.js --dry-run  (preview only)
 *   node scripts/syncAbroadMasterData.js            (interactive confirm)
 *   node scripts/syncAbroadMasterData.js --yes      (no prompt)
 */

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const mongoose = require('mongoose');
const ihthisabiConnection = require('../config/ihthisabiConnection');
const LocationMaster = require('../models/ihthisabi/LocationMaster');
const AbroadCountry = require('../models/ihthisabi/AbroadCountry');
const AbroadArea = require('../models/ihthisabi/AbroadArea');
const AbroadUnit = require('../models/ihthisabi/AbroadUnit');

const rowKey = (r) => [r.type, r.name, r.district || '', r.area || ''].join('||');
const describe = (r) => `${r.type.padEnd(8)} ${[r.district, r.area, r.name].filter(Boolean).join(' > ')}`;

const askConfirmation = (question) =>
  new Promise((resolve) => {
    const readline = require('readline');
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (answer) => {
      rl.close();
      resolve(['y', 'yes'].includes(String(answer).trim().toLowerCase()));
    });
  });

const main = async () => {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const force = args.includes('--yes') || args.includes('-y');

  // LocationMaster lives on the default connection (MONGODB_URI); the abroad
  // catalogue on the IHTHISABI one.
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is missing in environment variables.');
  if (!ihthisabiConnection.ihthisabiUri) throw new Error('IHTHISABI_MONGODB_URI is missing in environment variables.');
  await Promise.all([
    mongoose.connect(process.env.MONGODB_URI, { autoIndex: false }),
    ihthisabiConnection.asPromise(),
  ]);
  console.log('✓ Connected\n');

  const [countries, areas, units, masterRows] = await Promise.all([
    AbroadCountry.find().lean(),
    AbroadArea.find().lean(),
    AbroadUnit.find().lean(),
    LocationMaster.find().lean(),
  ]);
  const countryById = new Map(countries.map((c) => [String(c._id), c]));
  const areaById = new Map(areas.map((a) => [String(a._id), a]));

  // ── rows the catalogue needs in Master Data ────────────────────────────────
  const wanted = [];
  const skipped = [];
  countries.forEach((c) => wanted.push({ type: 'district', name: c.title, district: '', area: '' }));
  areas.forEach((a) => {
    const c = countryById.get(String(a.countryId));
    if (!c) return skipped.push(`area "${a.title}": country ${a.countryId} not found`);
    wanted.push({ type: 'area', name: a.title, district: c.title, area: '' });
  });
  units.forEach((u) => {
    const a = areaById.get(String(u.areaId));
    const c = a && countryById.get(String(a.countryId));
    if (!c) return skipped.push(`unit "${u.title}": area ${u.areaId} or its country not found`);
    wanted.push({ type: 'unit', name: u.title, district: c.title, area: a.title });
  });

  // ── district rows spelled with a different case → rename ───────────────────
  const renames = [];
  const exactDistricts = new Set(masterRows.filter((r) => r.type === 'district').map((r) => r.name));
  countries.forEach((c) => {
    if (exactDistricts.has(c.title)) return;
    const variant = masterRows.find(
      (r) => r.type === 'district' && r.name.toLowerCase() === c.title.toLowerCase()
    );
    if (variant) renames.push({ from: variant.name, to: c.title, id: variant._id });
  });
  // Plan the rest against Master Data as it will be after the renames.
  const renamed = new Map(renames.map((r) => [r.from, r.to]));
  const existing = new Map(
    masterRows.map((r) => {
      const row = { ...r };
      if (row.type === 'district' && renamed.has(row.name)) row.name = renamed.get(row.name);
      if (renamed.has(row.district)) row.district = renamed.get(row.district);
      return [rowKey(row), row];
    })
  );

  const inserts = [];
  const reactivate = [];
  wanted.forEach((w) => {
    const hit = existing.get(rowKey(w));
    if (!hit) inserts.push(w);
    else if (!hit.isActive) reactivate.push(hit);
  });

  // ── report ─────────────────────────────────────────────────────────────────
  console.log(`Abroad catalogue: ${countries.length} countries, ${areas.length} areas, ${units.length} units`);
  console.log(`Master Data rows: ${masterRows.length}\n`);
  if (skipped.length) {
    console.log('Skipped (broken catalogue refs):');
    skipped.forEach((s) => console.log(`  - ${s}`));
  }
  console.log(`Rename district (case) : ${renames.length}`);
  renames.forEach((r) => console.log(`  "${r.from}" → "${r.to}" (and the rows under it)`));
  console.log(`Add                    : ${inserts.length}`);
  inserts.forEach((r) => console.log(`  + ${describe(r)}`));
  console.log(`Reactivate             : ${reactivate.length}`);
  reactivate.forEach((r) => console.log(`  ↺ ${describe(r)}`));
  console.log(`Already in sync        : ${wanted.length - inserts.length - reactivate.length}`);

  if (!renames.length && !inserts.length && !reactivate.length) {
    console.log('\n✓ Nothing to do');
    return;
  }
  if (dryRun) {
    console.log('\n(dry run — nothing written)');
    return;
  }
  if (!force && !(await askConfirmation('\nApply these changes? (y/N): '))) {
    console.log('Aborted.');
    return;
  }

  // ── apply ──────────────────────────────────────────────────────────────────
  for (const r of renames) {
    await LocationMaster.updateOne({ _id: r.id }, { $set: { name: r.to } });
    await LocationMaster.updateMany({ type: { $ne: 'district' }, district: r.from }, { $set: { district: r.to } });
  }
  if (inserts.length) await LocationMaster.insertMany(inserts.map((r) => ({ ...r, isActive: true })));
  if (reactivate.length) {
    await LocationMaster.updateMany({ _id: { $in: reactivate.map((r) => r._id) } }, { $set: { isActive: true } });
  }

  console.log('\n✓ Sync completed');
  console.log(`  Renamed: ${renames.length}  Added: ${inserts.length}  Reactivated: ${reactivate.length}`);
};

main()
  .catch((error) => {
    console.error('\n✗ Sync failed:', error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await Promise.allSettled([mongoose.disconnect(), ihthisabiConnection.close()]);
  });
