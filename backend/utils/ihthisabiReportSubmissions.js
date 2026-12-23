// ── Report submissions (Report Management) ───────────────────────────────────
// One report's submitted (non-draft) submissions, each placed by its submitter.
// Report submissions store no location, so search, filters, sorting and paging
// run in JS over the resolved rows rather than in a Mongo query.
//
// The admin, district admin and unit admin portals share these routes; each
// passes a scope saying whose submissions it may see:
//   roles          submitter roles it covers (null = every role)
//   includes       ({ role, id, person }) => boolean, `person` being the placed
//                  submitter from resolveReportSubmitters
//   withinDistrict the scope sits inside one district, so Area and Unit options
//                  list without a district being picked
//   publishedOnly  hide unpublished draft reports
//   all            sees everything (skips placing unit admins just to count them)

const mongoose = require('mongoose');
const User = require('../models/ihthisabi/User');
const UnitAdmin = require('../models/ihthisabi/UnitAdmin');
const MekhalaNazim = require('../models/ihthisabi/MekhalaNazim');
const DynamicReport = require('../models/ihthisabi/dynamicReport');
const DynamicReportSubmission = require('../models/ihthisabi/DynamicReportSubmission');
// Registered for the abroad member populate in resolveReportSubmitters
require('../models/ihthisabi/AbroadCountry');
require('../models/ihthisabi/AbroadArea');
require('../models/ihthisabi/AbroadUnit');
require('../models/ihthisabi/Mekhala');
const { parsePagination, buildPaginationMeta } = require('./pagination');

const ADMIN_REPORT_SCOPE = { roles: null, includes: () => true, withinDistrict: false, publishedOnly: false, all: true };

// Reports created before targeting existed carry no targetRoles; they stay
// assigned to rukn and unit admins.
const LEGACY_TARGET_ROLES = ['rukn', 'unitAdmin'];

const isBlankAnswer = (v) => v === null || v === undefined || String(v).trim() === '';

const reportFieldsOf = (report) =>
  [...(report.pages || [])]
    .sort((a, b) => (a.order || 0) - (b.order || 0))
    .flatMap((page) => page.fields || []);

// Strips the invisible joiners the form builder leaves in Malayalam labels.
const cleanReplyText = (value) => String(value || '')
  .replace(/[​-‍⁠﻿]/g, '')
  .replace(/\s+/g, ' ')
  .trim();

// Resolve every submitter to { name, ruknId, district, area, unit, mekhala }
// keyed "<role>:<id>", reading whichever collection owns the role.
const resolveReportSubmitters = async (submissions) => {
  const idsFor = (role) => [...new Set(
    submissions.filter((s) => s.submittedRole === role).map((s) => String(s.submittedBy))
  )];

  const [unitAdmins, rukns, nazims] = await Promise.all([
    UnitAdmin.find({ _id: { $in: idsFor('unitAdmin') } })
      .select('name ruknId district area unit isAbroad').lean(),
    User.find({ _id: { $in: idsFor('rukn') } })
      .select('name ruknId district area unit isAbroad abroadCountry abroadArea abroadUnit')
      .populate('abroadCountry', 'title').populate('abroadArea', 'title').populate('abroadUnit', 'title')
      .lean(),
    MekhalaNazim.find({ _id: { $in: idsFor('mekhalaNazim') } })
      .select('name ruknId mekhala').populate('mekhala', 'name').lean()
  ]);

  // Unit admin records carry free-text locations that drift from the member
  // records the district/area/unit filters are built from ("Kochi City" vs
  // "Kochi"). A unit admin whose path no member has is re-homed onto the one
  // member path with the same area + unit.
  const memberPaths = new Set();
  const districtsByAreaUnit = new Map();
  if (unitAdmins.some((u) => !u.isAbroad)) {
    const paths = await User.aggregate([
      { $match: { role: 'rukn' } },
      { $group: { _id: { district: '$district', area: '$area', unit: '$unit' } } }
    ]);
    paths.forEach(({ _id: p }) => {
      memberPaths.add(`${p.district}||${p.area}||${p.unit}`);
      const key = `${p.area}||${p.unit}`;
      if (!districtsByAreaUnit.has(key)) districtsByAreaUnit.set(key, new Set());
      districtsByAreaUnit.get(key).add(p.district);
    });
  }

  const people = new Map();
  unitAdmins.forEach((u) => {
    let { district } = u;
    if (!u.isAbroad && !memberPaths.has(`${u.district}||${u.area}||${u.unit}`)) {
      const candidates = districtsByAreaUnit.get(`${u.area}||${u.unit}`);
      if (candidates?.size === 1) [district] = [...candidates];
    }
    people.set(`unitAdmin:${u._id}`, { name: u.name, ruknId: u.ruknId, district, area: u.area, unit: u.unit });
  });
  rukns.forEach((u) => {
    // Abroad members belong to their abroad unit, never the Kerala unit string
    // they may still carry.
    const loc = u.isAbroad
      ? { district: u.abroadCountry?.title || null, area: u.abroadArea?.title || null, unit: u.abroadUnit?.title || null }
      : { district: u.district, area: u.area, unit: u.unit };
    people.set(`rukn:${u._id}`, { name: u.name, ruknId: u.ruknId, ...loc });
  });
  nazims.forEach((n) => {
    people.set(`mekhalaNazim:${n._id}`, {
      name: n.name, ruknId: n.ruknId, district: null, area: null, unit: null, mekhala: n.mekhala?.name || ''
    });
  });
  return people;
};

