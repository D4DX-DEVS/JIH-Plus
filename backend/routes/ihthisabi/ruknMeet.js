const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const XLSX = require('xlsx');
const User = require('../../models/ihthisabi/User');
const ProfilePhoto = require('../../models/ihthisabi/ProfilePhoto');
const RuknMeetPass = require('../../models/ihthisabi/RuknMeetPass');
const { protect, authorize } = require('../../middlewares/ihthisabi/auth');
const { parsePagination, buildPaginationMeta } = require('../../utils/pagination');
const { attachPhotoUrls } = require('../../utils/profilePhotoFilter');
const { csvDateTime, sendCsv } = require('../../utils/ihthisabiReportSubmissions');
const { writeBadgePdf } = require('../../utils/ruknMeetBadgePdf');

// Rukn Meet: attendance marking (present / absent / leave), entry pass badges
// and QR check-in / check-out.
// Mounted at /api/ihthisabi/rukn-meet, main admin only.

const router = express.Router();
router.use(protect);
router.use(authorize('admin', 'mainAdmin'));

const serverError = (res, what, error) => {
  console.error(`Rukn Meet ${what} error:`, error);
  return res.status(500).json({ success: false, message: `Could not ${what}. Please try again.` });
};

// ── Members ────────────────────────────────────────────────────────────────

// '-' is how members without a unit are stored.
const placeName = (value) => {
  const name = String(value || '').trim().replace(/\s+/g, ' ');
  return name === '-' ? '' : name;
};
// Different casings of a place ("ERNAKULAM" / "Ernakulam") are one place.
const placeKey = (value) => placeName(value).toUpperCase();

const { compare } = new Intl.Collator('en', { sensitivity: 'base', numeric: true });
// Badge and attendance order: district, area, unit, then member name, A to Z.
const byPlaceAndName = (a, b) => compare(a.district, b.district)
  || compare(a.area, b.area)
  || compare(a.unit, b.unit)
  || compare(a.name, b.name)
  || compare(a.ruknId, b.ruknId);

const toMember = (user) => ({
  ruknId: user.ruknId,
  name: placeName(user.name),
  district: placeName(user.district),
  area: placeName(user.area),
  unit: placeName(user.unit),
  addedAt: user.createdAt
});

const HAS_ID = { ruknId: { $nin: [null, ''] } };
const ACTIVE = { role: 'rukn', isActive: { $ne: false } };

const loadMembers = async (query) => {
  const users = await User.find({ ...query, ...HAS_ID })
    .select('ruknId name district area unit createdAt')
    .lean();
  return users.map(toMember).sort(byPlaceAndName);
};

const inPlace = (member, place, levels) => levels.every((level) => (
  placeKey(member[level]) === placeKey(place[level])
));

// Which location levels each kind of download is narrowed by.
const SCOPE_LEVELS = {
  all: [],
  district: ['district'],
  area: ['district', 'area'],
  unit: ['district', 'area', 'unit']
};

// ── Passes ─────────────────────────────────────────────────────────────────

const CODE_PREFIX = 'JIHRM-';
const CODE_PATTERN = /^JIHRM-[A-Z2-9]{16}$/;
const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32, so every byte & 31 is fair
const newCode = () => CODE_PREFIX
  + [...crypto.randomBytes(16)].map((byte) => CODE_LETTERS[byte & 31]).join('');

// Creates passes for members who have none yet. An existing code is never
// replaced: it may already be on a printed badge.
const ensurePasses = async (ruknIds) => {
  const existing = new Set(await RuknMeetPass.distinct('ruknId', { ruknId: { $in: ruknIds } }));
  const missing = ruknIds.filter((ruknId) => !existing.has(ruknId));
  if (!missing.length) return;
  try {
    await RuknMeetPass.insertMany(missing.map((ruknId) => ({ ruknId, code: newCode() })), { ordered: false });
  } catch (error) {
    // Another request created the same member's pass first; that one is kept.
    if (error.code !== 11000) throw error;
  }
};

const ATTENDANCE_LABELS = { present: 'Present', absent: 'Absent', leave: 'Leave', unmarked: 'Unmarked' };

// A member who checked in is present, whatever was marked before.
const attendanceOf = (pass) => (pass?.checkInAt ? 'present' : pass?.attendance || null);