// The roles whose submissions a scope sees on this report.
const scopeRolesOf = (report, scope) => {
  const targets = report.targetRoles?.length ? report.targetRoles : LEGACY_TARGET_ROLES;
  return scope.roles ? targets.filter((r) => scope.roles.includes(r)) : targets;
};

const reportVisibleTo = (report, scope) =>
  (!scope.publishedOnly || report.isPublished !== false) && scopeRolesOf(report, scope).length > 0;

const loadScopedReport = async (reportId, scope, select) => {
  if (!reportId || !mongoose.isValidObjectId(reportId)) return { status: 400, message: 'A valid reportId is required' };
  const report = await DynamicReport.findById(reportId).select(select).lean();
  if (!report || !reportVisibleTo(report, scope)) return { status: 404, message: 'Report not found' };
  // Role filter options and the Role column follow what this scope can see
  return { report: { ...report, targetRoles: scopeRolesOf(report, scope) } };
};

// The scope's submitted (non-draft) submissions of these reports, each with
// its placed submitter as `person`.
const loadScopedSubmissions = async (reportIds, scope, select = '') => {
  const submissions = await DynamicReportSubmission.find({
    reportId: { $in: reportIds },
    status: { $ne: 'draft' },
    ...(scope.roles && { submittedRole: { $in: scope.roles } })
  }).select(`reportId submittedBy submittedRole ${select}`).lean();
  const people = await resolveReportSubmitters(submissions);

  return submissions
    .map((s) => ({ ...s, person: people.get(`${s.submittedRole}:${s.submittedBy}`) || {} }))
    .filter((s) => scope.includes({ role: s.submittedRole, id: String(s.submittedBy), person: s.person }));
};

// Blank values sort after every named one, whichever direction is asked for.
const byReportText = (key, dir = 1) => (a, b) => {
  const x = key(a);
  const y = key(b);
  if (!x || !y) return (x ? 0 : 1) - (y ? 0 : 1);
  return dir * x.localeCompare(y, 'en', { sensitivity: 'base' });
};

const REPORT_SUBMISSION_SORTERS = {
  newest: (a, b) => b.submittedAt - a.submittedAt,
  oldest: (a, b) => a.submittedAt - b.submittedAt,
  // Mekhala nazims report for a mekhala, which stands in for the unit name
  unit: byReportText((r) => r.unit || r.mekhala),
  'unit-desc': byReportText((r) => r.unit || r.mekhala, -1),
  district: (a, b) => byReportText((r) => r.district)(a, b)
    || byReportText((r) => r.area)(a, b)
    || byReportText((r) => r.unit)(a, b),
  name: byReportText((r) => r.name)
};

const parseReportDate = (value) => {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};

const distinctSorted = (list, key) => [...new Set(list.map((r) => r[key]).filter(Boolean))]
  .sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));

// District > Area > Unit options from where these rows are, cascading like the
// filters themselves. Inside one district the areas list straight away.
const locationFacets = (rows, { district, area }, scope) => {
  const inDistrict = district ? rows.filter((r) => r.district === district) : (scope.withinDistrict ? rows : []);
  const inArea = area && (district || scope.withinDistrict) ? inDistrict.filter((r) => r.area === area) : [];
  return {
    districts: distinctSorted(rows, 'district'),
    areas: distinctSorted(inDistrict, 'area'),
    units: distinctSorted(inArea, 'unit')
  };
};

// One report's submitted rows in the scope, placed by submitter, then filtered
// and sorted from the query. The list pages them; the CSV export takes them
// all, with their answers (`withAnswers`).
const loadReportSubmissionRows = async (query, scope, { withAnswers = false } = {}) => {
  const { reportId, search, district, area, unit, role, reply, sort } = query;
  const loaded = await loadScopedReport(reportId, scope,
    `title description targetRoles isActive isPublished${withAnswers ? ' pages' : ''}`);
  if (loaded.status) return loaded;
  const { report } = loaded;

  const submissions = await loadScopedSubmissions([report._id], scope,
    `submittedAt createdAt updatedAt reply${withAnswers ? ' formData' : ''}`);

  const rows = submissions.map((s) => {
    const { person } = s;
    return {
      _id: s._id,
      submittedRole: s.submittedRole,
      submittedAt: new Date(s.submittedAt || s.createdAt),
      updatedAt: s.updatedAt,
      replied: Boolean(s.reply?.message),
      repliedAt: s.reply?.repliedAt || null,
      name: person.name || '',
      ruknId: person.ruknId || '',
      district: person.district || '',
      area: person.area || '',
      unit: person.unit || '',
      mekhala: person.mekhala || '',
      ...(withAnswers && { formData: s.formData || {} })
    };
  });

  // Location options come from where this report's submissions actually
  // are (abroad countries included).
  const facets = locationFacets(rows, { district, area }, scope);

  const from = parseReportDate(query.from);
  const to = parseReportDate(query.to);
  const term = String(search || '').trim().toLowerCase();

  const filtered = rows.filter((r) =>
    (!district || r.district === district) &&
    (!area || r.area === area) &&
    (!unit || r.unit === unit) &&
    (!role || r.submittedRole === role) &&
    (reply !== 'replied' || r.replied) &&
    (reply !== 'pending' || !r.replied) &&
    (!from || r.submittedAt >= from) &&
    (!to || r.submittedAt <= to) &&
    (!term || [r.unit, r.name, r.ruknId, r.area, r.district, r.mekhala]
      .some((v) => v && String(v).toLowerCase().includes(term))));

  const sorter = REPORT_SUBMISSION_SORTERS[sort] || REPORT_SUBMISSION_SORTERS.newest;
  filtered.sort((a, b) => sorter(a, b) || REPORT_SUBMISSION_SORTERS.newest(a, b));

  return { report, total: rows.length, facets, filtered };
};

// Active unit admins in the scope, each placed (drifted districts re-homed).
// `people` is null when the scope sees every unit and nothing was placed.
const loadScopedUnitAdmins = async (scope, { place = !scope.all } = {}) => {
  const admins = await UnitAdmin.find({ isActive: { $ne: false } }).select('contactNo').lean();
  if (!place) return { admins, people: null };
  const people = await resolveReportSubmitters(admins.map((a) => ({ submittedRole: 'unitAdmin', submittedBy: a._id })));
  return {
    admins: admins.filter((a) => scope.includes({
      role: 'unitAdmin', id: String(a._id), person: people.get(`unitAdmin:${a._id}`) || {}
    })),
    people
  };
};

// Unit admin reports expect one submission per unit, and every active unit
// admin stands for exactly one unit (no unit has two). A unit stays pending
// until its admin submits; a saved draft doesn't count. Null for reports unit
// admins don't submit, or that this scope sees no unit admins on.
const loadReportUnitStatus = async (report, scope, options) => {
  if (!scopeRolesOf(report, scope).includes('unitAdmin')) return null;
  const [{ admins, people }, mine] = await Promise.all([
    loadScopedUnitAdmins(scope, options),
    DynamicReportSubmission.find({ reportId: report._id, submittedRole: 'unitAdmin' }).select('submittedBy status').lean()
  ]);
  const statusOf = new Map(mine.map((s) => [String(s.submittedBy), s.status]));
  // Rows from before drafts existed carry no status; they were submissions
  const submitted = (id) => statusOf.has(id) && statusOf.get(id) !== 'draft';
  const pending = admins.filter((a) => !submitted(String(a._id)));
  return {
    admins,
    people,
    pending,
    hasDraft: (id) => statusOf.get(String(id)) === 'draft',
    summary: { expected: admins.length, pending: pending.length }
  };
};