// RUKN ID -> absent | leave: the members who must not get a badge.
const loadBlocked = async () => {
  const passes = await RuknMeetPass.find({ attendance: { $in: ['absent', 'leave'] }, checkInAt: null })
    .select('ruknId attendance')
    .lean();
  return new Map(passes.map((pass) => [pass.ruknId, pass.attendance]));
};

// ── Badges ─────────────────────────────────────────────────────────────────

const JOB_LIFETIME_MS = 60 * 60 * 1000;
const jobs = new Map();
let lastJob = Promise.resolve(); // one file at a time: the server has one CPU

const runBadgeJob = async (job, members) => {
  job.status = 'running';
  try {
    const ofMembers = { ruknId: { $in: members.map((member) => member.ruknId) } };
    await ensurePasses(members.map((member) => member.ruknId));
    const passes = await RuknMeetPass.find(ofMembers).select('ruknId code').lean();
    const codes = new Map(passes.map((pass) => [pass.ruknId, pass.code]));
    const withPhotos = await attachPhotoUrls(members);
    job.withoutPhoto = withPhotos.filter((member) => !member.photoUrl).length;
    job.photoFailures = await writeBadgePdf(
      withPhotos.map((member) => ({
        ...member,
        place: member.unit || member.area,
        code: codes.get(member.ruknId)
      })),
      job.file,
      (done) => { job.done = done; }
    );
    await RuknMeetPass.updateMany(ofMembers, { $set: { hasBadge: true } });
    job.status = 'completed';
  } catch (error) {
    console.error('Rukn Meet badge generation error:', error);
    job.status = 'failed';
  }
  setTimeout(() => {
    jobs.delete(job.id);
    fs.rm(job.file, { force: true }, () => {});
  }, JOB_LIFETIME_MS).unref();
};

const presentJob = (job) => ({
  id: job.id,
  status: job.status,
  done: job.done,
  total: job.total,
  withoutPhoto: job.withoutPhoto,
  photoFailures: job.photoFailures
});

// @desc    Districts > areas > units that have members, with how many members
//          each has, how many are marked absent or leave (no badge), and how
//          many of the others have no profile photo
// @route   GET /api/ihthisabi/rukn-meet/options
router.get('/options', async (req, res) => {
  try {
    const [members, blocked, photoRuknIds, withoutId] = await Promise.all([
      loadMembers(ACTIVE),
      loadBlocked(),
      ProfilePhoto.distinct('ruknId'),
      User.countDocuments({ ...ACTIVE, ruknId: { $in: [null, ''] } })
    ]);
    const hasPhoto = new Set(photoRuknIds);

    const newNode = (name) => ({
      name, count: 0, absent: 0, leave: 0, withoutPhoto: 0, children: new Map()
    });
    const root = newNode('');
    members.forEach((member) => {
      const nodes = [root];
      SCOPE_LEVELS.unit.forEach((level) => {
        const { children } = nodes[nodes.length - 1];
        const key = placeKey(member[level]);
        if (!children.has(key)) children.set(key, newNode(member[level]));
        nodes.push(children.get(key));
      });
      nodes.forEach((node) => {
        node.count += 1;
        if (blocked.has(member.ruknId)) node[blocked.get(member.ruknId)] += 1;
        else if (!hasPhoto.has(member.ruknId)) node.withoutPhoto += 1;
      });
    });
    const present = ({ children, ...node }) => ({ ...node, children: [...children.values()].map(present) });

    res.json({ success: true, data: { ...present(root), withoutId } });
  } catch (error) {
    serverError(res, 'load the member list', error);
  }
});

// @desc    Every active member in print order, for ticking the ones to print
// @route   GET /api/ihthisabi/rukn-meet/members
//          -> { members: [{ ruknId, name, district, area, unit, addedAt, attendance, hasBadge, hasPhoto }] }
router.get('/members', async (req, res) => {
  try {
    const [members, passes, photoRuknIds] = await Promise.all([
      loadMembers(ACTIVE),
      RuknMeetPass.find().select('ruknId hasBadge attendance checkInAt checkOutAt').lean(),
      ProfilePhoto.distinct('ruknId')
    ]);
    const passByRuknId = new Map(passes.map((pass) => [pass.ruknId, pass]));
    const withPhoto = new Set(photoRuknIds);
    res.json({
      success: true,
      data: {
        members: members.map((member) => {
          const pass = passByRuknId.get(member.ruknId);
          return {
            ...member,
            attendance: attendanceOf(pass),
            hasBadge: stageOf(pass) !== 'noBadge',
            hasPhoto: withPhoto.has(member.ruknId)
          };
        })
      }
    });
  } catch (error) {
    serverError(res, 'load the members', error);
  }
});

// @desc    Start a badge PDF. Members marked absent or leave are left out.
// @route   POST /api/ihthisabi/rukn-meet/badges
//          { scope: all|district|area|unit, district, area, unit }
//          or { scope: member, ruknIds: [...] } (or a single ruknId)
router.post('/badges', async (req, res) => {
  try {
    const { scope, ruknId, ruknIds = [ruknId] } = req.body || {};
    const chosenIds = [ruknIds].flat().filter(Boolean).map(String);
    const levels = Object.hasOwn(SCOPE_LEVELS, scope) ? SCOPE_LEVELS[scope] : null;
    if (!levels && scope !== 'member') {
      return res.status(400).json({ success: false, message: 'Choose which badges to download' });
    }
    if (scope === 'member' && !chosenIds.length) {
      return res.status(400).json({ success: false, message: 'Choose at least one member' });
    }

    const selected = scope === 'member'
      ? await loadMembers({ $and: [ACTIVE, { ruknId: { $in: chosenIds } }] })
      : (await loadMembers(ACTIVE)).filter((member) => inPlace(member, req.body, levels));
    if (!selected.length) {
      return res.status(404).json({ success: false, message: 'No active members found for this selection' });
    }
    const blocked = await loadBlocked();
    const members = selected.filter((member) => !blocked.has(member.ruknId));
    if (!members.length) {
      return res.status(409).json({
        success: false,
        message: scope === 'member' && selected.length === 1
          ? `${selected[0].name} is marked ${ATTENDANCE_LABELS[blocked.get(selected[0].ruknId)]}, so no badge can be generated.`
          : 'Everyone in this selection is marked Absent or Leave, so there are no badges to generate.'
      });
    }

    const id = crypto.randomUUID();
    const job = {
      id,
      status: 'queued',
      done: 0,
      total: members.length,
      withoutPhoto: 0,
      photoFailures: [],
      file: path.join(os.tmpdir(), `rukn-meet-${id}.pdf`)
    };
    jobs.set(id, job);
    lastJob = lastJob.then(() => runBadgeJob(job, members));

    return res.status(202).json({ success: true, data: presentJob(job) });
  } catch (error) {
    return serverError(res, 'start the badge file', error);
  }
});

// @desc    Progress of a badge PDF
// @route   GET /api/ihthisabi/rukn-meet/badges/:id
router.get('/badges/:id', (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ success: false, message: 'This badge file is no longer available. Generate it again.' });
  return res.json({ success: true, data: presentJob(job) });
});

// @desc    Download a finished badge PDF
// @route   GET /api/ihthisabi/rukn-meet/badges/:id/file
router.get('/badges/:id/file', (req, res) => {
  const job = jobs.get(req.params.id);
  if (job?.status !== 'completed') {
    return res.status(404).json({ success: false, message: 'This badge file is not ready. Generate it again.' });
  }
  return res.download(job.file, 'rukn-meet-badges.pdf');
});

// ── Check-in / check-out ───────────────────────────────────────────────────