// Units in the scope whose unit admin hasn't submitted a unit admin report
// yet, filtered from the query. The pending view lists them; the pending CSV
// writes them.
const loadPendingReportUnits = async (query, scope) => {
  const { reportId, search, district, area, unit } = query;
  const loaded = await loadScopedReport(reportId, scope, 'title description targetRoles isActive isPublished');
  if (loaded.status) return loaded;
  const { report } = loaded;

  const unitStatus = await loadReportUnitStatus(report, scope, { place: true });
  if (!unitStatus) return { status: 400, message: 'Unit admins do not submit this report' };

  // Placed exactly like submitted rows (drifted unit admin districts re-homed),
  // so a district filter means the same units in both views.
  const { people } = unitStatus;
  const total = scope.all
    ? await DynamicReportSubmission.countDocuments({ reportId: report._id, status: { $ne: 'draft' } })
    : (await loadScopedSubmissions([report._id], scope)).length;
  const place = (a) => {
    const p = people.get(`unitAdmin:${a._id}`) || {};
    return { district: p.district || '', area: p.area || '', unit: p.unit || '' };
  };

  // Options cover every expected unit, not just pending ones, so a district
  // picked in the submitted view is still listed here.
  const facets = locationFacets(unitStatus.admins.map(place), { district, area }, scope);

  const term = String(search || '').trim().toLowerCase();
  const units = unitStatus.pending
    .map((a) => {
      const p = people.get(`unitAdmin:${a._id}`) || {};
      return {
        _id: a._id,
        name: p.name || '',
        ruknId: p.ruknId || '',
        contactNo: a.contactNo || '',
        ...place(a),
        draft: unitStatus.hasDraft(a._id)
      };
    })
    .filter((r) =>
      (!district || r.district === district) &&
      (!area || r.area === area) &&
      (!unit || r.unit === unit) &&
      (!term || [r.unit, r.name, r.ruknId, r.area, r.district, r.contactNo]
        .some((v) => v && String(v).toLowerCase().includes(term))))
    .sort(REPORT_SUBMISSION_SORTERS.district);

  return { report, total, unitSummary: unitStatus.summary, facets, units };
};

const REPORT_LAYOUT_TYPES = ['title', 'subtitle', 'note', 'html'];
const REPORT_ROLE_LABELS = { rukn: 'Rukn', unitAdmin: 'Unit Admin', mekhalaNazim: 'Mekhala Nazim' };

// One CSV column per answer. A table gets one column per input cell, named
// "Field – Row" (plus " – Column" when it has more than one column).
const reportExportColumns = (report) => reportFieldsOf(report)
  .filter((field) => !REPORT_LAYOUT_TYPES.includes(field.type))
  .flatMap((field) => {
    const key = `field_${field.id}`;
    const label = cleanReplyText(field.label) || `Field ${field.id}`;
    if (field.type !== 'row') return [{ label, value: (formData) => formData[key] }];

    const cols = (field.columnTitles || [])
      .map((title, c) => ({ title: cleanReplyText(title) || `Column ${c + 1}`, c }))
      .filter(({ c }) => field.columnMeta?.[c]?.kind !== 'static');
    return (field.rowTitles || []).flatMap((rowTitle, r) => (
      field.rowMeta?.[r]?.kind === 'static' ? [] : cols.map(({ title, c }) => ({
        label: [label, cleanReplyText(rowTitle) || `Row ${r + 1}`, cols.length > 1 ? title : ''].filter(Boolean).join(' – '),
        value: (formData) => formData[key]?.[r]?.[c]
      }))
    ));
  });

const csvAnswerText = (value) => {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.filter((v) => !isBlankAnswer(v)).join('; ');
  if (typeof value === 'object') return JSON.stringify(value);
  const text = String(value);
  // Uploads can be stored inline as data: URLs, far too large for a cell
  return text.startsWith('data:') ? '(uploaded file)' : text;
};