// @desc    Check a scanned badge in or out. Each badge checks in once and checks
//          out once, and only after checking in. The rule sits in the update
//          filter itself, so two phones scanning one badge cannot both succeed.
//          Someone marked absent or leave who turns up can check in, and counts
//          as present from then on; `marked` tells the gate what it was.
// @route   POST /api/ihthisabi/rukn-meet/scan   { code, action: checkIn|checkOut }
//          -> { outcome, member, marked, checkInAt, checkOutAt }
router.post('/scan', async (req, res) => {
  try {
    const { action } = req.body || {};
    if (action !== 'checkIn' && action !== 'checkOut') {
      return res.status(400).json({ success: false, message: 'Choose check-in or check-out' });
    }
    const code = String(req.body.code || '').trim().toUpperCase();
    const pass = CODE_PATTERN.test(code) ? await RuknMeetPass.findOne({ code }).lean() : null;
    if (!pass) return res.json({ success: true, data: { outcome: 'unknown' } });

    const user = await User.findOne({ role: 'rukn', ruknId: pass.ruknId })
      .select('ruknId name district area unit isActive')
      .lean();
    const [member] = await attachPhotoUrls([user ? toMember(user) : { ruknId: pass.ruknId }]);
    const reply = (outcome, { checkInAt, checkOutAt }) => res.json({
      success: true,
      data: { outcome, member, marked: attendanceOf(pass), checkInAt, checkOutAt }
    });

    if (action === 'checkIn') {
      if (!pass.checkInAt && (!user || user.isActive === false)) return reply('inactive', pass);
      const updated = await RuknMeetPass.findOneAndUpdate(
        { _id: pass._id, checkInAt: null },
        { $set: { checkInAt: new Date() } },
        { new: true }
      ).lean();
      if (updated) return reply('checkedIn', updated);
      return reply('alreadyCheckedIn', await RuknMeetPass.findById(pass._id).lean());
    }

    const updated = await RuknMeetPass.findOneAndUpdate(
      { _id: pass._id, checkInAt: { $ne: null }, checkOutAt: null },
      { $set: { checkOutAt: new Date() } },
      { new: true }
    ).lean();
    if (updated) return reply('checkedOut', updated);
    const current = await RuknMeetPass.findById(pass._id).lean();
    return reply(current.checkInAt ? 'alreadyCheckedOut' : 'notCheckedIn', current);
  } catch (error) {
    return serverError(res, 'record this scan', error);
  }
});

// ── Attendance ─────────────────────────────────────────────────────────────

// How far each member has got: no badge, badge, checked in, checked out.
const STAGE_LABELS = {
  noBadge: 'No badge', badge: 'Badge generated', checkedIn: 'Checked in', checkedOut: 'Checked out'
};
const stageOf = (pass) => {
  if (pass?.checkOutAt) return 'checkedOut';
  if (pass?.checkInAt) return 'checkedIn';
  // Passes from before `hasBadge` existed were only created with a badge.
  return pass && pass.hasBadge !== false ? 'badge' : 'noBadge';
};

// Every active member plus anyone who has checked in, narrowed by the query's
// district / area / unit / search / attendance / stage. The counts beside each
// attendance and stage filter honour every filter except their own.
const loadAttendance = async (query) => {
  const passes = await RuknMeetPass.find()
    .select('ruknId hasBadge attendance checkInAt checkOutAt')
    .lean();
  const passByRuknId = new Map(passes.map((pass) => [pass.ruknId, pass]));
  const attended = passes.filter((pass) => pass.checkInAt);
  const members = await loadMembers({
    role: 'rukn',
    $or: [{ isActive: { $ne: false } }, { ruknId: { $in: attended.map((pass) => pass.ruknId) } }]
  });
  // Keep the record of someone deleted from the portal after they attended.
  const known = new Set(members.map((member) => member.ruknId));
  attended.filter((pass) => !known.has(pass.ruknId)).forEach((pass) => {
    members.push(toMember({ ruknId: pass.ruknId, name: '(Deleted member)' }));
  });

  const levels = SCOPE_LEVELS.unit.filter((level) => query[level]);
  const search = String(query.search || '').trim().toLowerCase();
  const matching = members
    .filter((member) => inPlace(member, query, levels))
    .filter((member) => !search
      || member.name.toLowerCase().includes(search)
      || member.ruknId.toLowerCase().includes(search))
    .map((member) => {
      const pass = passByRuknId.get(member.ruknId);
      return {
        ...member,
        attendance: attendanceOf(pass),
        stage: stageOf(pass),
        checkInAt: pass?.checkInAt || null,
        checkOutAt: pass?.checkOutAt || null
      };
    });

  const filters = {
    attendance: { labels: ATTENDANCE_LABELS, of: (row) => row.attendance || 'unmarked' },
    stage: { labels: STAGE_LABELS, of: (row) => row.stage }
  };
  const matches = (row, name) => !query[name] || filters[name].of(row) === query[name];
  const countBy = (name, rows) => {
    const counts = { all: rows.length };
    Object.keys(filters[name].labels).forEach((key) => { counts[key] = 0; });
    rows.forEach((row) => { counts[filters[name].of(row)] += 1; });
    return counts;
  };
  return {
    rows: matching.filter((row) => matches(row, 'attendance') && matches(row, 'stage')),
    attendanceCounts: countBy('attendance', matching.filter((row) => matches(row, 'stage'))),
    stageCounts: countBy('stage', matching.filter((row) => matches(row, 'attendance')))
  };
};

// @desc    Attendance list
// @route   GET /api/ihthisabi/rukn-meet/attendance
//          ?attendance=present|absent|leave|unmarked&stage=noBadge|badge|checkedIn|checkedOut
//          &district=&area=&unit=&search=&page=&limit=
router.get('/attendance', async (req, res) => {
  try {
    const { page, limit, skip } = parsePagination(req.query, 20);
    const { rows, attendanceCounts, stageCounts } = await loadAttendance(req.query);
    res.json({
      success: true,
      data: {
        rows: rows.slice(skip, skip + limit),
        attendanceCounts,
        stageCounts,
        pagination: buildPaginationMeta(rows.length, page, limit)
      }
    });
  } catch (error) {
    serverError(res, 'load the attendance list', error);
  }
});

// @desc    Mark attendance: one member, or everyone the list's filters match.
//          Members who have checked in are present and are not changed.
// @route   PUT /api/ihthisabi/rukn-meet/attendance
//          { attendance: present|absent|leave|null, ruknId } or { attendance, filter }
//          -> { marked, checkedIn }
router.put('/attendance', async (req, res) => {
  try {
    const { attendance, ruknId, filter } = req.body || {};
    if (![null, 'present', 'absent', 'leave'].includes(attendance)) {
      return res.status(400).json({ success: false, message: 'Choose present, absent or leave' });
    }
    if (!ruknId === !filter) {
      return res.status(400).json({ success: false, message: 'Choose whose attendance to mark' });
    }

    const members = ruknId
      ? await loadMembers({ $and: [ACTIVE, { ruknId: String(ruknId) }] })
      : (await loadAttendance(filter)).rows;
    if (!members.length) {
      return res.status(404).json({ success: false, message: 'No active members found to mark' });
    }

    const ruknIds = members.map((member) => member.ruknId);
    await ensurePasses(ruknIds);
    const { matchedCount } = await RuknMeetPass.updateMany(
      { ruknId: { $in: ruknIds }, checkInAt: null },
      { $set: { attendance } },
      { runValidators: true }
    );
    if (ruknId && !matchedCount) {
      return res.status(409).json({
        success: false,
        message: `${members[0].name} has already checked in, so they stay Present.`
      });
    }
    return res.json({ success: true, data: { marked: matchedCount, checkedIn: ruknIds.length - matchedCount } });
  } catch (error) {
    return serverError(res, 'mark attendance', error);
  }
});

// @desc    The attendance list as a file, with the list's current filters
// @route   GET /api/ihthisabi/rukn-meet/attendance/export?format=csv|xlsx
router.get('/attendance/export', async (req, res) => {
  try {
    const { rows } = await loadAttendance(req.query);
    const time = (date) => (date ? csvDateTime(date) : ''); // Indian time
    const table = [
      ['No', 'Rukn ID', 'Name', 'District', 'Area', 'Unit', 'Attendance', 'Badge status', 'Check-in time', 'Check-out time'],
      ...rows.map((row, i) => [
        i + 1, row.ruknId, row.name, row.district, row.area, row.unit,
        ATTENDANCE_LABELS[row.attendance || 'unmarked'], STAGE_LABELS[row.stage], time(row.checkInAt), time(row.checkOutAt)
      ])
    ];

    if (req.query.format !== 'xlsx') return sendCsv(res, 'rukn-meet-attendance.csv', table);

    const sheet = XLSX.utils.aoa_to_sheet(table);
    sheet['!cols'] = [6, 11, 32, 20, 22, 24, 12, 16, 18, 18].map((wch) => ({ wch }));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, 'Attendance');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="rukn-meet-attendance.xlsx"');
    return res.send(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }));
  } catch (error) {
    return serverError(res, 'export the attendance list', error);
  }
});

module.exports = router;