const csvCell = (value) => {
  let text = value === null || value === undefined ? '' : String(value);
  // Keep spreadsheet apps from running a typed-in answer as a formula;
  // numbers and phone numbers ("-5", "+91 …") are left alone.
  if (/^(?:[=@\t\r]|[+-](?![\d\s.]))/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

// "2026-12-08 15:45" in the viewer's own timezone (sent by the browser)
const csvDateTime = (date, timeZone) => {
  const opts = { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false };
  try {
    return date.toLocaleString('sv-SE', { ...opts, timeZone: timeZone || 'Asia/Kolkata' });
  } catch {
    return date.toLocaleString('sv-SE', { ...opts, timeZone: 'Asia/Kolkata' });
  }
};

const sendCsv = (res, filename, rows) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  // BOM so Excel reads the Malayalam text as UTF-8
  res.send(`﻿${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}`);
};

// The scope's reports, newest first: published and already open to their
// submitters, inactive ones included so a closed report's submissions stay
// reachable. Each carries how many submissions the scope has and, when unit
// admins submit it, how many of the scope's units are still pending.
const loadScopedReports = async (scope) => {
  const roles = scope.roles || ['rukn', 'unitAdmin', 'mekhalaNazim'];
  const reports = await DynamicReport.find({
    isPublished: { $ne: false },
    scheduledFor: { $lte: new Date() },
    $or: [
      { targetRoles: { $in: roles } },
      ...(roles.some((r) => LEGACY_TARGET_ROLES.includes(r)) ? [{ targetRoles: { $in: [null, []] } }] : [])
    ]
  })
    .select('title description targetRoles isActive month year scheduledFor createdAt')
    .sort({ createdAt: -1 })
    .lean();

  const withUnits = reports.filter((r) => scopeRolesOf(r, scope).includes('unitAdmin'));
  const [submissions, unitAdmins] = await Promise.all([
    loadScopedSubmissions(reports.map((r) => r._id), scope),
    withUnits.length ? loadScopedUnitAdmins(scope) : { admins: [] }
  ]);

  return reports.map((report) => {
    const mine = submissions.filter((s) => String(s.reportId) === String(report._id));
    let unitSummary = null;
    if (withUnits.includes(report)) {
      const done = new Set(mine.filter((s) => s.submittedRole === 'unitAdmin').map((s) => String(s.submittedBy)));
      unitSummary = {
        expected: unitAdmins.admins.length,
        pending: unitAdmins.admins.filter((a) => !done.has(String(a._id))).length
      };
    }
    return { ...report, targetRoles: scopeRolesOf(report, scope), submitted: mine.length, unitSummary };
  });
};

// Mounts the report submission routes on a portal's router. `resolveScope`
// answers the request's scope, or sends the refusal itself and returns null.
// Portals other than the admin's (`scoped`) also get their report list and a
// read-only submission view; the admin has those under /dynamic-reports.
const registerReportSubmissionRoutes = (router, { middleware = [], resolveScope, scoped = false }) => {
  const handle = (label, fn) => [...middleware, async (req, res) => {
    try {
      const scope = await resolveScope(req, res);
      if (!scope) return;
      await fn(req, res, scope);
    } catch (error) {
      console.error(`${label} error:`, error);
      res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
  }];

  // @desc    One report's submissions with search, district/area/unit, role,
  //          reply and date filters, sorting and pagination
  // @route   GET <portal>/report-submissions?reportId=&search=&district=&area=&unit=&role=&reply=&from=&to=&sort=&page=&limit=
  router.get('/report-submissions', ...handle('Report submissions list', async (req, res, scope) => {
    const result = await loadReportSubmissionRows(req.query, scope);
    if (result.status) return res.status(result.status).json({ success: false, message: result.message });
    const { report, total, facets, filtered } = result;
    const unitStatus = await loadReportUnitStatus(report, scope);

    const { page, limit, skip } = parsePagination(req.query, 20);
    res.json({
      success: true,
      data: {
        report,
        total,
        unitSummary: unitStatus?.summary || null,
        facets,
        submissions: filtered.slice(skip, skip + limit),
        pagination: buildPaginationMeta(filtered.length, page, limit)
      }
    });
  }));

  // @desc    CSV of one report's submissions — the list's current filters and
  //          sort, every matching row, one column per answer
  // @route   GET <portal>/report-submissions/export?reportId=&…list filters…&tz=
  router.get('/report-submissions/export', ...handle('Report submissions export', async (req, res, scope) => {
    const result = await loadReportSubmissionRows(req.query, scope, { withAnswers: true });
    if (result.status) return res.status(result.status).json({ success: false, message: result.message });
    const { report, filtered } = result;

    const answerColumns = reportExportColumns(report);
    const withMekhala = filtered.some((r) => r.mekhala);
    const header = ['#', 'Unit', 'Submitted by', 'Rukn ID', 'Role', 'District', 'Area',
      ...(withMekhala ? ['Mekhala'] : []), 'Submitted', 'Replied', ...answerColumns.map((c) => c.label)];

    sendCsv(res, 'report-submissions.csv', [header, ...filtered.map((r, i) => [
      i + 1, r.unit, r.name, r.ruknId, REPORT_ROLE_LABELS[r.submittedRole] || r.submittedRole, r.district, r.area,
      ...(withMekhala ? [r.mekhala] : []),
      csvDateTime(r.submittedAt, req.query.tz), r.replied ? 'Yes' : 'No',
      ...answerColumns.map((c) => csvAnswerText(c.value(r.formData)))
    ])]);
  }));

  // @desc    Units whose unit admin hasn't submitted a unit admin report yet,
  //          with search and district/area/unit filters
  // @route   GET <portal>/report-submissions/pending?reportId=&search=&district=&area=&unit=
  router.get('/report-submissions/pending', ...handle('Report pending units', async (req, res, scope) => {
    const result = await loadPendingReportUnits(req.query, scope);
    if (result.status) return res.status(result.status).json({ success: false, message: result.message });
    res.json({ success: true, data: result });
  }));

  // @desc    CSV of the pending units, with the pending view's current filters
  // @route   GET <portal>/report-submissions/pending/export?reportId=&search=&district=&area=&unit=
  router.get('/report-submissions/pending/export', ...handle('Report pending units export', async (req, res, scope) => {
    const result = await loadPendingReportUnits(req.query, scope);
    if (result.status) return res.status(result.status).json({ success: false, message: result.message });

    sendCsv(res, 'pending-units.csv', [
      ['#', 'Unit', 'Unit admin', 'Rukn ID', 'Contact', 'District', 'Area', 'Status'],
      ...result.units.map((u, i) => [
        i + 1, u.unit, u.name, u.ruknId, u.contactNo, u.district, u.area, u.draft ? 'Draft saved' : 'Not submitted'
      ])
    ]);
  }));

  if (!scoped) return;

  // @desc    Reports with submissions this portal can see, with its counts
  // @route   GET <portal>/reports
  router.get('/reports', ...handle('Scoped reports list', async (req, res, scope) => {
    res.json({ success: true, data: { reports: await loadScopedReports(scope) } });
  }));

  // @desc    One submission in the scope, with its report's pages to label the
  //          answers. Read-only: replying stays with the admin.
  // @route   GET <portal>/report-submissions/:id
  router.get('/report-submissions/:id', ...handle('Scoped report submission', async (req, res, scope) => {
    const notFound = () => res.status(404).json({ success: false, message: 'Submission not found' });
    if (!mongoose.isValidObjectId(req.params.id)) return notFound();

    const submission = await DynamicReportSubmission.findById(req.params.id).lean();
    if (!submission || submission.status === 'draft') return notFound();
    if (scope.roles && !scope.roles.includes(submission.submittedRole)) return notFound();

    const report = await DynamicReport.findById(submission.reportId)
      .select('title description pages targetRoles isActive isPublished').lean();
    if (!report || !reportVisibleTo(report, scope)) return notFound();

    const people = await resolveReportSubmitters([submission]);
    const person = people.get(`${submission.submittedRole}:${submission.submittedBy}`) || {};
    if (!scope.includes({ role: submission.submittedRole, id: String(submission.submittedBy), person })) return notFound();

    res.json({
      success: true,
      data: {
        _id: submission._id,
        submittedRole: submission.submittedRole,
        submittedAt: submission.submittedAt || submission.createdAt,
        createdAt: submission.createdAt,
        updatedAt: submission.updatedAt,
        month: submission.month,
        year: submission.year,
        formData: submission.formData || {},
        answers: submission.answers || [],
        report: { _id: report._id, title: report.title, description: report.description, pages: report.pages || [] },
        submittedBy: {
          name: person.name || '',
          ruknId: person.ruknId || '',
          district: person.district || '',
          area: person.area || '',
          unit: person.unit || '',
          mekhala: person.mekhala || ''
        },
        reply: submission.reply?.message
          ? { message: submission.reply.message, repliedAt: submission.reply.repliedAt || null }
          : null
      }
    });
  }));
};

module.exports = {
  ADMIN_REPORT_SCOPE,
  isBlankAnswer,
  reportFieldsOf,
  cleanReplyText,
  resolveReportSubmitters,
  csvDateTime,
  sendCsv,
  registerReportSubmissionRoutes
};
