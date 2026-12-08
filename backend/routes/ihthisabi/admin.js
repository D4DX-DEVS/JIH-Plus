const express = require('express');
const mongoose = require('mongoose');
const Submission = require('../../models/ihthisabi/Submission');
const AlternativeSubmit = require('../../models/ihthisabi/alternativeSubmit');
const ApplicationForm = require('../../models/ihthisabi/ApplicationForm');
const User = require('../../models/ihthisabi/User');
const ArchivedQuarter = require('../../models/ihthisabi/ArchivedQuarter');
const UnitAdmin = require('../../models/ihthisabi/UnitAdmin');
const DistrictAdmin = require('../../models/ihthisabi/DistrictAdmin');
const UnitAdminReply = require('../../models/ihthisabi/UnitAdminReply');
const UnitAdminMessage = require('../../models/ihthisabi/UnitAdminMessage');
const ReplyTemplate = require('../../models/ihthisabi/ReplyTemplate');
const AbroadCountry = require('../../models/ihthisabi/AbroadCountry');
const AbroadArea = require('../../models/ihthisabi/AbroadArea');
const AbroadUnit = require('../../models/ihthisabi/AbroadUnit');
const Mekhala = require('../../models/ihthisabi/Mekhala');
const MekhalaNazim = require('../../models/ihthisabi/MekhalaNazim');
const DynamicReport = require('../../models/ihthisabi/dynamicReport');
const DynamicReportSubmission = require('../../models/ihthisabi/DynamicReportSubmission');
const { protect, authorize } = require('../../middlewares/ihthisabi/auth');
const upload = require('../../middlewares/ihthisabi/upload');
const { parseExcelFile, parseMembersExcelFile, parseUnitAdminExcelFile, buildMemberTemplateWorkbook } = require('../../utils/excelParser');
const { sendWhatsAppMessage, formatReplyMessage, formatStructuredReplyMessage } = require('../../utils/whatsapp');
const { enqueueBroadcast, getBroadcastJob } = require('../../utils/whatsappBroadcastQueue');
const { parsePagination, buildPaginationMeta } = require('../../utils/pagination');
const { applyMemberCategory, isValidCategoryInput } = require('../../utils/memberCategory');
const fs = require('fs');
const path = require('path');

const router = express.Router();

const escapeRegexSubmissions = (value = '') => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// All admin routes require admin role
router.use(protect);
router.use(authorize('admin', 'mainAdmin'));

// Test route to verify admin access
router.get('/test', (req, res) => {
  res.json({
    success: true,
    message: 'Admin routes are working',
    user: req.user
  });
});

// @desc    List submissions (summary only, lightweight)
// @route   GET /api/admin/submissions
// @access  Private (Admin only)
router.get('/submissions', async (req, res) => {
  try {
    const { userId, district, area, unit, status, quarter, year, search } = req.query;
    const { page: pageNum, limit: limitNum } = parsePagination(req.query);

    // Exclude abroad users so their submissions appear only in the abroad view
    const abroadUsers = await User.find({ isAbroad: true }).select('_id').lean();
    const abroadUserIds = abroadUsers.map(u => u._id);

    const match = {};
    if (userId) {
      // Cast to ObjectId for aggregation pipeline (no auto-cast unlike Mongoose queries)
      const mongoose = require('mongoose');
      const userObjId = mongoose.Types.ObjectId.isValid(userId)
        ? new mongoose.Types.ObjectId(userId)
        : userId;
      match.$or = [
        { userId: userObjId },
        { submittedBy: userObjId }
      ];
      // When filtering by a specific user, show their submissions regardless of abroad status
    } else {
      // Apply abroad exclusion only for general list (not per-user view)
      if (abroadUserIds.length > 0) {
        match.userId = { $nin: abroadUserIds };
      }
    }
    if (quarter) {
      // Legacy docs may lack submissionPeriod.quarter (the display derives it from
      // month), so fall back to the month range — keeps displayed period and filter
      // results consistent. $and keeps this composable with the userId $or above.
      const quarterNum = parseInt(quarter, 10);
      const monthStart = (quarterNum - 1) * 3 + 1;
      match.$and = [
        ...(match.$and || []),
        {
          $or: [
            { 'submissionPeriod.quarter': quarterNum },
            {
              'submissionPeriod.quarter': { $in: [null] },
              'submissionPeriod.month': { $gte: monthStart, $lte: monthStart + 2 }
            }
          ]
        }
      ];
    }
    if (year) match['submissionPeriod.year'] = parseInt(year, 10);
    // Docs missing status are displayed as 'submitted' (see $ifNull in the
    // projection), so the 'submitted' filter must match them too.
    if (status) match.status = status === 'submitted' ? { $in: ['submitted', null] } : status;

    // District/area/unit/search filter on the RESOLVED location (current rukn location
    // via the lookups below), matching the semantics the frontend used to apply client-side.
    const resolvedMatch = {};
    if (district) resolvedMatch.district = district;
    if (area) resolvedMatch.area = area;
    if (unit) resolvedMatch.unit = unit;
    let searchRegex = null;
    if (search) {
      searchRegex = { $regex: escapeRegexSubmissions(search), $options: 'i' };
      resolvedMatch.$or = [{ ruknName: searchRegex }, { ruknId: searchRegex }];
    }

    // The resolved-location filters can only be applied AFTER the lookups, and running
    // the lookups over every submission is what made this route slow (~3s on 10k docs).
    // These pre-filters run on the small users/unitadmins collections and cut the
    // candidate set down before the lookups. Each is a deliberate SUPERSET of the
    // resolved filter — a submission's resolved value comes from users, else
    // unitadmins, else its own stored field, so covering all three sources cannot drop
    // a match. The exact $match on resolvedMatch below still decides the final result.
    const idsOf = (docs) => docs.map(d => d._id);
    const prefilters = [];

    for (const [field, value] of Object.entries({ district, area, unit })) {
      if (!value) continue;
      const [users, unitAdmins] = await Promise.all([
        User.find({ [field]: value }).select('_id').lean(),
        UnitAdmin.find({ [field]: value }).select('_id').lean()
      ]);
      prefilters.push({
        $or: [
          { userId: { $in: [...idsOf(users), ...idsOf(unitAdmins)] } },
          { [field]: value }
        ]
      });
    }

    if (searchRegex) {
      const [users, unitAdmins] = await Promise.all([
        User.find({ $or: [{ name: searchRegex }, { username: searchRegex }, { ruknId: searchRegex }] })
          .select('_id').lean(),
        UnitAdmin.find({ $or: [{ name: searchRegex }, { ruknId: searchRegex }] })
          .select('_id').lean()
      ]);
      prefilters.push({
        $or: [
          { ruknName: searchRegex },
          { ruknId: searchRegex },
          { userId: { $in: [...idsOf(users), ...idsOf(unitAdmins)] } }
        ]
      });
    }

    if (prefilters.length > 0) {
      match.$and = [...(match.$and || []), ...prefilters];
    }

    // Resolve each submission's current location/name. Static stages — both paths
    // below reuse them so the two share identical resolution semantics.
    const resolutionStages = [
      // Minimal lookup for current rukn location (no deep population)
      {
        $lookup: {
          from: 'users',
          let: { uid: '$userId' },
          pipeline: [
            { $match: { $expr: { $eq: ['$_id', '$$uid'] } } },
            { $project: { district: 1, area: 1, unit: 1, name: 1, username: 1, ruknId: 1 } }
          ],
          as: 'user'
        }
      },
      { $unwind: { path: '$user', preserveNullAndEmptyArrays: true } },
      // Fallback lookup for unit admin submissions (userId references unitadmins collection)
      {
        $lookup: {
          from: 'unitadmins',
          let: { uid: '$userId' },
          pipeline: [
            { $match: { $expr: { $eq: ['$_id', '$$uid'] } } },
            { $project: { district: 1, area: 1, unit: 1, name: 1, ruknId: 1 } }
          ],
          as: 'unitAdminUser'
        }
      },
      { $unwind: { path: '$unitAdminUser', preserveNullAndEmptyArrays: true } },
      {
        $addFields: {
          district: { $ifNull: ['$user.district', { $ifNull: ['$unitAdminUser.district', '$district'] }] },
          area: { $ifNull: ['$user.area', { $ifNull: ['$unitAdminUser.area', '$area'] }] },
          unit: { $ifNull: ['$user.unit', { $ifNull: ['$unitAdminUser.unit', '$unit'] }] },
          location: {
            $let: {
              vars: {
                d: { $ifNull: ['$user.district', { $ifNull: ['$unitAdminUser.district', '$district'] }] },
                a: { $ifNull: ['$user.area', { $ifNull: ['$unitAdminUser.area', '$area'] }] },
                u: { $ifNull: ['$user.unit', { $ifNull: ['$unitAdminUser.unit', '$unit'] }] }
              },
              in: {
                $trim: {
                  input: {
                    $replaceAll: {
                      input: {
                        $trim: {
                          input: {
                            $concat: [
                              { $ifNull: ['$$d', ''] },
                              ' - ',
                              { $ifNull: ['$$a', ''] },
                              ' - ',
                              { $ifNull: ['$$u', ''] }
                            ]
                          }
                        }
                      },
                      find: ' -  - ',
                      replacement: ''
                    }
                  }
                }
              }
            }
          },
          ruknName: {
            $ifNull: [
              '$ruknName',
              { $ifNull: ['$user.name', { $ifNull: ['$unitAdminUser.name', '$user.username'] }] }
            ]
          },
          ruknId: {
            $ifNull: [
              '$ruknId',
              { $ifNull: ['$user.ruknId', '$unitAdminUser.ruknId'] }
            ]
          },
          periodDisplay: {
            $cond: [
              { $ifNull: ['$submissionPeriod.year', false] },
              {
                $concat: [
                  'Q',
                  {
                    $toString: {
                      $cond: [
                        { $ifNull: ['$submissionPeriod.quarter', false] },
                        '$submissionPeriod.quarter',
                        {
                          $ceil: {
                            $divide: [
                              { $ifNull: ['$submissionPeriod.month', 1] },
                              3
                            ]
                          }
                        }
                      ]
                    }
                  },
                  ' ',
                  { $toString: '$submissionPeriod.year' }
                ]
              },
              'N/A'
            ]
          }
        }
      }
    ];

    // Only the fields the list view renders — the full submission body (all form
    // answers, ~1.3KB/doc) is fetched lazily by the details drawer instead.
    const projectStage = {
      $project: {
        _id: 0,
        id: '$_id',
        ruknName: 1,
        ruknId: 1,
        district: 1,
        area: 1,
        unit: 1,
        location: 1,
        submissionPeriod: 1,
        periodDisplay: 1,
        status: { $ifNull: ['$status', 'submitted'] },
        submittedAt: '$createdAt'
      }
    };

    let submissions;
    let total;

    if (Object.keys(resolvedMatch).length === 0) {
      // Fast path (the default list view): nothing filters on resolved values, so
      // page first and resolve only the rows actually returned. Keeps the lookups at
      // `limit` documents instead of the whole collection.
      [submissions, total] = await Promise.all([
        Submission.aggregate([
          { $match: match },
          { $sort: { createdAt: -1 } },
          { $skip: (pageNum - 1) * limitNum },
          { $limit: limitNum },
          ...resolutionStages,
          projectStage
        ]),
        Submission.countDocuments(match)
      ]);
    } else {
      // Filtered path: the resolved values are needed before the filter can be
      // applied, so resolution runs first — but only over the candidates left by the
      // pre-filters above, not the full collection.
      const [result] = await Submission.aggregate([
        { $match: match },
        ...resolutionStages,
        { $match: resolvedMatch },
        { $sort: { createdAt: -1 } },
        {
          $facet: {
            data: [
              { $skip: (pageNum - 1) * limitNum },
              { $limit: limitNum },
              projectStage
            ],
            total: [{ $count: 'count' }]
          }
        }
      ]);
      total = result?.total?.[0]?.count || 0;
      submissions = result?.data || [];
    }

    res.json({
      success: true,
      data: {
        submissions,
        pagination: buildPaginationMeta(total, pageNum, limitNum)
      }
    });
  } catch (error) {
    console.error('Get submissions (summary) error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error',
      error: error.message
    });
  }
});

// Helper function to transform submission with location prioritization
const transformSubmissionWithLocation = (submission) => {
  // Get user - check if it's a populated object (has _id and is not just ObjectId)
  const userIdObj = submission.userId;
  const submittedByObj = submission.submittedBy;
  
  // Check if userId is populated (has _id property and is an object)
  const user = (userIdObj && typeof userIdObj === 'object' && userIdObj._id && userIdObj.district !== undefined)
    ? userIdObj
    : ((submittedByObj && typeof submittedByObj === 'object' && submittedByObj._id && submittedByObj.district !== undefined)
      ? submittedByObj
      : null);
  
  // ALWAYS prioritize rukn's current location from User collection for each field individually
  // Use user's location if user exists and has the field, otherwise fallback to submission's stored value
  const district = user && user.district !== undefined && user.district !== null && String(user.district).trim()
    ? String(user.district).trim()
    : ((submission.district || '').trim());
  const area = user && user.area !== undefined && user.area !== null && String(user.area).trim()
    ? String(user.area).trim()
    : ((submission.area || '').trim());
  const unit = user && user.unit !== undefined && user.unit !== null && String(user.unit).trim()
    ? String(user.unit).trim()
    : ((submission.unit || 'Unknown').trim());
  
  // Build location display from current values
  const locationDisplay = [district, area, unit].filter(Boolean).join(' - ') || 'N/A';
  
  // Create transformed submission object
  const transformed = submission.toObject ? submission.toObject() : { ...submission };
  
  // Override location fields with prioritized values
  transformed.district = district;
  transformed.area = area;
  transformed.unit = unit;
  transformed.locationDisplay = locationDisplay;
  
  // Debug logging for Hamsa submissions
  if (transformed.ruknName && transformed.ruknName.toLowerCase().includes('hamsa')) {
    console.log(`[DEBUG Hamsa Single] Submission ${transformed._id}:`, {
      period: transformed.submissionPeriod,
      userDistrict: user?.district,
      submissionDistrict: submission.district,
      finalDistrict: district,
      submissionUnit: submission.unit,
      userUnit: user?.unit,
      finalUnit: unit,
      finalLocation: locationDisplay
    });
  }
  
  return transformed;
};

// @desc    Get single submission by ID (with location prioritization)
// @route   GET /api/admin/submissions/:id
// @access  Private (Admin only)
router.get('/submissions/:id', async (req, res) => {
  try {
    const submission = await Submission.findById(req.params.id)
      .populate('userId', 'username name district area unit')
      .populate('submittedBy', 'username name district area unit')
      .populate('reviewedBy', 'username name')
      .populate('adminReply.repliedBy', 'username name');

    if (!submission) {
      return res.status(404).json({
        success: false,
        message: 'Submission not found'
      });
    }

    // Transform submission with location prioritization
    const transformedSubmission = transformSubmissionWithLocation(submission);

    res.json({
      success: true,
      data: {
        submission: transformedSubmission
      }
    });
  } catch (error) {
    console.error('Get submission by ID error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error',
      error: error.message
    });
  }
});

// @desc    Add or update admin reply to a submission
// @route   POST /api/admin/submissions/:id/reply
// @access  Private (Admin only)
router.post('/submissions/:id/reply', async (req, res) => {
  try {
    const { message } = req.body;

    if (!message || message.trim().length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Reply message is required'
      });
    }

    const submission = await Submission.findById(req.params.id);

    if (!submission) {
      return res.status(404).json({
        success: false,
        message: 'Submission not found'
      });
    }

    // Update or create admin reply
    submission.adminReply = {
      message: message.trim(),
      repliedBy: req.user.userId,
      repliedAt: new Date()
    };

    await submission.save();

    // Populate repliedBy for response
    await submission.populate('adminReply.repliedBy', 'username name');

    // Send WhatsApp message to unit admin
    let whatsappResult = null;
    let ruknWhatsappResult = null; // Track sending status to the rukn (submission owner)
    try {
      // Find unit admin for this submission's unit
      const unitAdmin = await UnitAdmin.findOne({ unit: submission.unit });
      
      if (unitAdmin && unitAdmin.contactNo && unitAdmin.contactNo.trim()) {
        const formattedMessage = formatReplyMessage(submission, message.trim());
        whatsappResult = await sendWhatsAppMessage(unitAdmin.contactNo, formattedMessage);
        
        if (whatsappResult.success) {
          console.log(`WhatsApp message sent successfully to unit admin: ${unitAdmin.name} (${unitAdmin.contactNo})`);
        } else {
          console.warn(`Failed to send WhatsApp message to unit admin: ${unitAdmin.name}`, whatsappResult.error);
        }
      } else {
        console.warn(`No contact number found for unit admin of unit: ${submission.unit}`);
      }
    } catch (whatsappError) {
      // Log error but don't fail the reply - WhatsApp is optional
      console.error('Error sending WhatsApp message:', whatsappError);
    }

    // Send WhatsApp message to the rukn (submission owner) - non-blocking
    try {
      // Fetch rukn user to get contact number
      const ruknUser = submission.userId
        ? await User.findById(submission.userId).select('contactNo name username')
        : null;

      if (ruknUser && ruknUser.contactNo && ruknUser.contactNo.trim()) {
        const formattedRuknMessage =
          `Feedback to your tri month Ihtisabi report\n\n${message.trim()}\n\n` +
          'Secretary\nTharbiya Vakupp\nJamaat-e-Islami Hind\nKerala';
        ruknWhatsappResult = await sendWhatsAppMessage(ruknUser.contactNo, formattedRuknMessage);

        if (ruknWhatsappResult.success) {
          console.log(
            `WhatsApp message sent successfully to rukn: ${ruknUser.name || ruknUser.username} (${ruknUser.contactNo})`
          );
        } else {
          console.warn(
            `Failed to send WhatsApp message to rukn: ${ruknUser.name || ruknUser.username}`,
            ruknWhatsappResult.error
          );
        }
      } else {
        console.warn('No contact number found for rukn of this submission');
      }
    } catch (ruknWhatsappError) {
      // Log error but don't fail the reply - WhatsApp is optional
      console.error('Error sending WhatsApp message to rukn:', ruknWhatsappError);
    }

    res.json({
      success: true,
      message: 'Reply added successfully',
      data: {
        submission: {
          id: submission._id,
          adminReply: submission.adminReply
        },
        unitAdminWhatsappSent: whatsappResult?.success || false,
        ruknWhatsappSent: ruknWhatsappResult?.success || false,
        // Backward compatibility
        whatsappSent: whatsappResult?.success || false
      }
    });
  } catch (error) {
    console.error('Add admin reply error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error',
      error: error.message
    });
  }
});

const { getQuarterFromMonth, getOpenQuarter, getAvailableSubmissionQuarter } = require('../../utils/quarterHelper');

// Helper function to get current quarter (for display/statistics)
// Note: For new submissions, use getOpenQuarter() instead
const getCurrentQuarter = () => {
  const currentMonth = new Date().getMonth() + 1; // 1-12
  return getQuarterFromMonth(currentMonth);
};

// Active rukn members: the denominator of every completion figure on the admin
// dashboard (same filter as the Total Users card).
const ACTIVE_RUKN_MATCH = { role: 'rukn', $or: [{ isActive: true }, { isActive: { $exists: false } }] };

const cleanLabel = (value) => String(value || '').trim().replace(/\s+/g, ' ');
// Different casings of the same place ("ERNAKULAM" / "Ernakulam") are one place.
const locationKey = (value) => cleanLabel(value).toUpperCase();

// Floored to one decimal so a group only reads 100% when every member submitted.
const completionPercent = (submitted, total) =>
  total > 0 ? Math.floor((submitted / total) * 1000) / 10 : 0;

// Active members with the location they belong to. Abroad members belong to
// their abroad country/area/unit — many still carry a stale Kerala `unit`
// string, and their submissions often carry their home district.
const loadActiveMembers = async () => {
  const users = await User.find(ACTIVE_RUKN_MATCH)
    .select('ruknId gender isAbroad district area unit abroadCountry abroadArea abroadUnit')
    .populate('abroadCountry abroadArea abroadUnit', 'title')
    .lean();
  return users.map(u => {
    const abroad = u.isAbroad && u.abroadCountry && u.abroadArea && u.abroadUnit;
    return {
      id: String(u._id),
      ruknId: u.ruknId || null,
      gender: u.gender,
      district: cleanLabel(abroad ? u.abroadCountry.title : u.district),
      area: cleanLabel(abroad ? u.abroadArea.title : u.area),
      unit: cleanLabel(abroad ? u.abroadUnit.title : u.unit)
    };
  });
};

// Resolves one quarter's regular + alternative submissions to the members who
// made them. A member who submits while logged in as Unit/District Admin gets
// that admin account's id as `userId`, so match on ruknId first (same rule as
// utils/submissionOwnerMatch) and fall back to userId.
const resolvePeriodSubmissions = async (year, quarter, members) => {
  const period = { 'submissionPeriod.year': year, 'submissionPeriod.quarter': quarter };
  const [subs, alts] = await Promise.all([
    Submission.find(period).select('userId ruknId').lean(),
    AlternativeSubmit.find(period).select('userId ruknId').lean()
  ]);
  const byRuknId = new Map();
  const byId = new Map();
  members.forEach(m => {
    if (m.ruknId) byRuknId.set(m.ruknId, m);
    byId.set(m.id, m);
  });
  const submittedIds = new Set();
  const gender = { Male: 0, Female: 0, Other: 0 }; // per submission; sums to totalSubmissions
  [...subs, ...alts].forEach(s => {
    const member = (s.ruknId && byRuknId.get(s.ruknId)) || byId.get(String(s.userId));
    if (member) submittedIds.add(member.id);
    if (member && (member.gender === 'Male' || member.gender === 'Female')) gender[member.gender] += 1;
    else gender.Other += 1; // inactive/removed member, or no gender on record
  });
  return { totalSubmissions: subs.length + alts.length, submittedIds, gender };
};

// @desc    Get dashboard statistics
// @route   GET /api/admin/dashboard/stats
// @access  Private (Admin only)
router.get('/dashboard/stats', async (req, res) => {
  try {
    const now = new Date();

    // "Current quarter" for the dashboard = the submission quarter (last completed quarter)
    // e.g. when we're in Q2 2026 (Apr-Jun), people submit Q1 2026 data, so Q1 2026 is "current"
    const { quarter: currentQuarter, year: currentYear } = getAvailableSubmissionQuarter(now);

    // Helper: get previous quarter
    const getPreviousAvailableQuarter = (q, y) => {
      let prevQ = q - 1;
      let prevY = y;
      if (prevQ === 0) { prevQ = 4; prevY = y - 1; }
      return { quarter: prevQ, year: prevY };
    };

    const { quarter: prevQuarter, year: prevYear } = getPreviousAvailableQuarter(currentQuarter, currentYear);

    // Every submission (regular/abroad + alternative) resolved to the active member
    // who made it, so the gender split and completion % reconcile with the totals.
    const members = await loadActiveMembers();
    const [current, previous] = await Promise.all([
      resolvePeriodSubmissions(currentYear, currentQuarter, members),
      resolvePeriodSubmissions(prevYear, prevQuarter, members)
    ]);
    const currentQuarterSubmissions = current.totalSubmissions;
    const previousQuarterSubmissions = previous.totalSubmissions;

    // Quarter-over-quarter % change
    const quarterChangePercent = previousQuarterSubmissions > 0
      ? Math.round(((currentQuarterSubmissions - previousQuarterSubmissions) / previousQuarterSubmissions) * 100)
      : currentQuarterSubmissions > 0 ? 100 : 0;

    // Male + Female + Other === currentQuarterSubmissions
    const currentQuarterMale = current.gender.Male;
    const currentQuarterFemale = current.gender.Female;
    const currentQuarterOther = current.gender.Other;

    // Total rukn users (active) with gender breakdown
    const totalRuknUsers = members.length;
    const maleUsers = members.filter(m => m.gender === 'Male').length;
    const femaleUsers = members.filter(m => m.gender === 'Female').length;

    // Completion = active members who submitted / active members. The previous
    // quarter is measured against today's members, so both use one denominator.
    const currentQuarterSubmittedMembers = current.submittedIds.size;
    const previousQuarterSubmittedMembers = previous.submittedIds.size;

    res.json({
      success: true,
      data: {
        totalRuknUsers,
        maleUsers,
        femaleUsers,
        currentQuarterSubmissions,
        currentQuarterMale,
        currentQuarterFemale,
        currentQuarterOther,
        currentQuarterSubmittedMembers,
        currentQuarterPendingMembers: totalRuknUsers - currentQuarterSubmittedMembers,
        currentQuarterCompletionPercent: completionPercent(currentQuarterSubmittedMembers, totalRuknUsers),
        previousQuarterSubmissions,
        previousQuarterSubmittedMembers,
        previousQuarterCompletionPercent: completionPercent(previousQuarterSubmittedMembers, totalRuknUsers),
        prevQuarter,
        prevYear,
        currentQuarter,
        currentYear,
        quarterChangePercent
      }
    });
  } catch (error) {
    console.error('Get dashboard stats error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error',
      error: error.message
    });
  }
});

// Shared helper: current + previous available submission period (mirrors the
// logic in /dashboard/stats) — used by the district-stats route below.
const getDashboardPeriods = (now = new Date()) => {
  const { quarter: currentQuarter, year: currentYear } = getAvailableSubmissionQuarter(now);
  let prevQuarter = currentQuarter - 1;
  let prevYear = currentYear;
  if (prevQuarter === 0) { prevQuarter = 4; prevYear -= 1; }
  return { currentQuarter, currentYear, prevQuarter, prevYear };
};

// Groups members by a location key, counting members and those who submitted.
const groupMembers = (members, submittedIds, keyFn, labelFn) => {
  const groups = new Map();
  members.forEach(m => {
    const key = keyFn(m);
    let group = groups.get(key);
    if (!group) {
      group = { ...labelFn(m), totalMembers: 0, submitted: 0 };
      groups.set(key, group);
    }
    group.totalMembers += 1;
    if (submittedIds.has(m.id)) group.submitted += 1;
  });
  return Array.from(groups.values()).map(g => ({
    ...g,
    pending: g.totalMembers - g.submitted,
    completionPercent: completionPercent(g.submitted, g.totalMembers)
  }));
};

// @desc    District-wise completion for the current period: active members vs
//          members who submitted (regular/abroad + alternative). Members are
//          placed by their own location, so submitted never exceeds total.
// @route   GET /api/admin/dashboard/district-stats
// @access  Private (Admin only)
router.get('/dashboard/district-stats', async (req, res) => {
  try {
    const { currentQuarter, currentYear } = getDashboardPeriods();
    const members = await loadActiveMembers();
    const { submittedIds } = await resolvePeriodSubmissions(currentYear, currentQuarter, members);

    const districts = groupMembers(
      members.filter(m => m.district),
      submittedIds,
      m => locationKey(m.district),
      m => ({ district: m.district })
    )
      // Largest districts first — the UI shows only the top district by default.
      .sort((a, b) => b.totalMembers - a.totalMembers || a.district.localeCompare(b.district));

    res.json({
      success: true,
      data: { districts, currentQuarter, currentYear }
    });
  } catch (error) {
    console.error('District stats error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Unit completion for the current period, optionally scoped to a
//          district and/or area. Units are the locations of active members
//          (abroad members under their abroad country/area/unit). A unit is
//          completed when every member submitted, partial when some did, and
//          not submitted when none did.
// @route   GET /api/admin/dashboard/units-status?district=&area=
// @access  Private (Admin only)
router.get('/dashboard/units-status', async (req, res) => {
  try {
    const { district, area } = req.query;
    const { currentQuarter, currentYear } = getDashboardPeriods();

    const members = (await loadActiveMembers()).filter(m => m.district && m.area && m.unit);
    const { submittedIds } = await resolvePeriodSubmissions(currentYear, currentQuarter, members);

    const byLabel = (a, b) => a.localeCompare(b);
    const districtOptions = Array.from(new Map(members.map(m => [locationKey(m.district), m.district])).values()).sort(byLabel);

    const inDistrict = district ? members.filter(m => locationKey(m.district) === locationKey(district)) : members;
    const areaOptions = district
      ? Array.from(new Map(inDistrict.map(m => [locationKey(m.area), m.area])).values()).sort(byLabel)
      : [];
    const scoped = area ? inDistrict.filter(m => locationKey(m.area) === locationKey(area)) : inDistrict;

    const units = groupMembers(
      scoped,
      submittedIds,
      m => [m.district, m.area, m.unit].map(locationKey).join('|'),
      m => ({ district: m.district, area: m.area, unit: m.unit })
    );

    const byUnit = (a, b) => a.unit.localeCompare(b.unit);
    const completedUnits = units.filter(u => u.pending === 0).sort(byUnit);
    // Least complete first, so the units needing follow-up are on top.
    const partialUnits = units.filter(u => u.submitted > 0 && u.pending > 0)
      .sort((a, b) => a.completionPercent - b.completionPercent || byUnit(a, b));
    const notSubmittedUnits = units.filter(u => u.submitted === 0)
      .sort((a, b) => b.totalMembers - a.totalMembers || byUnit(a, b));

    const totalMembers = scoped.length;
    const submittedMembers = units.reduce((sum, u) => sum + u.submitted, 0);

    res.json({
      success: true,
      data: {
        currentQuarter,
        currentYear,
        totalUnits: units.length,
        completedCount: completedUnits.length,
        partialCount: partialUnits.length,
        notSubmittedCount: notSubmittedUnits.length,
        totalMembers,
        submittedMembers,
        pendingMembers: totalMembers - submittedMembers,
        completionPercent: completionPercent(submittedMembers, totalMembers),
        completedUnits,
        partialUnits,
        notSubmittedUnits,
        districtOptions,
        areaOptions
      }
    });
  } catch (error) {
    console.error('Units status error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Consolidation stats with flexible filters
// @route   GET /api/admin/consolidation
// @access  Private (Admin only)
router.get('/consolidation', async (req, res) => {
  try {
    const {
      district,
      area,
      unit,
      year,
      quarter,
      // categorical filters
      quranStatus,
      islami,
      atma,
      baithulmaal,
      zakatPaid,
      recruitEffort,
      meqathService,
      skillUsage,
      jamaathAgenda,
      jamaathInfluence,
      weeklyMeeting,
      jamaathMeeting,
      grihameetings,
      thahreekiMeetings,
      // numeric range filters
      hadithMin,
      hadithMax,
      newMembersMin,
      newMembersMax,
      muslimRelationsMin,
      muslimRelationsMax,
      communityRelationsMin,
      communityRelationsMax,
      scoreCountMin,
      scoreCountMax
    } = req.query;

    // Build match filter
    const match = {};
    if (district) match.district = district;
    if (area) match.area = area;
    if (unit) match.unit = unit;
    if (year) match['submissionPeriod.year'] = Number(year);
    if (quarter) match['submissionPeriod.quarter'] = Number(quarter);

    if (quranStatus) match['form.quranStudy.status'] = quranStatus;
    if (islami !== undefined && islami !== null && String(islami).trim() !== '') {
      match['form.bookReading.islami'] = String(islami).trim();
    }
    if (atma !== undefined && atma !== null && String(atma).trim() !== '') {
      match['form.bookReading.atma'] = String(atma).trim();
    }
    if (baithulmaal) match['form.baithulmaal'] = baithulmaal;
    if (zakatPaid) match['form.zakatPaid'] = zakatPaid;
    if (recruitEffort) match['form.recruitEffort'] = recruitEffort;
    if (meqathService) match['form.meqathService'] = meqathService;
    if (skillUsage) match['form.skillUsage'] = skillUsage;
    if (jamaathAgenda) match['form.jamaathAgenda'] = jamaathAgenda;
    if (jamaathInfluence) match['form.jamaathInfluence'] = jamaathInfluence;

    // Build meeting filter conditions separately
    const meetingConditions = [];
    const othersConditions = [];

    // Weekly meeting filter
    if (weeklyMeeting === 'fullAttended') {
      meetingConditions.push(
        { 'form.weeklyMeeting.absent': 0 },
        { 'form.weeklyMeeting.leave': 0 }
      );
    } else if (weeklyMeeting === 'others') {
      othersConditions.push(
        { 'form.weeklyMeeting.absent': { $gt: 0 } },
        { 'form.weeklyMeeting.leave': { $gt: 0 } }
      );
    }

    // Jamaath meeting filter
    if (jamaathMeeting === 'fullAttended') {
      meetingConditions.push(
        { 'form.jamaathMeeting.absent': 0 },
        { 'form.jamaathMeeting.leave': 0 }
      );
    } else if (jamaathMeeting === 'others') {
      othersConditions.push(
        { 'form.jamaathMeeting.absent': { $gt: 0 } },
        { 'form.jamaathMeeting.leave': { $gt: 0 } }
      );
    }

    // Apply meeting conditions
    if (meetingConditions.length > 0) {
      meetingConditions.forEach(cond => {
        Object.assign(match, cond);
      });
    }

    // Apply "others" conditions - if we have both meeting conditions and others, use $and
    if (othersConditions.length > 0) {
      if (meetingConditions.length > 0) {
        // We have both fullAttended and others, need $and
        if (!match['$and']) match['$and'] = [];
        match['$and'].push({ $or: othersConditions });
      } else {
        // Only others conditions, use $or
        match['$or'] = othersConditions;
      }
    }

    // Griha meetings filter
    if (grihameetings !== undefined && grihameetings !== null && String(grihameetings).trim() !== '') {
      const gVal = Number(grihameetings);
      if (gVal === 0) {
        // Match documents where grihameetings is 0 OR the field is absent/null
        // (consistent with the breakdown that treats missing fields as 0)
        if (!match['$and']) match['$and'] = [];
        match['$and'].push({ $or: [
          { 'form.grihameetings': 0 },
          { 'form.grihameetings': { $exists: false } },
          { 'form.grihameetings': null }
        ]});
      } else {
        match['form.grihameetings'] = gVal;
      }
    }

    // Thahreeki meetings filter
    if (thahreekiMeetings !== undefined && thahreekiMeetings !== null && String(thahreekiMeetings).trim() !== '') {
      const tVal = Number(thahreekiMeetings);
      if (tVal === 0) {
        if (!match['$and']) match['$and'] = [];
        match['$and'].push({ $or: [
          { 'form.thahreekiMeetings': 0 },
          { 'form.thahreekiMeetings': { $exists: false } },
          { 'form.thahreekiMeetings': null }
        ]});
      } else {
        match['form.thahreekiMeetings'] = tVal;
      }
    }

    // Numeric range helpers
    const addRange = (path, minVal, maxVal) => {
      if (minVal !== undefined || maxVal !== undefined) {
        match[path] = {};
        if (minVal !== undefined) match[path]['$gte'] = Number(minVal);
        if (maxVal !== undefined) match[path]['$lte'] = Number(maxVal);
      }
    };

    addRange('form.hadithCount', hadithMin, hadithMax);
    addRange('form.newMembers', newMembersMin, newMembersMax);
    addRange('form.muslimRelations', muslimRelationsMin, muslimRelationsMax);
    addRange('form.communityRelations', communityRelationsMin, communityRelationsMax);
    addRange('form.scoreCount', scoreCountMin, scoreCountMax);

    const pipeline = [
      { $match: match },
      {
        $facet: {
          total: [{ $count: 'count' }],
          // categorical breakdowns
          quranStatus: [
            { $group: { _id: '$form.quranStudy.status', count: { $sum: 1 } } },
            { $project: { _id: 0, k: { $ifNull: ['$_id', 'notSet'] }, v: '$count' } },
            { $match: { k: { $ne: null } } },
            { $group: { _id: null, map: { $push: { k: '$k', v: '$v' } } } },
            { $project: { _id: 0, map: { $arrayToObject: '$map' } } }
          ],
          bookReadingIslami: [
            { $group: { _id: '$form.bookReading.islami', count: { $sum: 1 } } },
            { $project: { _id: 0, k: { $ifNull: ['$_id', 'notSet'] }, v: '$count' } },
            { $match: { k: { $ne: null } } },
            { $group: { _id: null, map: { $push: { k: '$k', v: '$v' } } } },
            { $project: { _id: 0, map: { $arrayToObject: '$map' } } }
          ],
          bookReadingAtma: [
            { $group: { _id: '$form.bookReading.atma', count: { $sum: 1 } } },
            { $project: { _id: 0, k: { $ifNull: ['$_id', 'notSet'] }, v: '$count' } },
            { $match: { k: { $ne: null } } },
            { $group: { _id: null, map: { $push: { k: '$k', v: '$v' } } } },
            { $project: { _id: 0, map: { $arrayToObject: '$map' } } }
          ],
          baithulmaal: [
            { $group: { _id: '$form.baithulmaal', count: { $sum: 1 } } },
            { $project: { _id: 0, k: { $ifNull: ['$_id', 'notSet'] }, v: '$count' } },
            { $match: { k: { $ne: null } } },
            { $group: { _id: null, map: { $push: { k: '$k', v: '$v' } } } },
            { $project: { _id: 0, map: { $arrayToObject: '$map' } } }
          ],
          zakatPaid: [
            { $group: { _id: '$form.zakatPaid', count: { $sum: 1 } } },
            { $project: { _id: 0, k: { $ifNull: ['$_id', 'notSet'] }, v: '$count' } },
            { $match: { k: { $ne: null } } },
            { $group: { _id: null, map: { $push: { k: '$k', v: '$v' } } } },
            { $project: { _id: 0, map: { $arrayToObject: '$map' } } }
          ],
          recruitEffort: [
            { $group: { _id: '$form.recruitEffort', count: { $sum: 1 } } },
            { $project: { _id: 0, k: { $ifNull: ['$_id', 'notSet'] }, v: '$count' } },
            { $match: { k: { $ne: null } } },
            { $group: { _id: null, map: { $push: { k: '$k', v: '$v' } } } },
            { $project: { _id: 0, map: { $arrayToObject: '$map' } } }
          ],
          meqathService: [
            { $group: { _id: '$form.meqathService', count: { $sum: 1 } } },
            { $project: { _id: 0, k: { $ifNull: ['$_id', 'notSet'] }, v: '$count' } },
            { $match: { k: { $ne: null } } },
            { $group: { _id: null, map: { $push: { k: '$k', v: '$v' } } } },
            { $project: { _id: 0, map: { $arrayToObject: '$map' } } }
          ],
          skillUsage: [
            { $group: { _id: '$form.skillUsage', count: { $sum: 1 } } },
            { $project: { _id: 0, k: { $ifNull: ['$_id', 'notSet'] }, v: '$count' } },
            { $match: { k: { $ne: null } } },
            { $group: { _id: null, map: { $push: { k: '$k', v: '$v' } } } },
            { $project: { _id: 0, map: { $arrayToObject: '$map' } } }
          ],
          jamaathAgenda: [
            { $group: { _id: '$form.jamaathAgenda', count: { $sum: 1 } } },
            { $project: { _id: 0, k: { $ifNull: ['$_id', 'notSet'] }, v: '$count' } },
            { $match: { k: { $ne: null } } },
            { $group: { _id: null, map: { $push: { k: '$k', v: '$v' } } } },
            { $project: { _id: 0, map: { $arrayToObject: '$map' } } }
          ],
          jamaathInfluence: [
            { $group: { _id: '$form.jamaathInfluence', count: { $sum: 1 } } },
            { $project: { _id: 0, k: { $ifNull: ['$_id', 'notSet'] }, v: '$count' } },
            { $match: { k: { $ne: null } } },
            { $group: { _id: null, map: { $push: { k: '$k', v: '$v' } } } },
            { $project: { _id: 0, map: { $arrayToObject: '$map' } } }
          ],
          weeklyMeeting: [
            {
              $group: {
                _id: {
                  $cond: {
                    if: {
                      $and: [
                        { $eq: ['$form.weeklyMeeting.absent', 0] },
                        { $eq: ['$form.weeklyMeeting.leave', 0] }
                      ]
                    },
                    then: 'fullAttended',
                    else: 'others'
                  }
                },
                count: { $sum: 1 }
              }
            },
            { $match: { _id: { $ne: null, $exists: true } } },
            { $project: { _id: 0, k: { $toString: '$_id' }, v: '$count' } },
            { $match: { k: { $ne: null, $exists: true } } },
            { $group: { _id: null, map: { $push: { k: '$k', v: '$v' } } } },
            { $project: { _id: 0, map: { $arrayToObject: '$map' } } }
          ],
          jamaathMeeting: [
            {
              $group: {
                _id: {
                  $cond: {
                    if: {
                      $and: [
                        { $eq: ['$form.jamaathMeeting.absent', 0] },
                        { $eq: ['$form.jamaathMeeting.leave', 0] }
                      ]
                    },
                    then: 'fullAttended',
                    else: 'others'
                  }
                },
                count: { $sum: 1 }
              }
            },
            { $match: { _id: { $ne: null, $exists: true } } },
            { $project: { _id: 0, k: { $toString: '$_id' }, v: '$count' } },
            { $match: { k: { $ne: null, $exists: true } } },
            { $group: { _id: null, map: { $push: { k: '$k', v: '$v' } } } },
            { $project: { _id: 0, map: { $arrayToObject: '$map' } } }
          ],
          grihameetings: [
            // Use $ifNull so that submissions without this field (older records)
            // are counted as 0 rather than being excluded by a $type:'number' filter.
            { $group: { _id: { $ifNull: ['$form.grihameetings', 0] }, count: { $sum: 1 } } },
            { $project: { _id: 0, k: { $toString: '$_id' }, v: '$count' } },
            { $group: { _id: null, map: { $push: { k: '$k', v: '$v' } } } },
            { $project: { _id: 0, map: { $arrayToObject: '$map' } } }
          ],
          thahreekiMeetings: [
            { $group: { _id: { $ifNull: ['$form.thahreekiMeetings', 0] }, count: { $sum: 1 } } },
            { $project: { _id: 0, k: { $toString: '$_id' }, v: '$count' } },
            { $group: { _id: null, map: { $push: { k: '$k', v: '$v' } } } },
            { $project: { _id: 0, map: { $arrayToObject: '$map' } } }
          ],
          // numeric sums and meeting totals
          numericSums: [
            { $group: {
              _id: null,
              hadithCount: { $sum: { $ifNull: ['$form.hadithCount', 0] } },
              grihameetings: { $sum: { $ifNull: ['$form.grihameetings', 0] } },
              thahreekiMeetings: { $sum: { $ifNull: ['$form.thahreekiMeetings', 0] } },
              newMembers: { $sum: { $ifNull: ['$form.newMembers', 0] } },
              muslimRelations: { $sum: { $ifNull: ['$form.muslimRelations', 0] } },
              communityRelations: { $sum: { $ifNull: ['$form.communityRelations', 0] } },
              scoreCount: { $sum: { $ifNull: ['$form.scoreCount', 0] } },
              weekly_hadir: { $sum: { $ifNull: ['$form.weeklyMeeting.hadir', 0] } },
              weekly_leave: { $sum: { $ifNull: ['$form.weeklyMeeting.leave', 0] } },
              weekly_absent: { $sum: { $ifNull: ['$form.weeklyMeeting.absent', 0] } },
              jamaath_hadir: { $sum: { $ifNull: ['$form.jamaathMeeting.hadir', 0] } },
              jamaath_leave: { $sum: { $ifNull: ['$form.jamaathMeeting.leave', 0] } },
              jamaath_absent: { $sum: { $ifNull: ['$form.jamaathMeeting.absent', 0] } }
            } },
            { $project: { _id: 0 } }
          ]
        }
      }
    ];

    const [result] = await Submission.aggregate(pipeline);

    const total = result.total?.[0]?.count || 0;
    res.json({
      success: true,
      data: {
        total,
        breakdown: {
          quranStatus: result.quranStatus?.[0]?.map || {},
          bookReading: {
            islami: result.bookReadingIslami?.[0]?.map || {},
            atma: result.bookReadingAtma?.[0]?.map || {}
          },
          baithulmaal: result.baithulmaal?.[0]?.map || {},
          zakatPaid: result.zakatPaid?.[0]?.map || {},
          recruitEffort: result.recruitEffort?.[0]?.map || {},
          meqathService: result.meqathService?.[0]?.map || {},
          skillUsage: result.skillUsage?.[0]?.map || {},
          jamaathAgenda: result.jamaathAgenda?.[0]?.map || {},
          jamaathInfluence: result.jamaathInfluence?.[0]?.map || {},
          weeklyMeeting: result.weeklyMeeting?.[0]?.map || {},
          jamaathMeeting: result.jamaathMeeting?.[0]?.map || {},
          grihameetings: result.grihameetings?.[0]?.map || {},
          thahreekiMeetings: result.thahreekiMeetings?.[0]?.map || {}
        },
        sums: result.numericSums?.[0] || {
          hadithCount: 0,
          grihameetings: 0,
          thahreekiMeetings: 0,
          newMembers: 0,
          muslimRelations: 0,
          communityRelations: 0,
          scoreCount: 0,
          weekly_hadir: 0,
          weekly_leave: 0,
          weekly_absent: 0,
          jamaath_hadir: 0,
          jamaath_leave: 0,
          jamaath_absent: 0
        }
      }
    });
  } catch (error) {
    console.error('Consolidation error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Dynamic form consolidation stats
// @route   GET /api/admin/consolidation/dynamic
// @access  Private (Admin only)
router.get('/consolidation/dynamic', async (req, res) => {
  try {
    const { quarter, year, district, area, unit, questionId, questionValue, questionValueMin, questionValueMax } = req.query;

    if (!quarter || !year) {
      return res.status(400).json({
        success: false,
        message: 'Quarter and year are required for dynamic form consolidation'
      });
    }

    const appForm = await ApplicationForm.findOne({
      quarter: Number(quarter),
      year: Number(year),
      status: 'published'
    });

    if (!appForm) {
      return res.status(404).json({
        success: false,
        message: 'No published dynamic form found for this quarter'
      });
    }

    // Base match: all dynamic submissions for this quarter (regardless of whether dynamicFormId was saved)
    const baseMatch = {
      'submissionPeriod.quarter': Number(quarter),
      'submissionPeriod.year': Number(year),
      dynamicFormData: { $ne: null }
    };
    if (district) baseMatch.district = district;
    if (area) baseMatch.area = area;
    if (unit) baseMatch.unit = unit;

    // Filtered match: add optional question filter on top of base match
    const filteredMatch = { ...baseMatch };
    if (questionId) {
      const questionDef = appForm.questions.find(q => q.questionId === questionId);
      if (questionDef?.answerType === 'number' && (questionValueMin || questionValueMax)) {
        filteredMatch[`dynamicFormData.${questionId}`] = {};
        if (questionValueMin) filteredMatch[`dynamicFormData.${questionId}`].$gte = Number(questionValueMin);
        if (questionValueMax) filteredMatch[`dynamicFormData.${questionId}`].$lte = Number(questionValueMax);
      } else if (questionValue !== undefined && questionValue !== '') {
        // Radio/dropdown/checkbox/star values are stored as strings by the submission form
        // (handleDynamicFieldChange stores e.target.value which is always a string).
        // Only coerce to Number for explicit 'number' answer-type questions.
        if (questionDef?.answerType === 'number') {
          filteredMatch[`dynamicFormData.${questionId}`] = Number(questionValue);
        } else {
          filteredMatch[`dynamicFormData.${questionId}`] = questionValue;
        }
      }
    }

    const totalMatching = await Submission.countDocuments(filteredMatch);
    const totalForQuarter = await Submission.countDocuments({
      'submissionPeriod.quarter': Number(quarter),
      'submissionPeriod.year': Number(year),
      ...(district ? { district } : {}),
      ...(area ? { area } : {}),
      ...(unit ? { unit } : {})
    });

    // Values may be stored as strings (form inputs) or numbers; coerce safely
    const toNumber = (path, fallback = 0) => ({
      $convert: { input: path, to: 'double', onError: fallback, onNull: fallback }
    });

    // Data-entry garbage exists in real submissions (phone numbers typed into
    // count fields, negatives). Consolidate only values inside the question's
    // min/max bounds, defaulting to [0, SANE_MAX] when the form defines none,
    // and report how many answers were ignored as invalid.
    const SANE_MAX = 100000;
    const boundsFor = (def) => ({
      lo: typeof def?.min === 'number' ? def.min : 0,
      hi: typeof def?.max === 'number' ? def.max : SANE_MAX
    });
    // $let over the converted value: null => not answered, out of bounds => invalid
    const boundedAcc = (path, lo, hi) => {
      const vn = toNumber(path, null);
      const isValid = { $and: [{ $ne: ['$$vn', null] }, { $gte: ['$$vn', lo] }, { $lte: ['$$vn', hi] }] };
      return {
        value: { $let: { vars: { vn }, in: { $cond: [isValid, '$$vn', null] } } },
        invalid: { $let: { vars: { vn }, in: { $cond: [{ $and: [{ $ne: ['$$vn', null] }, { $not: isValid }] }, 1, 0] } } }
      };
    };

    const breakdowns = {};
    for (const question of appForm.questions) {
      const qId = question.questionId;
      if (['radio', 'dropdown', 'star'].includes(question.answerType)) {
        const pipeline = [
          { $match: baseMatch },
          { $group: {
            _id: `$dynamicFormData.${qId}`,
            count: { $sum: 1 }
          }},
          { $project: { _id: 0, value: { $convert: { input: '$_id', to: 'string', onError: 'other', onNull: 'notSet' } }, count: 1 } }
        ];
        const results = await Submission.aggregate(pipeline);
        breakdowns[qId] = {};
        results.forEach(r => { breakdowns[qId][r.value] = r.count; });
      } else if (question.answerType === 'checkbox') {
        // Checkbox answers are arrays of selected option values — unwind so each
        // selected option is counted separately (not per unique combination)
        const pipeline = [
          { $match: baseMatch },
          { $project: {
            v: {
              $cond: [
                { $isArray: `$dynamicFormData.${qId}` },
                `$dynamicFormData.${qId}`,
                [`$dynamicFormData.${qId}`]
              ]
            }
          }},
          { $unwind: '$v' },
          { $match: { v: { $nin: [null, ''] } } },
          { $group: { _id: '$v', count: { $sum: 1 } } },
          { $project: { _id: 0, value: { $convert: { input: '$_id', to: 'string', onError: 'other', onNull: 'notSet' } }, count: 1 } }
        ];
        const results = await Submission.aggregate(pipeline);
        breakdowns[qId] = {};
        results.forEach(r => { breakdowns[qId][r.value] = r.count; });
      } else if (question.answerType === 'number') {
        const { lo, hi } = boundsFor(question);
        const acc = boundedAcc(`$dynamicFormData.${qId}`, lo, hi);
        const pipeline = [
          { $match: baseMatch },
          { $project: { v: acc.value, invalid: acc.invalid } },
          { $group: {
            _id: null,
            sum: { $sum: { $ifNull: ['$v', 0] } },
            // $avg/$min/$max ignore nulls, so unanswered/invalid entries drop out
            avg: { $avg: '$v' },
            min: { $min: '$v' },
            max: { $max: '$v' },
            invalid: { $sum: '$invalid' }
          }},
          { $project: { _id: 0 } }
        ];
        const results = await Submission.aggregate(pipeline);
        breakdowns[qId] = results[0] || { sum: 0, avg: 0, min: 0, max: 0, invalid: 0 };
      } else if (question.answerType === 'group') {
        const groupAcc = {};
        if (question.subFields) {
          question.subFields.forEach(sf => {
            // Only numeric sub-fields are summable
            if (sf.type !== 'text') {
              const { lo, hi } = boundsFor(sf);
              const acc = boundedAcc(`$dynamicFormData.${qId}.${sf.fieldId}`, lo, hi);
              groupAcc[sf.fieldId + '_sum'] = { $sum: { $ifNull: [acc.value, 0] } };
              groupAcc[sf.fieldId + '_invalid'] = { $sum: acc.invalid };
            }
          });
        }
        if (Object.keys(groupAcc).length > 0) {
          const pipeline = [
            { $match: baseMatch },
            { $group: { _id: null, ...groupAcc } },
            { $project: { _id: 0 } }
          ];
          const results = await Submission.aggregate(pipeline);
          breakdowns[qId] = results[0] || {};
        }
      }
    }

    res.json({
      success: true,
      data: {
        total: totalMatching,
        totalForQuarter,
        form: appForm,
        breakdowns
      }
    });
  } catch (error) {
    console.error('Dynamic consolidation error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Top submissions for a number question (who reported the highest values)
// @route   GET /api/admin/consolidation/dynamic/top
// @access  Private (Admin only)
router.get('/consolidation/dynamic/top', async (req, res) => {
  try {
    const { quarter, year, questionId, district, area, unit, limit } = req.query;

    if (!quarter || !year || !questionId) {
      return res.status(400).json({
        success: false,
        message: 'Quarter, year and questionId are required'
      });
    }

    const appForm = await ApplicationForm.findOne({
      quarter: Number(quarter),
      year: Number(year),
      status: 'published'
    });

    if (!appForm) {
      return res.status(404).json({
        success: false,
        message: 'No published dynamic form found for this quarter'
      });
    }

    const question = appForm.questions.find(q => q.questionId === questionId);
    if (!question || question.answerType !== 'number') {
      return res.status(400).json({
        success: false,
        message: 'Question not found or is not a number question'
      });
    }

    const baseMatch = {
      'submissionPeriod.quarter': Number(quarter),
      'submissionPeriod.year': Number(year),
      dynamicFormData: { $ne: null }
    };
    if (district) baseMatch.district = district;
    if (area) baseMatch.area = area;
    if (unit) baseMatch.unit = unit;

    // Same validity bounds as the consolidation aggregation, so garbage
    // entries (phone numbers, negatives) never appear as "highest"
    const SANE_MAX = 100000;
    const lo = typeof question.min === 'number' ? question.min : 0;
    const hi = typeof question.max === 'number' ? question.max : SANE_MAX;
    const vn = { $convert: { input: `$dynamicFormData.${questionId}`, to: 'double', onError: null, onNull: null } };

    const topLimit = Math.min(Number(limit) || 5, 20);

    const rows = await Submission.aggregate([
      { $match: baseMatch },
      { $project: {
        ruknId: 1,
        ruknName: 1,
        district: 1,
        area: 1,
        unit: 1,
        value: {
          $let: {
            vars: { vn },
            in: {
              $cond: [
                { $and: [{ $ne: ['$$vn', null] }, { $gte: ['$$vn', lo] }, { $lte: ['$$vn', hi] }] },
                '$$vn',
                null
              ]
            }
          }
        }
      }},
      { $match: { value: { $ne: null } } },
      { $sort: { value: -1 } },
      { $limit: topLimit }
    ]);

    res.json({
      success: true,
      data: {
        question: {
          questionId: question.questionId,
          questionText: question.questionText,
          questionTextMl: question.questionTextMl
        },
        top: rows
      }
    });
  } catch (error) {
    console.error('Dynamic consolidation top error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// ── Report consolidation ─────────────────────────────────────────────────────
// The same consolidation as the quarterly form above, over Report Management
// reports (DynamicReport pages/fields, answers in formData keyed "field_<id>").
// Report submissions store no location, so each one is placed by its
// submitter's own record; Mekhala Nazims sit above districts and therefore
// only count when no district filter is set.

const REPORT_SINGLE_CHOICE = ['select', 'dropdown', 'radio', 'yesno', 'masterdata', 'accept', 'confirm'];
const REPORT_MULTI_CHOICE = ['checkbox', 'multiselect'];
const REPORT_SANE_MAX = 100000; // same default upper bound as the form consolidation

const isBlankAnswer = (v) => v === null || v === undefined || String(v).trim() === '';

// Mirrors $convert-to-double in the form pipelines: blank/garbage => null
const toReportNumber = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (isBlankAnswer(v) || typeof v === 'object') return null;
  const n = Number(String(v).trim());
  return Number.isFinite(n) ? n : null;
};

const reportFieldsOf = (report) =>
  [...(report.pages || [])]
    .sort((a, b) => (a.order || 0) - (b.order || 0))
    .flatMap((page) => page.fields || []);

// A ticked "confirm" stores its option text; any stored answer counts as ticked
// (same rule as the report renderer), so renamed options don't split the count.
const confirmAnswerText = (field) => String(field?.options?.[0] || '').trim() || 'Yes';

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

// Load a report plus its submitted (non-draft) submissions inside the
// district/area/unit scope, each carrying its resolved submitter as `person`.
const loadReportConsolidationScope = async ({ reportId, district, area, unit }) => {
  if (!reportId || !mongoose.isValidObjectId(reportId)) return { status: 400, message: 'A valid reportId is required' };
  const report = await DynamicReport.findById(reportId).lean();
  if (!report) return { status: 404, message: 'Report not found' };

  const submissions = await DynamicReportSubmission.find({ reportId: report._id, status: { $ne: 'draft' } })
    .select('submittedBy submittedRole formData').lean();
  const people = await resolveReportSubmitters(submissions);

  const inScope = submissions
    .map((s) => ({ ...s, person: people.get(`${s.submittedRole}:${s.submittedBy}`) || null }))
    .filter(({ person }) =>
      (!district || person?.district === district) &&
      (!area || person?.area === area) &&
      (!unit || person?.unit === unit));

  return { report, submissions: inScope };
};

const reportNumberBounds = (field) => ({
  lo: typeof field?.validation?.min === 'number' ? field.validation.min : 0,
  hi: typeof field?.validation?.max === 'number' ? field.validation.max : REPORT_SANE_MAX
});

// Per-field consolidation, same shapes the form consolidation returns:
// choice => { value: count, notSet }, number => { sum, avg, min, max, invalid },
// table (row) => { grid: [[sum|null]], invalid }.
const consolidateReportFields = (fields, submissions) => {
  const breakdowns = {};

  fields.forEach((field) => {
    const key = `field_${field.id}`;
    const values = submissions.map((s) => (s.formData || {})[key]);

    if (REPORT_SINGLE_CHOICE.includes(field.type)) {
      const counts = {};
      values.forEach((v) => {
        let k = isBlankAnswer(v) ? 'notSet' : String(v);
        if (field.type === 'confirm' && k !== 'notSet') k = confirmAnswerText(field);
        counts[k] = (counts[k] || 0) + 1;
      });
      // Most frequent first, so data-driven lists (masterdata) read as a ranking
      breakdowns[key] = Object.fromEntries(Object.entries(counts).sort((a, b) => b[1] - a[1]));
    } else if (REPORT_MULTI_CHOICE.includes(field.type)) {
      const counts = {};
      values.forEach((v) => {
        (Array.isArray(v) ? v : [v]).forEach((opt) => {
          if (!isBlankAnswer(opt)) counts[String(opt)] = (counts[String(opt)] || 0) + 1;
        });
      });
      breakdowns[key] = counts;
    } else if (field.type === 'number') {
      const { lo, hi } = reportNumberBounds(field);
      let sum = 0; let n = 0; let invalid = 0; let min = null; let max = null;
      values.forEach((v) => {
        const x = toReportNumber(v);
        if (x === null) return;
        if (x < lo || x > hi) { invalid += 1; return; }
        sum += x; n += 1;
        min = min === null ? x : Math.min(min, x);
        max = max === null ? x : Math.max(max, x);
      });
      breakdowns[key] = { sum, avg: n ? sum / n : null, min, max, invalid };
    } else if (field.type === 'row') {
      // Sum every user-input Number cell across submissions; static cells and
      // Text columns stay null (same summable rule as the table's own totals).
      const rowMeta = (field.rowTitles || []).map((_, r) => field.rowMeta?.[r] || {});
      const colMeta = (field.columnTitles || []).map((_, c) => field.columnMeta?.[c] || {});
      const summable = (r, c) => rowMeta[r].kind !== 'static' && colMeta[c].kind !== 'static' && colMeta[c].inputType === 'number';
      const grid = rowMeta.map((_, r) => colMeta.map((__, c) => (summable(r, c) ? 0 : null)));
      let invalid = 0;
      values.forEach((v) => {
        if (!Array.isArray(v)) return;
        grid.forEach((row, r) => row.forEach((cell, c) => {
          if (cell === null) return;
          const x = toReportNumber(v[r]?.[c]);
          if (x === null) return;
          if (x < 0 || x > REPORT_SANE_MAX) { invalid += 1; return; }
          grid[r][c] += x;
        }));
      });
      breakdowns[key] = { grid, invalid };
    }
  });

  return breakdowns;
};

// @desc    Reports that can be consolidated (published; inactive ones too, so
//          a closed report's results stay reachable)
// @route   GET /api/ihthisabi/admin/consolidation/reports/list
// @access  Private (Admin only)
router.get('/consolidation/reports/list', async (req, res) => {
  try {
    const reports = await DynamicReport.find({ isPublished: { $ne: false } })
      .select('title month year targetRoles isActive createdAt')
      .sort({ createdAt: -1 })
      .lean();
    res.json({ success: true, data: reports });
  } catch (error) {
    console.error('Report consolidation list error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Report consolidation stats (district/area/unit filters, default all)
// @route   GET /api/ihthisabi/admin/consolidation/reports
// @access  Private (Admin only)
router.get('/consolidation/reports', async (req, res) => {
  try {
    const scope = await loadReportConsolidationScope(req.query);
    if (scope.status) return res.status(scope.status).json({ success: false, message: scope.message });

    const { report, submissions } = scope;
    res.json({
      success: true,
      data: {
        total: submissions.length,
        report: {
          _id: report._id,
          title: report.title,
          description: report.description,
          month: report.month,
          year: report.year,
          targetRoles: report.targetRoles,
          isActive: report.isActive,
          pages: report.pages || []
        },
        breakdowns: consolidateReportFields(reportFieldsOf(report), submissions)
      }
    });
  } catch (error) {
    console.error('Report consolidation error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Who reported the highest values for a report's number field
// @route   GET /api/ihthisabi/admin/consolidation/reports/top
// @access  Private (Admin only)
router.get('/consolidation/reports/top', async (req, res) => {
  try {
    const { fieldId, limit } = req.query;
    const scope = await loadReportConsolidationScope(req.query);
    if (scope.status) return res.status(scope.status).json({ success: false, message: scope.message });

    const field = reportFieldsOf(scope.report).find((f) => String(f.id) === String(fieldId));
    if (!field || field.type !== 'number') {
      return res.status(400).json({ success: false, message: 'Field not found or is not a number field' });
    }

    // Same validity bounds as the consolidation, so garbage never ranks highest
    const { lo, hi } = reportNumberBounds(field);
    const topLimit = Math.min(Number(limit) || 5, 20);
    const top = scope.submissions
      .map((s) => ({ s, value: toReportNumber((s.formData || {})[`field_${field.id}`]) }))
      .filter(({ value }) => value !== null && value >= lo && value <= hi)
      .sort((a, b) => b.value - a.value)
      .slice(0, topLimit)
      .map(({ s, value }) => ({
        _id: s._id,
        value,
        ruknName: s.person?.name || '',
        ruknId: s.person?.ruknId || '',
        district: s.person?.district || '',
        area: s.person?.area || '',
        unit: s.person?.unit || '',
        mekhala: s.person?.mekhala || ''
      }));

    res.json({
      success: true,
      data: { question: { questionId: `field_${field.id}`, questionText: field.label }, top }
    });
  } catch (error) {
    console.error('Report consolidation top error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// ── Report submissions list ──────────────────────────────────────────────────
// One report's submitted (non-draft) submissions, each placed by its submitter
// exactly like the report consolidation above. Location lives only on the
// submitter record, so search, filters, sorting and paging run in JS over the
// resolved rows rather than in a Mongo query.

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

// One report's submitted rows placed by submitter, then filtered and sorted
// from the query. The list pages them; the CSV export takes them all, with
// their answers (`withAnswers`).
const loadReportSubmissionRows = async (query, { withAnswers = false } = {}) => {
  const { reportId, search, district, area, unit, role, reply, sort } = query;
  if (!reportId || !mongoose.isValidObjectId(reportId)) return { status: 400, message: 'A valid reportId is required' };
  const report = await DynamicReport.findById(reportId)
    .select(`title description targetRoles isActive isPublished${withAnswers ? ' pages' : ''}`)
    .lean();
  if (!report) return { status: 404, message: 'Report not found' };

  const submissions = await DynamicReportSubmission.find({ reportId: report._id, status: { $ne: 'draft' } })
    .select(`submittedBy submittedRole submittedAt createdAt updatedAt reply${withAnswers ? ' formData' : ''}`)
    .lean();
  const people = await resolveReportSubmitters(submissions);

  const rows = submissions.map((s) => {
    const person = people.get(`${s.submittedRole}:${s.submittedBy}`) || {};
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
  // are (abroad countries included), cascading like the filters themselves.
  const distinct = (list, key) => [...new Set(list.map((r) => r[key]).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
  const inDistrict = district ? rows.filter((r) => r.district === district) : [];
  const inArea = district && area ? inDistrict.filter((r) => r.area === area) : [];
  const facets = {
    districts: distinct(rows, 'district'),
    areas: distinct(inDistrict, 'area'),
    units: distinct(inArea, 'unit')
  };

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

// Unit admin reports expect one submission per unit, and every active unit
// admin stands for exactly one unit (no unit has two). A unit stays pending
// until its admin submits; a saved draft doesn't count. Null for reports unit
// admins don't submit.
const loadReportUnitStatus = async (report) => {
  const targets = report.targetRoles?.length ? report.targetRoles : ['rukn', 'unitAdmin'];
  if (!targets.includes('unitAdmin')) return null;
  const [admins, mine] = await Promise.all([
    UnitAdmin.find({ isActive: { $ne: false } }).select('contactNo').lean(),
    DynamicReportSubmission.find({ reportId: report._id, submittedRole: 'unitAdmin' }).select('submittedBy status').lean()
  ]);
  const statusOf = new Map(mine.map((s) => [String(s.submittedBy), s.status]));
  // Rows from before drafts existed carry no status; they were submissions
  const submitted = (id) => statusOf.has(id) && statusOf.get(id) !== 'draft';
  const pending = admins.filter((a) => !submitted(String(a._id)));
  return {
    admins,
    pending,
    hasDraft: (id) => statusOf.get(String(id)) === 'draft',
    summary: { expected: admins.length, pending: pending.length }
  };
};

// @desc    One report's submissions with search, district/area/unit, role,
//          reply and date filters, sorting and pagination
// @route   GET /api/ihthisabi/admin/report-submissions?reportId=&search=&district=&area=&unit=&role=&reply=&from=&to=&sort=&page=&limit=
// @access  Private (Admin only)
router.get('/report-submissions', async (req, res) => {
  try {
    const result = await loadReportSubmissionRows(req.query);
    if (result.status) return res.status(result.status).json({ success: false, message: result.message });
    const { report, total, facets, filtered } = result;
    const unitStatus = await loadReportUnitStatus(report);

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
  } catch (error) {
    console.error('Report submissions list error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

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

// "2026-12-08 15:45" in the admin's own timezone (sent by the browser)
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
  res.send(`\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}`);
};

// @desc    CSV of one report's submissions — the list's current filters and
//          sort, every matching row, one column per answer
// @route   GET /api/ihthisabi/admin/report-submissions/export?reportId=&…list filters…&tz=
// @access  Private (Admin only)
router.get('/report-submissions/export', async (req, res) => {
  try {
    const result = await loadReportSubmissionRows(req.query, { withAnswers: true });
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
  } catch (error) {
    console.error('Report submissions export error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// Units whose unit admin hasn't submitted a unit admin report yet, filtered
// from the query. The pending view lists them; the pending CSV writes them.
const loadPendingReportUnits = async (query) => {
  const { reportId, search, district, area, unit } = query;
  if (!reportId || !mongoose.isValidObjectId(reportId)) return { status: 400, message: 'A valid reportId is required' };
  const report = await DynamicReport.findById(reportId)
    .select('title description targetRoles isActive isPublished')
    .lean();
  if (!report) return { status: 404, message: 'Report not found' };

  const unitStatus = await loadReportUnitStatus(report);
  if (!unitStatus) return { status: 400, message: 'Unit admins do not submit this report' };

  // Placed exactly like submitted rows (drifted unit admin districts re-homed),
  // so a district filter means the same units in both views.
  const [people, total] = await Promise.all([
    resolveReportSubmitters(unitStatus.admins.map((a) => ({ submittedRole: 'unitAdmin', submittedBy: a._id }))),
    DynamicReportSubmission.countDocuments({ reportId: report._id, status: { $ne: 'draft' } })
  ]);
  const place = (a) => {
    const p = people.get(`unitAdmin:${a._id}`) || {};
    return { district: p.district || '', area: p.area || '', unit: p.unit || '' };
  };

  // Options cover every expected unit, not just pending ones, so a district
  // picked in the submitted view is still listed here.
  const allUnits = unitStatus.admins.map(place);
  const distinct = (list, key) => [...new Set(list.map((r) => r[key]).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
  const inDistrict = district ? allUnits.filter((r) => r.district === district) : [];
  const inArea = district && area ? inDistrict.filter((r) => r.area === area) : [];
  const facets = {
    districts: distinct(allUnits, 'district'),
    areas: distinct(inDistrict, 'area'),
    units: distinct(inArea, 'unit')
  };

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

// @desc    Units whose unit admin hasn't submitted a unit admin report yet,
//          with search and district/area/unit filters
// @route   GET /api/ihthisabi/admin/report-submissions/pending?reportId=&search=&district=&area=&unit=
// @access  Private (Admin only)
router.get('/report-submissions/pending', async (req, res) => {
  try {
    const result = await loadPendingReportUnits(req.query);
    if (result.status) return res.status(result.status).json({ success: false, message: result.message });
    res.json({ success: true, data: result });
  } catch (error) {
    console.error('Report pending units error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    CSV of the pending units, with the pending view's current filters
// @route   GET /api/ihthisabi/admin/report-submissions/pending/export?reportId=&search=&district=&area=&unit=
// @access  Private (Admin only)
router.get('/report-submissions/pending/export', async (req, res) => {
  try {
    const result = await loadPendingReportUnits(req.query);
    if (result.status) return res.status(result.status).json({ success: false, message: result.message });

    sendCsv(res, 'pending-units.csv', [
      ['#', 'Unit', 'Unit admin', 'Rukn ID', 'Contact', 'District', 'Area', 'Status'],
      ...result.units.map((u, i) => [
        i + 1, u.unit, u.name, u.ruknId, u.contactNo, u.district, u.area, u.draft ? 'Draft saved' : 'Not submitted'
      ])
    ]);
  } catch (error) {
    console.error('Report pending units export error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Simple endpoint to check raw submission counts
// @route   GET /api/admin/debug/raw-counts
// @access  Private (Admin only)
router.get('/debug/raw-counts', async (req, res) => {
  try {
    const currentYear = new Date().getFullYear();
    
    // Get raw counts
    const totalSubmissions = await Submission.countDocuments();
    const currentYearSubmissions = await Submission.countDocuments({ 
      'submissionPeriod.year': currentYear
    });
    const submissionsWithYear = await Submission.countDocuments({ 
      'submissionPeriod.year': { $exists: true }
    });
    const submissionsWithoutYear = await Submission.countDocuments({ 
      'submissionPeriod.year': { $exists: false }
    });
    
    // Get all submissions to check for duplicates
    const allSubmissions = await Submission.find();
    
    // Check for duplicates by ruknName and period
    const submissionMap = new Map();
    const duplicates = [];
    
    allSubmissions.forEach((sub, index) => {
      const key = `${sub.ruknName}-${sub.submissionPeriod?.year}-${sub.submissionPeriod?.quarter}`;
      if (submissionMap.has(key)) {
        duplicates.push({
          original: submissionMap.get(key),
          duplicate: { index, id: sub._id, ruknName: sub.ruknName, period: sub.submissionPeriod }
        });
      } else {
        submissionMap.set(key, { index, id: sub._id, ruknName: sub.ruknName, period: sub.submissionPeriod });
      }
    });
    
    // Get sample submissions to check data structure
    const sampleSubmissions = await Submission.find({}).limit(5).select('submissionPeriod createdAt ruknName');
    
    res.json({
      success: true,
      data: {
        currentYear,
        totalSubmissions,
        currentYearSubmissions,
        submissionsWithYear,
        submissionsWithoutYear,
        uniqueSubmissions: submissionMap.size,
        duplicatesFound: duplicates.length,
        sampleSubmissions,
        firstFewDuplicates: duplicates.slice(0, 3)
      }
    });
  } catch (error) {
    console.error('Raw counts error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error',
      error: error.message
    });
  }
});

// @desc    Migration endpoint to fix quarter data for existing submissions
// @route   POST /api/admin/migrate-quarters
// @access  Private (Admin only)
router.post('/migrate-quarters', async (req, res) => {
  try {
    console.log('Starting quarter migration...');
    
    // Get all submissions
    const allSubmissions = await Submission.find({});
    console.log(`Found ${allSubmissions.length} submissions to migrate`);
    
    let updatedCount = 0;
    let errors = [];
    
    for (const submission of allSubmissions) {
      try {
        const createdDate = new Date(submission.createdAt);
        const createdMonth = createdDate.getMonth() + 1;
        const createdYear = createdDate.getFullYear();
        const expectedQuarter = Math.ceil(createdMonth / 3);
        
        // Check if quarter needs to be updated
        const needsUpdate = 
          !submission.submissionPeriod?.quarter ||
          submission.submissionPeriod.quarter !== expectedQuarter ||
          submission.submissionPeriod.year !== createdYear ||
          submission.submissionPeriod.month !== createdMonth;
        
        if (needsUpdate) {
          submission.submissionPeriod = {
            year: createdYear,
            month: createdMonth,
            quarter: expectedQuarter
          };
          
          await submission.save();
          updatedCount++;
          
          console.log(`Updated submission ${submission._id}: ${submission.ruknName} - Q${expectedQuarter} ${createdYear}`);
        }
      } catch (error) {
        errors.push({
          submissionId: submission._id,
          error: error.message
        });
      }
    }
    
    console.log(`Migration completed. Updated ${updatedCount} submissions.`);
    
    res.json({
      success: true,
      data: {
        totalSubmissions: allSubmissions.length,
        updatedCount,
        errors: errors.length > 0 ? errors : null
      }
    });
  } catch (error) {
    console.error('Migration error:', error);
    res.status(500).json({
      success: false,
      message: 'Migration failed',
      error: error.message
    });
  }
});

// @desc    Debug endpoint to check data counts
// @route   GET /api/admin/debug/counts
// @access  Private (Admin only)
router.get('/debug/counts', async (req, res) => {
  try {
    const currentYear = new Date().getFullYear();
    const currentMonth = new Date().getMonth() + 1;
    const currentQuarter = getCurrentQuarter();

    // Get all users
    const allUsers = await User.find({});
    const ruknUsers = await User.find({ role: 'rukn' });
    const adminUsers = await User.find({ role: 'admin' });

    // Get all submissions
    const allSubmissions = await Submission.find();
    const currentYearSubmissions = await Submission.find({ 
      'submissionPeriod.year': currentYear
    });
    const currentMonthSubmissions = await Submission.find({ 
      'submissionPeriod.year': currentYear,
      'submissionPeriod.month': currentMonth
    });
    const currentQuarterSubmissions = await Submission.find({ 
      'submissionPeriod.year': currentYear,
      'submissionPeriod.quarter': currentQuarter
    });

    res.json({
      success: true,
      data: {
        users: {
          total: allUsers.length,
          rukn: ruknUsers.length,
          admin: adminUsers.length,
          ruknDetails: ruknUsers.map(u => ({
            id: u._id,
            username: u.username,
            name: u.name,
            isActive: u.isActive,
            unit: u.unit
          }))
        },
        submissions: {
          total: allSubmissions.length,
          currentYear: currentYearSubmissions.length,
          currentMonth: currentMonthSubmissions.length,
          currentQuarter: currentQuarterSubmissions.length,
          currentYearMonth: `${currentYear}-${currentMonth}`,
          currentYearQuarter: `${currentYear}-Q${currentQuarter}`,
          submissionDetails: currentQuarterSubmissions.map(s => ({
            id: s._id,
            ruknName: s.ruknName,
            period: s.submissionPeriod,
            status: s.status,
            createdAt: s.createdAt
          }))
        }
      }
    });
  } catch (error) {
    console.error('Debug counts error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error',
      error: error.message
    });
  }
});

// @desc    Download the model Excel file for bulk member upload
// @route   GET /api/ihthisabi/admin/members-template
// @access  Private (Admin only)
router.get('/members-template', (req, res) => {
  try {
    const buffer = buildMemberTemplateWorkbook();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="member-upload-template.xlsx"');
    res.send(buffer);
  } catch (error) {
    console.error('Member template error:', error);
    res.status(500).json({ success: false, message: 'Failed to build template', error: error.message });
  }
});

// @desc    Upload Excel file and create/update users
// @route   POST /api/admin/upload-excel
// @access  Private (Admin only)
router.post('/upload-excel', upload.single('excelFile'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: 'No file uploaded'
      });
    }

    console.log('Processing uploaded file:', req.file.filename);

    // Parse Excel file
    const { users, skipped } = await parseMembersExcelFile(req.file.path);

    if (users.length === 0) {
      try { fs.unlinkSync(req.file.path); } catch { /* already gone */ }
      return res.status(400).json({
        success: false,
        message: skipped.length
          ? `No importable rows. ${skipped.length} row(s) were rejected — check the required columns against the model file.`
          : 'No valid user data found in Excel file',
        data: { totalProcessed: 0, created: 0, updated: 0, skipped }
      });
    }

    // Process users - create or update
    let created = 0;
    let updated = 0;
    let errors = [];

    for (const userData of users) {
      try {
        // Check if user already exists by RUKN ID
        const existingUser = await User.findOne({ ruknId: userData.ruknId });
        
        if (existingUser) {
          // Update existing user with all new fields
          await User.findByIdAndUpdate(existingUser._id, {
            name: userData.name,
            gender: userData.gender,
            district: userData.district,
            area: userData.area,
            unit: userData.unit,
            contactNo: userData.contactNo,
            emailId: userData.emailId,
            country: userData.country,
            isActive: true,
            $unset: { username: '' }
          });
          updated++;
        } else {
          // Create new user with all fields
          await User.create({
            role: 'rukn',
            ruknId: userData.ruknId,
            name: userData.name,
            gender: userData.gender,
            district: userData.district,
            area: userData.area,
            unit: userData.unit,
            contactNo: userData.contactNo,
            emailId: userData.emailId,
            country: userData.country,
            isActive: true
          });
          created++;
        }
      } catch (error) {
        console.error(`Error processing user ${userData.ruknId}:`, error);
        errors.push({
          ruknId: userData.ruknId,
          name: userData.name,
          error: error.message
        });
      }
    }

    // Clean up uploaded file
    try {
      fs.unlinkSync(req.file.path);
    } catch (cleanupError) {
      console.error('Error cleaning up uploaded file:', cleanupError);
    }

    res.json({
      success: true,
      message: 'Excel file processed successfully',
      data: {
        totalProcessed: users.length,
        created,
        updated,
        errors: errors.length > 0 ? errors : undefined,
        skipped: skipped.length > 0 ? skipped : undefined
      }
    });

  } catch (error) {
    console.error('Excel upload error:', error);
    
    // Clean up uploaded file on error
    if (req.file && req.file.path) {
      try {
        fs.unlinkSync(req.file.path);
      } catch (cleanupError) {
        console.error('Error cleaning up uploaded file after error:', cleanupError);
      }
    }

    res.status(500).json({
      success: false,
      message: 'Error processing Excel file',
      error: error.message
    });
  }
});

// @desc    Get all users with Excel data
// @route   GET /api/admin/users
// @access  Private (Admin only)
router.get('/users', async (req, res) => {
  try {
    const { page = 1, limit = 10, unit, district, area, search } = req.query;
    const query = { role: 'rukn' };

    // Location filters are exact, scope-wise matches on the full district/area/unit
    // path (same keys Master Data groups by), so same-named areas/units in other
    // districts never leak in.
    if (district) query.district = district;
    if (area) query.area = area;
    if (unit) query.unit = unit;
    if (search) {
      query.$or = [
        { name: { $regex: search, $options: 'i' } },
        { ruknId: { $regex: search, $options: 'i' } }
      ];
    }

    const users = await User.find(query)
      .select('-password')
      .sort({ createdAt: -1 })
      .limit(limit * 1)
      .skip((page - 1) * limit);

    const total = await User.countDocuments(query);

    res.json({
      success: true,
      data: {
        users,
        pagination: buildPaginationMeta(total, parseInt(page), parseInt(limit))
      }
    });
  } catch (error) {
    console.error('Get users error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error',
      error: error.message
    });
  }
});

// @desc    Users meta: distinct districts/units and counts
// @route   GET /api/admin/users/meta
// @access  Private (Admin only)
router.get('/users/meta', async (req, res) => {
  try {
    // Debug: Check all users first
    const allUsers = await User.find({});
    const ruknUsers = await User.find({ role: 'rukn' });
    const usersWithoutRole = await User.find({ role: { $exists: false } });
    
    console.log('Meta debug:', {
      allUsersCount: allUsers.length,
      ruknUsersCount: ruknUsers.length,
      usersWithoutRoleCount: usersWithoutRole.length,
      allUsersRoles: allUsers.map(u => ({ id: u._id, role: u.role, name: u.name }))
    });

    const [total, active, units] = await Promise.all([
      User.countDocuments({ role: 'rukn' }),
      User.countDocuments({ role: 'rukn', $or: [{ isActive: true }, { isActive: { $exists: false } }] }),
      User.distinct('unit', { role: 'rukn', unit: { $nin: [null, ''] } })
    ]);

    res.json({
      success: true,
      data: {
        totalUsers: total,
        activeUsers: active,
        units: units.sort()
      }
    });
  } catch (error) {
    console.error('Get users meta error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Test route
// @route   GET /api/admin/test-delete-all
// @access  Private (Admin only)
router.get('/test-delete-all', async (req, res) => {
  res.json({ success: true, message: 'Delete all route is working!' });
});

// @desc    Test delete-all route (GET)
// @route   GET /api/admin/delete-all-users
// @access  Private (Admin only)
router.get('/delete-all-users', async (req, res) => {
  res.json({ success: true, message: 'Delete all users route is accessible!' });
});

// @desc    Delete all users
// @route   DELETE /api/admin/delete-all-users
// @access  Private (Admin only)
router.delete('/delete-all-users', async (req, res) => {
  try {
    console.log('DELETE ALL USERS route hit!');
    // Get count before deletion for response
    const totalUsers = await User.countDocuments({ role: 'rukn' });

    if (totalUsers === 0) {
      return res.json({
        success: true,
        message: 'No users to delete',
        data: {
          deletedCount: 0
        }
      });
    }

    // Delete all rukn users
    const result = await User.deleteMany({
      role: 'rukn'
    });

    res.json({
      success: true,
      message: `Successfully deleted ${result.deletedCount} users`,
      data: {
        deletedCount: result.deletedCount,
        totalUsers
      }
    });
  } catch (error) {
    console.error('Delete all users error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error',
      error: error.message
    });
  }
});

// @desc    Get single user by ID
// @route   GET /api/admin/users/:id
// @access  Private (Admin only)
router.get('/users/:id', async (req, res) => {
  try {
    const user = await User.findById(req.params.id)
      .select('-password')
      .populate('abroadCountry', 'title');
    
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    res.json({
      success: true,
      data: {
        user
      }
    });
  } catch (error) {
    console.error('Get user error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error',
      error: error.message
    });
  }
});

// @desc    Delete user
// @route   DELETE /api/admin/users/:id
// @access  Private (Admin only)
router.delete('/users/:id', async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    if (user.role === 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Cannot delete admin user'
      });
    }

    await User.findByIdAndDelete(req.params.id);

    res.json({
      success: true,
      message: 'User deleted successfully'
    });
  } catch (error) {
    console.error('Delete user error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error',
      error: error.message
    });
  }
});




// @desc    Upload Unit Admin Excel file
// @route   POST /api/admin/upload-unitadmin-excel
// @access  Private (Admin only)
router.post('/upload-unitadmin-excel', upload.single('excelFile'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: 'No file uploaded'
      });
    }

    console.log('Processing unit admin Excel file:', req.file.filename);

    // Parse Excel file for unit admin data
    const unitAdmins = await parseUnitAdminExcelFile(req.file.path);
    
    if (unitAdmins.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No valid unit admin data found in Excel file'
      });
    }

    // Process unit admins - create or update using bulk operations
    let created = 0;
    let updated = 0;
    let errors = [];

    console.log(`Processing ${unitAdmins.length} unit admins using bulk operations...`);

    // Get all existing RUKN IDs to determine which are updates vs creates
    const existingRuknIds = await UnitAdmin.find({ 
      ruknId: { $in: unitAdmins.map(admin => admin.ruknId) } 
    }).select('ruknId');
    
    const existingRuknIdSet = new Set(existingRuknIds.map(admin => admin.ruknId));
    
    // Separate into creates and updates
    const toCreate = [];
    const toUpdate = [];
    
    for (const adminData of unitAdmins) {
      if (existingRuknIdSet.has(adminData.ruknId)) {
        toUpdate.push(adminData);
      } else {
        toCreate.push({
          unit: adminData.unit,
          ruknId: adminData.ruknId,
          name: adminData.name,
          contactNo: adminData.contactNo,
          emailId: adminData.emailId,
          district: adminData.district,
          area: adminData.area || '',
          password: 'unitadmin123', // Default password
          isActive: true
        });
      }
    }

    console.log(`Creating ${toCreate.length} new unit admins, updating ${toUpdate.length} existing ones`);

    // Bulk create new unit admins
    if (toCreate.length > 0) {
      try {
        await UnitAdmin.insertMany(toCreate, { ordered: false });
        created = toCreate.length;
        console.log(`Successfully created ${created} unit admins`);
      } catch (error) {
        console.error('Bulk create error:', error);
        // Handle partial success
        if (error.writeErrors) {
          created = toCreate.length - error.writeErrors.length;
          error.writeErrors.forEach(writeError => {
            errors.push({
              ruknId: toCreate[writeError.index]?.ruknId,
              name: toCreate[writeError.index]?.name,
              error: writeError.errmsg
            });
          });
        }
      }
    }

    // Bulk update existing unit admins
    if (toUpdate.length > 0) {
      try {
        const bulkOps = toUpdate.map(adminData => ({
          updateOne: {
            filter: { ruknId: adminData.ruknId },
            update: {
              unit: adminData.unit,
              name: adminData.name,
              contactNo: adminData.contactNo,
              emailId: adminData.emailId,
              district: adminData.district,
              area: adminData.area || '',
              isActive: true
            }
          }
        }));
        
        const result = await UnitAdmin.bulkWrite(bulkOps);
        updated = result.modifiedCount;
        console.log(`Successfully updated ${updated} unit admins`);
      } catch (error) {
        console.error('Bulk update error:', error);
        // Handle partial success
        if (error.writeErrors) {
          updated = toUpdate.length - error.writeErrors.length;
          error.writeErrors.forEach(writeError => {
            errors.push({
              ruknId: toUpdate[writeError.index]?.ruknId,
              name: toUpdate[writeError.index]?.name,
              error: writeError.errmsg
            });
          });
        }
      }
    }

    // Clean up uploaded file
    try {
      fs.unlinkSync(req.file.path);
    } catch (cleanupError) {
      console.error('Error cleaning up uploaded file:', cleanupError);
    }

    res.json({
      success: true,
      message: 'Unit Admin Excel file processed successfully',
      data: {
        totalProcessed: unitAdmins.length,
        created,
        updated,
        errors: errors.length > 0 ? errors : undefined
      }
    });

  } catch (error) {
    console.error('Unit Admin Excel upload error:', error);
    
    // Clean up uploaded file on error
    if (req.file && req.file.path) {
      try {
        fs.unlinkSync(req.file.path);
      } catch (cleanupError) {
        console.error('Error cleaning up uploaded file after error:', cleanupError);
      }
    }

    res.status(500).json({
      success: false,
      message: 'Error processing Unit Admin Excel file',
      error: error.message
    });
  }
});

// @desc    Get all unit admins
// @route   GET /api/admin/unitadmins
// @access  Private (Admin only)
router.get('/unitadmins', async (req, res) => {
  try {
    console.log('GET /api/admin/unitadmins - User:', req.user);
    const { page = 1, limit = 10, unit, search, district, area } = req.query;
    const query = {};

    // Exact, scope-wise location filters (see GET /users)
    if (district) query.district = district;
    if (area) query.area = area;
    if (unit) query.unit = unit;
    if (search) {
      query.$or = [
        { name: { $regex: search, $options: 'i' } },
        { ruknId: { $regex: search, $options: 'i' } },
        { emailId: { $regex: search, $options: 'i' } }
      ];
    }

    const unitAdmins = await UnitAdmin.find(query)
      .select('-password')
      .sort({ createdAt: -1 })
      .limit(limit * 1)
      .skip((page - 1) * limit);

    const total = await UnitAdmin.countDocuments(query);

    res.json({
      success: true,
      data: {
        unitAdmins,
        pagination: buildPaginationMeta(total, parseInt(page), parseInt(limit))
      }
    });
  } catch (error) {
    console.error('Get unit admins error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error',
      error: error.message
    });
  }
});

// @desc    Get all available districts
// @route   GET /api/admin/unitadmins/districts
// @access  Private (Admin only)
router.get('/unitadmins/districts', async (req, res) => {
  try {
    const districts = await UnitAdmin.distinct('district');
    res.json({
      success: true,
      data: {
        districts: districts.sort()
      }
    });
  } catch (error) {
    console.error('Get districts error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error',
      error: error.message
    });
  }
});

// @desc    Get distinct areas for a district (for cascading unit selection)
// @route   GET /api/admin/unitadmins/areas?district=X
// @access  Private (Admin only)
router.get('/unitadmins/areas', async (req, res) => {
  try {
    const { district } = req.query;
    const filter = {};
    if (district) filter.district = district;
    const areas = await UnitAdmin.distinct('area', filter);
    res.json({
      success: true,
      data: {
        areas: areas.filter(Boolean).sort()
      }
    });
  } catch (error) {
    console.error('Get areas error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Get distinct units for a district+area (for cascading unit selection)
// @route   GET /api/admin/unitadmins/units?district=X&area=Y
// @access  Private (Admin only)
router.get('/unitadmins/units', async (req, res) => {
  try {
    const { district, area } = req.query;
    const filter = {};
    if (district) filter.district = district;
    if (area) filter.area = area;
    const units = await UnitAdmin.distinct('unit', filter);
    res.json({
      success: true,
      data: {
        units: units.filter(Boolean).sort()
      }
    });
  } catch (error) {
    console.error('Get units error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Delete all unit admins
// @route   DELETE /api/admin/unitadmins/delete-all
// @access  Private (Admin only)
router.delete('/unitadmins/delete-all', async (req, res) => {
  try {
    console.log('DELETE ALL UNIT ADMINS route hit!');
    console.log('Request user:', req.user);
    console.log('Request headers:', req.headers);
    
    // Get count before deletion for response
    const totalUnitAdmins = await UnitAdmin.countDocuments();

    if (totalUnitAdmins === 0) {
      return res.json({
        success: true,
        message: 'No unit admins to delete',
        data: {
          deletedCount: 0
        }
      });
    }

    // Delete all unit admins
    const result = await UnitAdmin.deleteMany({});

    res.json({
      success: true,
      message: `Successfully deleted ${result.deletedCount} unit admins`,
      data: {
        deletedCount: result.deletedCount,
        totalUnitAdmins
      }
    });
  } catch (error) {
    console.error('Delete all unit admins error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error',
      error: error.message
    });
  }
});

// @desc    Send WhatsApp message to all unit admins (super admin only)
// @route   POST /api/admin/unitadmins/whatsapp-broadcast
// @access  Private (Super Admin only)
router.post('/unitadmins/whatsapp-broadcast', async (req, res) => {
  try {
    if (!req.user?.isAdmin) {
      return res.status(403).json({
        success: false,
        message: 'Only super admin can send broadcast messages'
      });
    }

    const { title, description } = req.body;

    if (!title || !title.trim() || !description || !description.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Title and description are required'
      });
    }

    const trimmedTitle = title.trim();
    const trimmedDescription = description.trim();
    const messageBody = `*${trimmedTitle}*\n\n${trimmedDescription}`;

    const unitAdmins = await UnitAdmin.find({ isActive: true }).select('name contactNo unit isActive');
    const job = await enqueueBroadcast({
      title: trimmedTitle,
      description: trimmedDescription,
      recipients: unitAdmins,
      sentBy: {
        id: req.user?._id || req.user?.userId || 'admin',
        role: req.user?.role,
        email: req.user?.email
      }
    });

    res.json({
      success: true,
      message: 'Broadcast message queued for delivery',
      data: {
        broadcast: {
          id: job.id,
          title: job.title,
          description: job.description,
          totalRecipients: unitAdmins.length,
          status: job.status
        }
      }
    });
  } catch (error) {
    console.error('Unit admin broadcast error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error',
      error: error.message
    });
  }
});

// @desc    Get unit admin broadcast job status (super admin only)
// @route   GET /api/admin/unitadmins/whatsapp-broadcast/:id
// @access  Private (Super Admin only)
router.get('/unitadmins/whatsapp-broadcast/:id', async (req, res) => {
  try {
    if (!req.user?.isAdmin) {
      return res.status(403).json({
        success: false,
        message: 'Only super admin can view broadcast status'
      });
    }

    const job = getBroadcastJob(req.params.id);
    if (!job) {
      return res.status(404).json({
        success: false,
        message: 'Broadcast job not found'
      });
    }

    res.json({
      success: true,
      data: {
        broadcast: {
          id: job.id,
          title: job.title,
          description: job.description,
          status: job.status,
          totalRecipients: job.recipients.length,
          sentCount: job.sentCount,
          failedCount: job.failedCount,
          missingContactCount: job.missingContactCount,
          failures: job.failures || []
        }
      }
    });
  } catch (error) {
    console.error('Broadcast status error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error',
      error: error.message
    });
  }
});

// @desc    Get single unit admin by ID
// @route   GET /api/admin/unitadmins/:id
// @access  Private (Admin only)
router.get('/unitadmins/:id', async (req, res) => {
  try {
    const unitAdmin = await UnitAdmin.findById(req.params.id).select('-password');
    
    if (!unitAdmin) {
      return res.status(404).json({
        success: false,
        message: 'Unit admin not found'
      });
    }

    res.json({
      success: true,
      data: {
        unitAdmin
      }
    });
  } catch (error) {
    console.error('Get unit admin error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error',
      error: error.message
    });
  }
});

// ─── Unit reply ──────────────────────────────────────────────────────────────
// The admin replies to each unit from that quarter's reply template (see
// models/ihthisabi/ReplyTemplate.js). The backend supplies the quarter's form
// questions and every unit member with their answers; the frontend renders
// the template, so the template editor's live preview and the real reply run
// through the same engine (frontend/src/utils/ihthisabi/replyTemplateEngine.js).

// Strips the invisible joiners the form builder leaves in Malayalam labels.
const cleanReplyText = (value) => String(value || '')
  .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
  .replace(/\s+/g, ' ')
  .trim();

const parseReplyPeriod = (source) => {
  const year = parseInt(source.year, 10);
  const quarter = parseInt(source.quarter, 10);
  if (!Number.isInteger(year) || year < 2020 || year > 2100) return null;
  if (!Number.isInteger(quarter) || quarter < 1 || quarter > 4) return null;
  return { year, quarter };
};

const replyPeriodMatch = ({ year, quarter }) => ({
  'submissionPeriod.year': year,
  'submissionPeriod.quarter': quarter
});

// The quarter's report form, reduced to what the template editor needs.
const loadReplyForm = async (year, quarter) => {
  const form = await ApplicationForm.findOne({ year, quarter }).lean();
  if (!form) return null;
  return {
    id: String(form._id),
    title: form.title,
    status: form.status,
    questions: [...(form.questions || [])]
      .sort((a, b) => (a.order || 0) - (b.order || 0))
      .map(q => ({
        questionId: q.questionId,
        text: cleanReplyText(q.questionTextMl || q.questionText).replace(/\s*:\s*$/, ''),
        type: q.answerType,
        section: cleanReplyText(q.sectionMl || q.section),
        options: (q.options || []).map(o => ({
          value: o.value,
          label: cleanReplyText(o.labelMl || o.label || o.value)
        })),
        subFields: (q.subFields || []).map(s => ({
          fieldId: s.fieldId,
          label: cleanReplyText(s.labelMl || s.label),
          type: s.type || 'number'
        }))
      }))
  };
};

const escapeReplyRegex = (value = '') => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Same unit-name matching as the unit admin's own roster
// (buildUnitExactMatch in routes/ihthisabi/unitAdmin.js).
const unitNameMatch = (unit) => {
  const raw = String(unit || '').trim();
  const normalized = raw.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  return { $in: [...new Set([raw, normalized].filter(Boolean))].map(v => new RegExp(`^${escapeReplyRegex(v)}$`, 'i')) };
};

// Active members of a unit, scoped like getUnitAdminScope in
// routes/ihthisabi/unitAdmin.js: abroad unit admins own their members by the
// `abroadUnit` ref; a domestic unit matches on unit name and leaves out
// abroad members who still carry a Kerala unit string.
const loadUnitRoster = (unitAdmin, unit) => {
  const scope = unitAdmin && unitAdmin.isAbroad && unitAdmin.abroadUnit
    ? { isAbroad: true, abroadUnit: unitAdmin.abroadUnit }
    : { unit: unitNameMatch(unit), isAbroad: { $ne: true } };
  return User.find({ ...ACTIVE_RUKN_MATCH, ...scope }).select('name ruknId').lean();
};

// @desc    Unit members and their answers for one quarter (unit reply)
// @route   GET /api/ihthisabi/admin/unit-reply-data?unit=&year=&quarter=
// @access  Private (Admin only)
router.get('/unit-reply-data', async (req, res) => {
  try {
    const unit = String(req.query.unit || '').trim();
    const period = parseReplyPeriod(req.query);
    if (!unit || !period) {
      return res.status(400).json({ success: false, message: 'Unit, year, and quarter are required' });
    }
    const periodMatch = replyPeriodMatch(period);

    const unitAdmin = await UnitAdmin.findOne({ unit })
      .select('name contactNo district area isAbroad abroadUnit')
      .lean();
    const [form, roster, existingReply] = await Promise.all([
      loadReplyForm(period.year, period.quarter),
      loadUnitRoster(unitAdmin, unit),
      UnitAdminReply.findOne({ unit, ...periodMatch }).populate('repliedBy', 'name username').lean()
    ]);

    const ownerMatch = {
      $or: [
        { ruknId: { $in: roster.map(m => m.ruknId).filter(Boolean) } },
        { userId: { $in: roster.map(m => m._id) } }
      ]
    };
    const [submissions, alternatives] = await Promise.all([
      Submission.find({ ...periodMatch, ...ownerMatch })
        .select('userId ruknId dynamicFormData createdAt')
        .sort({ createdAt: 1 })
        .lean(),
      AlternativeSubmit.find({ ...periodMatch, ...ownerMatch }).select('userId ruknId type').lean()
    ]);

    // A member who submits while logged in as unit admin carries that
    // account's id as userId, so resolve by ruknId first (same rule as
    // utils/submissionOwnerMatch).
    const byRuknId = new Map();
    const byId = new Map();
    roster.forEach(m => {
      if (m.ruknId) byRuknId.set(m.ruknId, m);
      byId.set(String(m._id), m);
    });
    const resolveMember = s => (s.ruknId && byRuknId.get(s.ruknId)) || byId.get(String(s.userId));

    const answersByMember = new Map(); // oldest first, so the latest submission wins
    submissions.forEach(s => {
      const member = resolveMember(s);
      if (member) answersByMember.set(String(member._id), s.dynamicFormData || {});
    });
    const alternativeByMember = new Map();
    alternatives.forEach(a => {
      const member = resolveMember(a);
      if (member) alternativeByMember.set(String(member._id), a.type);
    });

    const members = roster
      .map(m => {
        const id = String(m._id);
        const status = answersByMember.has(id) ? 'form' : alternativeByMember.has(id) ? 'alternative' : 'pending';
        return {
          id,
          name: cleanReplyText(m.name).toUpperCase() || 'UNKNOWN',
          ruknId: m.ruknId || null,
          status,
          altType: status === 'alternative' ? alternativeByMember.get(id) : null,
          answers: status === 'form' ? answersByMember.get(id) : null
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    const counts = { total: members.length, form: 0, alternative: 0, pending: 0 };
    members.forEach(m => { counts[m.status] += 1; });

    res.json({
      success: true,
      data: {
        unit,
        district: unitAdmin?.district || '',
        area: unitAdmin?.area || '',
        year: period.year,
        quarter: period.quarter,
        unitAdmin: unitAdmin ? { name: unitAdmin.name, contactNo: unitAdmin.contactNo || '' } : null,
        form,
        members,
        counts,
        existingReply: existingReply
          ? {
              repliedAt: existingReply.repliedAt,
              repliedBy: existingReply.repliedBy?.name || existingReply.repliedBy?.username || null,
              whatsappSent: !!existingReply.whatsappSent,
              formattedMessage: existingReply.formattedMessage
            }
          : null
      }
    });
  } catch (error) {
    console.error('Get unit reply data error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Units of a district/area that already have a reply for the quarter
// @route   GET /api/ihthisabi/admin/unit-reply-status?year=&quarter=&district=&area=
// @access  Private (Admin only)
router.get('/unit-reply-status', async (req, res) => {
  try {
    const period = parseReplyPeriod(req.query);
    if (!period) {
      return res.status(400).json({ success: false, message: 'Year and quarter are required' });
    }
    const unitFilter = {};
    if (req.query.district) unitFilter.district = req.query.district;
    if (req.query.area) unitFilter.area = req.query.area;
    const units = await UnitAdmin.distinct('unit', unitFilter);
    const replies = await UnitAdminReply.find({ unit: { $in: units }, ...replyPeriodMatch(period) })
      .select('unit repliedAt whatsappSent')
      .lean();
    const replied = {};
    replies.forEach(r => {
      replied[r.unit] = { repliedAt: r.repliedAt, whatsappSent: !!r.whatsappSent };
    });
    res.json({ success: true, data: { replied } });
  } catch (error) {
    console.error('Get unit reply status error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Send the reply to a unit admin (saved, then sent on WhatsApp)
// @route   POST /api/ihthisabi/admin/unit-reply
// @access  Private (Admin only)
router.post('/unit-reply', async (req, res) => {
  try {
    const { unit, year, quarter, formattedMessage } = req.body;

    if (!unit || !year || !quarter || !formattedMessage || !String(formattedMessage).trim()) {
      return res.status(400).json({
        success: false,
        message: 'Unit, year, quarter, and formatted message are required'
      });
    }

    // Find unit admin
    const unitAdmin = await UnitAdmin.findOne({ unit });
    if (!unitAdmin) {
      return res.status(404).json({
        success: false,
        message: 'Unit admin not found for this unit'
      });
    }

    // Create or update reply
    const reply = await UnitAdminReply.findOneAndUpdate(
      {
        unit,
        'submissionPeriod.year': parseInt(year),
        'submissionPeriod.quarter': parseInt(quarter)
      },
      {
        unit,
        district: unitAdmin.district || '',
        submissionPeriod: {
          year: parseInt(year),
          quarter: parseInt(quarter)
        },
        formattedMessage: formattedMessage.trim(),
        repliedBy: req.user.userId,
        repliedAt: new Date()
      },
      {
        new: true,
        upsert: true
      }
    ).populate('repliedBy', 'username name');

    // Send WhatsApp message
    let whatsappResult = null;
    try {
      if (unitAdmin.contactNo && unitAdmin.contactNo.trim()) {
        const formattedWhatsAppMessage = formatStructuredReplyMessage(unitAdmin, formattedMessage.trim());
        whatsappResult = await sendWhatsAppMessage(unitAdmin.contactNo, formattedWhatsAppMessage);

        if (whatsappResult.success) {
          reply.whatsappSent = true;
          reply.whatsappSentAt = new Date();
          await reply.save();
          console.log(`WhatsApp message sent successfully to unit admin: ${unitAdmin.name} (${unitAdmin.contactNo})`);
        } else {
          console.warn(`Failed to send WhatsApp message to unit admin: ${unitAdmin.name}`, whatsappResult.error);
        }
      } else {
        console.warn(`No contact number found for unit admin of unit: ${unit}`);
      }
    } catch (whatsappError) {
      console.error('Error sending WhatsApp message:', whatsappError);
    }

    res.json({
      success: true,
      message: 'Reply sent successfully',
      data: {
        reply: {
          id: reply._id,
          unit: reply.unit,
          periodDisplay: reply.periodDisplay,
          repliedBy: reply.repliedBy,
          repliedAt: reply.repliedAt,
          whatsappSent: reply.whatsappSent || whatsappResult?.success || false
        },
        whatsappSent: whatsappResult?.success || false
      }
    });
  } catch (error) {
    console.error('Send unit reply error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error',
      error: error.message
    });
  }
});

// @desc    Migrate Q4 submissions to Q3
// @route   POST /api/admin/migrate-q4-to-q3
// @access  Private (Admin only)
router.post('/migrate-q4-to-q3', async (req, res) => {
  try {
    console.log('Starting Q4 to Q3 migration...');
    
    // Find all submissions with quarter 4
    const q4Submissions = await Submission.find({ 'submissionPeriod.quarter': 4 });
    console.log(`Found ${q4Submissions.length} submissions with quarter 4`);
    
    if (q4Submissions.length === 0) {
      return res.json({
        success: true,
        message: 'No submissions found with quarter 4',
        data: {
          totalFound: 0,
          totalUpdated: 0
        }
      });
    }
    
    // Update each submission to quarter 3 and assign months 7, 8, or 9
    let updatedCount = 0;
    const updateResults = {
      month7: 0,
      month8: 0,
      month9: 0,
      errors: []
    };
    
    for (let i = 0; i < q4Submissions.length; i++) {
      const submission = q4Submissions[i];
      
      try {
        // Distribute months evenly: 7, 8, 9 in rotation
        const month = 7 + (i % 3); // Cycles through 7, 8, 9
        
        // Update the submission
        await Submission.updateOne(
          { _id: submission._id },
          {
            $set: {
              'submissionPeriod.quarter': 3,
              'submissionPeriod.month': month
            }
          }
        );
        
        updatedCount++;
        if (month === 7) updateResults.month7++;
        else if (month === 8) updateResults.month8++;
        else if (month === 9) updateResults.month9++;
      } catch (error) {
        console.error(`Error updating submission ${submission._id}:`, error);
        updateResults.errors.push({
          submissionId: submission._id,
          error: error.message
        });
      }
    }
    
    console.log(`Migration completed: ${updatedCount} submissions updated`);
    
    res.json({
      success: true,
      message: `Successfully migrated ${updatedCount} submissions from Q4 to Q3`,
      data: {
        totalFound: q4Submissions.length,
        totalUpdated: updatedCount,
        monthDistribution: {
          month7: updateResults.month7,
          month8: updateResults.month8,
          month9: updateResults.month9
        },
        errors: updateResults.errors.length > 0 ? updateResults.errors : undefined
      }
    });
  } catch (error) {
    console.error('Migration error:', error);
    res.status(500).json({
      success: false,
      message: 'Migration failed',
      error: error.message
    });
  }
});

// ==================== ABROAD COUNTRY CRUD ====================

// @desc    List all abroad countries
// @route   GET /api/ihthisabi/admin/abroad-countries
// @access  Private (Admin only)
router.get('/abroad-countries', async (req, res) => {
  try {
    // Paginated when `page` is sent (list view); full list otherwise (dropdown consumers)
    if (req.query.page) {
      const { page, limit, skip } = parsePagination(req.query);
      const [countries, total] = await Promise.all([
        AbroadCountry.find().sort({ title: 1 }).skip(skip).limit(limit),
        AbroadCountry.countDocuments()
      ]);
      return res.json({ success: true, data: { countries, pagination: buildPaginationMeta(total, page, limit) } });
    }
    const countries = await AbroadCountry.find().sort({ title: 1 });
    res.json({ success: true, data: { countries } });
  } catch (error) {
    console.error('Get abroad countries error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Create abroad country
// @route   POST /api/ihthisabi/admin/abroad-countries
// @access  Private (Admin only)
router.post('/abroad-countries', async (req, res) => {
  try {
    const { title } = req.body;
    if (!title || !title.trim()) {
      return res.status(400).json({ success: false, message: 'Country title is required' });
    }
    const existing = await AbroadCountry.findOne({ title: title.trim() });
    if (existing) {
      return res.status(409).json({ success: false, message: 'A country with this title already exists' });
    }
    const country = await AbroadCountry.create({ title: title.trim() });
    res.status(201).json({ success: true, data: { country } });
  } catch (error) {
    console.error('Create abroad country error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Update abroad country
// @route   PUT /api/ihthisabi/admin/abroad-countries/:id
// @access  Private (Admin only)
router.put('/abroad-countries/:id', async (req, res) => {
  try {
    const { title } = req.body;
    if (!title || !title.trim()) {
      return res.status(400).json({ success: false, message: 'Country title is required' });
    }
    const country = await AbroadCountry.findByIdAndUpdate(
      req.params.id,
      { title: title.trim() },
      { new: true, runValidators: true }
    );
    if (!country) {
      return res.status(404).json({ success: false, message: 'Country not found' });
    }
    res.json({ success: true, data: { country } });
  } catch (error) {
    console.error('Update abroad country error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Delete abroad country
// @route   DELETE /api/ihthisabi/admin/abroad-countries/:id
// @access  Private (Admin only)
router.delete('/abroad-countries/:id', async (req, res) => {
  try {
    const country = await AbroadCountry.findById(req.params.id);
    if (!country) {
      return res.status(404).json({ success: false, message: 'Country not found' });
    }
    // Guard: check if members are still assigned
    const memberCount = await User.countDocuments({ abroadCountry: req.params.id });
    if (memberCount > 0) {
      return res.status(409).json({ success: false, message: `Cannot delete: ${memberCount} member(s) are assigned to this country. Reassign them first.` });
    }
    // Cascade: delete child areas and units
    const areas = await AbroadArea.find({ countryId: req.params.id }).select('_id').lean();
    const areaIds = areas.map(a => a._id);
    if (areaIds.length > 0) {
      await AbroadUnit.deleteMany({ areaId: { $in: areaIds } });
      await AbroadArea.deleteMany({ countryId: req.params.id });
    }
    await AbroadCountry.findByIdAndDelete(req.params.id);
    res.json({ success: true, message: 'Country deleted successfully' });
  } catch (error) {
    console.error('Delete abroad country error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// ==================== ABROAD AREA CRUD ====================

// @desc    List abroad areas (optionally filtered by country)
// @route   GET /api/ihthisabi/admin/abroad-areas
// @access  Private (Admin only)
router.get('/abroad-areas', async (req, res) => {
  try {
    const { country } = req.query;
    const filter = {};
    if (country) filter.countryId = country;

    if (req.query.page) {
      const { page, limit, skip } = parsePagination(req.query);
      const [areas, total] = await Promise.all([
        AbroadArea.find(filter).populate('countryId', 'title').sort({ title: 1 }).skip(skip).limit(limit).lean(),
        AbroadArea.countDocuments(filter)
      ]);
      return res.json({ success: true, data: { areas, pagination: buildPaginationMeta(total, page, limit) } });
    }

    const areas = await AbroadArea.find(filter)
      .populate('countryId', 'title')
      .sort({ title: 1 })
      .lean();
    res.json({ success: true, data: { areas } });
  } catch (error) {
    console.error('Get abroad areas error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Create abroad area
// @route   POST /api/ihthisabi/admin/abroad-areas
// @access  Private (Admin only)
router.post('/abroad-areas', async (req, res) => {
  try {
    const { title, countryId } = req.body;
    if (!title || !title.trim()) {
      return res.status(400).json({ success: false, message: 'Area title is required' });
    }
    if (!countryId) {
      return res.status(400).json({ success: false, message: 'Country is required' });
    }
    const country = await AbroadCountry.findById(countryId);
    if (!country) {
      return res.status(404).json({ success: false, message: 'Country not found' });
    }
    const existing = await AbroadArea.findOne({ countryId, title: title.trim() });
    if (existing) {
      return res.status(409).json({ success: false, message: 'An area with this title already exists in this country' });
    }
    const area = await AbroadArea.create({ title: title.trim(), countryId });
    const populated = await AbroadArea.findById(area._id).populate('countryId', 'title');
    res.status(201).json({ success: true, data: { area: populated } });
  } catch (error) {
    console.error('Create abroad area error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Update abroad area
// @route   PUT /api/ihthisabi/admin/abroad-areas/:id
// @access  Private (Admin only)
router.put('/abroad-areas/:id', async (req, res) => {
  try {
    const { title } = req.body;
    if (!title || !title.trim()) {
      return res.status(400).json({ success: false, message: 'Area title is required' });
    }
    const area = await AbroadArea.findById(req.params.id);
    if (!area) {
      return res.status(404).json({ success: false, message: 'Area not found' });
    }
    const duplicate = await AbroadArea.findOne({ countryId: area.countryId, title: title.trim(), _id: { $ne: area._id } });
    if (duplicate) {
      return res.status(409).json({ success: false, message: 'An area with this title already exists in this country' });
    }
    area.title = title.trim();
    await area.save();
    const updated = await AbroadArea.findById(area._id).populate('countryId', 'title');
    res.json({ success: true, data: { area: updated } });
  } catch (error) {
    console.error('Update abroad area error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Delete abroad area
// @route   DELETE /api/ihthisabi/admin/abroad-areas/:id
// @access  Private (Admin only)
router.delete('/abroad-areas/:id', async (req, res) => {
  try {
    const area = await AbroadArea.findById(req.params.id);
    if (!area) {
      return res.status(404).json({ success: false, message: 'Area not found' });
    }
    const memberCount = await User.countDocuments({ abroadArea: req.params.id });
    if (memberCount > 0) {
      return res.status(409).json({ success: false, message: `Cannot delete: ${memberCount} member(s) are assigned to this area. Reassign them first.` });
    }
    await AbroadUnit.deleteMany({ areaId: req.params.id });
    await AbroadArea.findByIdAndDelete(req.params.id);
    res.json({ success: true, message: 'Area deleted successfully' });
  } catch (error) {
    console.error('Delete abroad area error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// ==================== ABROAD UNIT CRUD ====================

// @desc    List abroad units (optionally filtered by area or country)
// @route   GET /api/ihthisabi/admin/abroad-units
// @access  Private (Admin only)
router.get('/abroad-units', async (req, res) => {
  try {
    const { area, country } = req.query;
    const filter = {};
    if (area) filter.areaId = area;
    if (country) filter.countryId = country;

    if (req.query.page) {
      const { page, limit, skip } = parsePagination(req.query);
      const [units, total] = await Promise.all([
        AbroadUnit.find(filter).populate('areaId', 'title').populate('countryId', 'title').sort({ title: 1 }).skip(skip).limit(limit).lean(),
        AbroadUnit.countDocuments(filter)
      ]);
      return res.json({ success: true, data: { units, pagination: buildPaginationMeta(total, page, limit) } });
    }

    const units = await AbroadUnit.find(filter)
      .populate('areaId', 'title')
      .populate('countryId', 'title')
      .sort({ title: 1 })
      .lean();
    res.json({ success: true, data: { units } });
  } catch (error) {
    console.error('Get abroad units error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Create abroad unit
// @route   POST /api/ihthisabi/admin/abroad-units
// @access  Private (Admin only)
router.post('/abroad-units', async (req, res) => {
  try {
    const { title, areaId, countryId } = req.body;
    if (!title || !title.trim()) {
      return res.status(400).json({ success: false, message: 'Unit title is required' });
    }
    if (!areaId || !countryId) {
      return res.status(400).json({ success: false, message: 'Area and country are required' });
    }
    const area = await AbroadArea.findOne({ _id: areaId, countryId });
    if (!area) {
      return res.status(404).json({ success: false, message: 'Area not found in the specified country' });
    }
    const existing = await AbroadUnit.findOne({ areaId, title: title.trim() });
    if (existing) {
      return res.status(409).json({ success: false, message: 'A unit with this title already exists in this area' });
    }
    const unit = await AbroadUnit.create({ title: title.trim(), areaId, countryId });
    const populated = await AbroadUnit.findById(unit._id).populate('areaId', 'title').populate('countryId', 'title');
    res.status(201).json({ success: true, data: { unit: populated } });
  } catch (error) {
    console.error('Create abroad unit error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Update abroad unit
// @route   PUT /api/ihthisabi/admin/abroad-units/:id
// @access  Private (Admin only)
router.put('/abroad-units/:id', async (req, res) => {
  try {
    const { title } = req.body;
    if (!title || !title.trim()) {
      return res.status(400).json({ success: false, message: 'Unit title is required' });
    }
    const unit = await AbroadUnit.findById(req.params.id);
    if (!unit) {
      return res.status(404).json({ success: false, message: 'Unit not found' });
    }
    const duplicate = await AbroadUnit.findOne({ areaId: unit.areaId, title: title.trim(), _id: { $ne: unit._id } });
    if (duplicate) {
      return res.status(409).json({ success: false, message: 'A unit with this title already exists in this area' });
    }
    unit.title = title.trim();
    await unit.save();
    const updated = await AbroadUnit.findById(unit._id).populate('areaId', 'title').populate('countryId', 'title');
    res.json({ success: true, data: { unit: updated } });
  } catch (error) {
    console.error('Update abroad unit error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Delete abroad unit
// @route   DELETE /api/ihthisabi/admin/abroad-units/:id
// @access  Private (Admin only)
router.delete('/abroad-units/:id', async (req, res) => {
  try {
    const unit = await AbroadUnit.findById(req.params.id);
    if (!unit) {
      return res.status(404).json({ success: false, message: 'Unit not found' });
    }
    const memberCount = await User.countDocuments({ abroadUnit: req.params.id });
    if (memberCount > 0) {
      return res.status(409).json({ success: false, message: `Cannot delete: ${memberCount} member(s) are assigned to this unit. Reassign them first.` });
    }
    await AbroadUnit.findByIdAndDelete(req.params.id);
    res.json({ success: true, message: 'Unit deleted successfully' });
  } catch (error) {
    console.error('Delete abroad unit error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// ==================== ABROAD UNIT ADMINS ====================

// @desc    List abroad unit admins only (isAbroad: true), optionally filtered by
//          abroad country/area/unit id
// @route   GET /api/ihthisabi/admin/abroad-unitadmins
// @access  Private (Admin only)
router.get('/abroad-unitadmins', async (req, res) => {
  try {
    const { country, area, unit, search } = req.query;
    const filter = { isAbroad: true };
    if (country) filter.abroadCountry = country;
    if (area) filter.abroadArea = area;
    if (unit) filter.abroadUnit = unit;
    if (search) {
      filter.$or = [
        { name: { $regex: search, $options: 'i' } },
        { ruknId: { $regex: search, $options: 'i' } }
      ];
    }

    if (req.query.page) {
      const { page, limit, skip } = parsePagination(req.query);
      const [unitAdmins, total] = await Promise.all([
        UnitAdmin.find(filter)
          .populate('abroadCountry', 'title').populate('abroadArea', 'title').populate('abroadUnit', 'title')
          .sort({ name: 1 }).skip(skip).limit(limit).lean(),
        UnitAdmin.countDocuments(filter)
      ]);
      return res.json({ success: true, data: { unitAdmins, pagination: buildPaginationMeta(total, page, limit) } });
    }

    const unitAdmins = await UnitAdmin.find(filter)
      .populate('abroadCountry', 'title')
      .populate('abroadArea', 'title')
      .populate('abroadUnit', 'title')
      .sort({ name: 1 })
      .lean();

    res.json({ success: true, data: { unitAdmins } });
  } catch (error) {
    console.error('Get abroad unit admins error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Assign a unit admin (rukn) to an abroad unit
// @route   POST /api/ihthisabi/admin/abroad-unitadmins
// @access  Private (Admin only)
router.post('/abroad-unitadmins', async (req, res) => {
  try {
    const { abroadUnitId, ruknId, name, contactNo, emailId, password } = req.body;

    if (!abroadUnitId || !ruknId || !ruknId.trim() || !name || !name.trim()) {
      return res.status(400).json({ success: false, message: 'Abroad unit, Rukn ID and name are required' });
    }

    const abroadUnit = await AbroadUnit.findById(abroadUnitId).populate('areaId', 'title').populate('countryId', 'title');
    if (!abroadUnit) {
      return res.status(404).json({ success: false, message: 'Abroad unit not found' });
    }

    const existingRuknId = await UnitAdmin.findOne({ ruknId: ruknId.trim() });
    if (existingRuknId) {
      return res.status(409).json({ success: false, message: 'A unit admin with this Rukn ID already exists' });
    }

    const created = await UnitAdmin.create({
      unit: abroadUnit.title,
      district: abroadUnit.countryId?.title || '',
      area: abroadUnit.areaId?.title || '',
      ruknId: ruknId.trim(),
      name: name.trim(),
      contactNo: contactNo || '',
      emailId: emailId || '',
      password: password && password.trim() ? password.trim() : 'unitadmin123',
      isActive: true,
      isAbroad: true,
      abroadCountry: abroadUnit.countryId?._id || abroadUnit.countryId,
      abroadArea: abroadUnit.areaId?._id || abroadUnit.areaId,
      abroadUnit: abroadUnit._id
    });

    const populated = await UnitAdmin.findById(created._id)
      .populate('abroadCountry', 'title')
      .populate('abroadArea', 'title')
      .populate('abroadUnit', 'title');

    res.status(201).json({ success: true, data: { unitAdmin: populated } });
  } catch (error) {
    console.error('Create abroad unit admin error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Update an abroad unit admin's details
// @route   PUT /api/ihthisabi/admin/abroad-unitadmins/:id
// @access  Private (Admin only)
router.put('/abroad-unitadmins/:id', async (req, res) => {
  try {
    const { name, contactNo, emailId, password, isActive } = req.body;

    const unitAdmin = await UnitAdmin.findOne({ _id: req.params.id, isAbroad: true });
    if (!unitAdmin) {
      return res.status(404).json({ success: false, message: 'Abroad unit admin not found' });
    }

    if (name && name.trim()) unitAdmin.name = name.trim();
    if (contactNo !== undefined) unitAdmin.contactNo = contactNo;
    if (emailId !== undefined) unitAdmin.emailId = emailId;
    if (typeof isActive === 'boolean') unitAdmin.isActive = isActive;
    if (password && password.trim()) unitAdmin.password = password.trim();

    await unitAdmin.save();

    const updated = await UnitAdmin.findById(unitAdmin._id)
      .populate('abroadCountry', 'title')
      .populate('abroadArea', 'title')
      .populate('abroadUnit', 'title');

    res.json({ success: true, data: { unitAdmin: updated } });
  } catch (error) {
    console.error('Update abroad unit admin error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Remove an abroad unit admin assignment
// @route   DELETE /api/ihthisabi/admin/abroad-unitadmins/:id
// @access  Private (Admin only)
router.delete('/abroad-unitadmins/:id', async (req, res) => {
  try {
    const unitAdmin = await UnitAdmin.findOneAndDelete({ _id: req.params.id, isAbroad: true });
    if (!unitAdmin) {
      return res.status(404).json({ success: false, message: 'Abroad unit admin not found' });
    }
    res.json({ success: true, message: 'Abroad unit admin removed successfully' });
  } catch (error) {
    console.error('Delete abroad unit admin error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// ==================== UPDATE USER (isAbroad + abroadCountry) ====================

// @desc    Update user fields (isAbroad, abroadCountry, isActive, memberCategory)
// @route   PUT /api/ihthisabi/admin/users/:id
// @access  Private (Admin only)
router.put('/users/:id', async (req, res) => {
  try {
    const { isAbroad, abroadCountry, abroadArea, abroadUnit, isActive, memberCategory } = req.body;

    const user = await User.findById(req.params.id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    if (user.role === 'admin') {
      return res.status(403).json({ success: false, message: 'Cannot modify admin user' });
    }
    if (memberCategory !== undefined && !isValidCategoryInput(memberCategory)) {
      return res.status(400).json({ success: false, message: 'Category must be Aged, Patient or empty' });
    }

    if (typeof isAbroad === 'boolean') user.isAbroad = isAbroad;
    if (!user.isAbroad) {
      user.abroadCountry = null;
      user.abroadArea = null;
      user.abroadUnit = null;
    } else {
      if (abroadCountry !== undefined) user.abroadCountry = abroadCountry || null;
      if (abroadArea !== undefined) user.abroadArea = abroadArea || null;
      if (abroadUnit !== undefined) user.abroadUnit = abroadUnit || null;
    }
    if (typeof isActive === 'boolean') user.isActive = isActive;
    if (memberCategory !== undefined) applyMemberCategory(user, memberCategory, 'Admin');

    await user.save();

    const updatedUser = await User.findById(req.params.id)
      .select('-password')
      .populate('abroadCountry', 'title')
      .populate('abroadArea', 'title')
      .populate('abroadUnit', 'title');

    res.json({ success: true, data: { user: updatedUser } });
  } catch (error) {
    console.error('Update user error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// ==================== ABROAD SUBMISSIONS ====================

// @desc    List submissions from isAbroad=true users, grouped/filterable by country
// @route   GET /api/ihthisabi/admin/abroad-submissions
// @access  Private (Admin only)
router.get('/abroad-submissions', async (req, res) => {
  try {
    const { country, area, unit, status, quarter, year } = req.query;
    // Paginated when `page` is sent (list view); full list otherwise (the grouped
    // country/area/unit tree view needs every matching submission at once, so it
    // bypasses parsePagination's MAX_LIMIT clamp rather than being capped like a
    // normal page request).
    const isPaginated = Boolean(req.query.page);
    const { page: pageNum, limit: limitNum } = isPaginated
      ? parsePagination(req.query)
      : { page: 1, limit: 2000 };

    // Build user filter
    const userFilter = { isAbroad: true };
    if (country) userFilter.abroadCountry = country;
    if (area) userFilter.abroadArea = area;
    if (unit) userFilter.abroadUnit = unit;

    // Get abroad users with their country/area/unit info
    const abroadUsers = await User.find(userFilter)
      .select('_id name ruknId unit district area abroadCountry abroadArea abroadUnit')
      .populate('abroadCountry', 'title')
      .populate('abroadArea', 'title')
      .populate('abroadUnit', 'title')
      .lean();

    if (abroadUsers.length === 0) {
      return res.json({
        success: true,
        data: {
          submissions: [],
          countries: [],
          pagination: buildPaginationMeta(0, pageNum, limitNum)
        }
      });
    }

    const abroadUserIds = abroadUsers.map(u => u._id);
    const userMap = {};
    abroadUsers.forEach(u => { userMap[String(u._id)] = u; });

    // Build submission filter
    const submissionFilter = { userId: { $in: abroadUserIds } };
    if (status) submissionFilter.status = status;
    if (quarter) submissionFilter['submissionPeriod.quarter'] = parseInt(quarter, 10);
    if (year) submissionFilter['submissionPeriod.year'] = parseInt(year, 10);

    const total = await Submission.countDocuments(submissionFilter);
    const submissions = await Submission.find(submissionFilter)
      .select('_id userId ruknName ruknId submissionPeriod status adminReply createdAt unit district area')
      .sort({ createdAt: -1 })
      .skip((pageNum - 1) * limitNum)
      .limit(limitNum)
      .lean();

    // Attach country/area/unit info and user info to each submission
    const enriched = submissions.map(sub => {
      const user = userMap[String(sub.userId)] || {};
      return {
        ...sub,
        abroadCountry: user.abroadCountry || null,
        abroadArea: user.abroadArea || null,
        abroadUnit: user.abroadUnit || null,
        ruknName: sub.ruknName || user.name || '',
        ruknId: sub.ruknId || user.ruknId || '',
        unit: sub.unit || user.unit || '',
        district: sub.district || user.district || '',
        area: sub.area || user.area || ''
      };
    });

    // Build countries summary (for sidebar/tabs)
    const allAbroadUsers = await User.find({ isAbroad: true })
      .select('abroadCountry abroadArea abroadUnit')
      .populate('abroadCountry', 'title')
      .populate('abroadArea', 'title')
      .populate('abroadUnit', 'title')
      .lean();
    const countrySummary = {};
    allAbroadUsers.forEach(u => {
      if (u.abroadCountry) {
        const key = String(u.abroadCountry._id);
        if (!countrySummary[key]) {
          countrySummary[key] = { _id: u.abroadCountry._id, title: u.abroadCountry.title, memberCount: 0 };
        }
        countrySummary[key].memberCount++;
      }
    });

    res.json({
      success: true,
      data: {
        submissions: enriched,
        countries: Object.values(countrySummary).sort((a, b) => a.title.localeCompare(b.title)),
        pagination: buildPaginationMeta(total, pageNum, limitNum)
      }
    });
  } catch (error) {
    console.error('Get abroad submissions error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    List abroad members (users with isAbroad=true)
// @route   GET /api/ihthisabi/admin/abroad-members
// @access  Private (Admin only)
router.get('/abroad-members', async (req, res) => {
  try {
    const { country, area, unit } = req.query;
    const filter = { isAbroad: true };
    if (country) filter.abroadCountry = country;
    if (area) filter.abroadArea = area;
    if (unit) filter.abroadUnit = unit;

    if (req.query.page) {
      const { page, limit, skip } = parsePagination(req.query);
      const [members, total] = await Promise.all([
        User.find(filter)
          .select('-password')
          .populate('abroadCountry', 'title').populate('abroadArea', 'title').populate('abroadUnit', 'title')
          .sort({ name: 1 }).skip(skip).limit(limit).lean(),
        User.countDocuments(filter)
      ]);
      return res.json({ success: true, data: { members, pagination: buildPaginationMeta(total, page, limit) } });
    }

    const members = await User.find(filter)
      .select('-password')
      .populate('abroadCountry', 'title')
      .populate('abroadArea', 'title')
      .populate('abroadUnit', 'title')
      .sort({ name: 1 })
      .lean();

    res.json({ success: true, data: { members } });
  } catch (error) {
    console.error('Get abroad members error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// ==================== DYNAMIC USER MANAGEMENT (Super Admin Only) ====================

// Helper: super admin guard
const requireSuperAdmin = (req, res, next) => {
  if (!req.user?.isAdmin) {
    return res.status(403).json({ success: false, message: 'Only super admin can perform this action' });
  }
  next();
};

// @desc    Create a new rukn user manually
// @route   POST /api/ihthisabi/admin/users
// @access  Private (Super Admin only)
router.post('/users', requireSuperAdmin, async (req, res) => {
  try {
    const { ruknId, name, gender, district, area, unit, contactNo, emailId, country, isAbroad, abroadCountry, abroadArea, abroadUnit, isActive } = req.body;

    if (!ruknId || !name) {
      return res.status(400).json({ success: false, message: 'ruknId and name are required' });
    }
    const isAbroadBool = isAbroad === true || isAbroad === 'true';
    if (!isAbroadBool && !unit) {
      return res.status(400).json({ success: false, message: 'unit is required for non-abroad members' });
    }

    const existing = await User.findOne({ ruknId: ruknId.trim() });
    if (existing) {
      return res.status(409).json({ success: false, message: 'A user with this Rukn ID already exists' });
    }

    const userData = {
      role: 'rukn',
      ruknId: ruknId.trim(),
      name: name.trim(),
      gender: gender || 'Male',
      district: district?.trim() || '',
      area: area?.trim() || '',
      unit: isAbroadBool ? (unit?.trim() || '-') : unit.trim(),
      contactNo: contactNo?.trim() || '',
      emailId: emailId?.trim() || '',
      country: country?.trim() || '',
      isAbroad: isAbroadBool,
      abroadCountry: isAbroadBool ? (abroadCountry || null) : null,
      abroadArea: isAbroadBool ? (abroadArea || null) : null,
      abroadUnit: isAbroadBool ? (abroadUnit || null) : null,
      isActive: isActive !== false && isActive !== 'false'
    };

    const user = await User.create(userData);
    const created = await User.findById(user._id)
      .select('-password')
      .populate('abroadCountry', 'title')
      .populate('abroadArea', 'title')
      .populate('abroadUnit', 'title');

    res.status(201).json({ success: true, message: 'User created successfully', data: { user: created } });
  } catch (error) {
    console.error('Create user error:', error);
    if (error.code === 11000) {
      return res.status(409).json({ success: false, message: 'A user with this Rukn ID already exists' });
    }
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Full profile update for a user
// @route   PUT /api/ihthisabi/admin/users/:id/profile
// @access  Private (Super Admin only)
router.put('/users/:id/profile', requireSuperAdmin, async (req, res) => {
  try {
    const { ruknId, name, gender, district, area, unit, contactNo, emailId, country, isAbroad, abroadCountry, abroadArea, abroadUnit, isActive, memberCategory } = req.body;

    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    if (user.role === 'admin') return res.status(403).json({ success: false, message: 'Cannot modify admin user' });
    if (memberCategory !== undefined && !isValidCategoryInput(memberCategory)) {
      return res.status(400).json({ success: false, message: 'Category must be Aged, Patient or empty' });
    }

    // Check ruknId uniqueness if changed
    if (ruknId && ruknId.trim() !== user.ruknId) {
      const duplicate = await User.findOne({ ruknId: ruknId.trim(), _id: { $ne: user._id } });
      if (duplicate) return res.status(409).json({ success: false, message: 'Rukn ID is already in use by another user' });
      user.ruknId = ruknId.trim();
    }

    if (name !== undefined) user.name = name.trim();
    if (gender !== undefined) user.gender = gender;
    if (district !== undefined) user.district = district.trim();
    if (area !== undefined) user.area = area.trim();
    if (unit !== undefined) user.unit = unit.trim();
    if (contactNo !== undefined) user.contactNo = contactNo.trim();
    if (emailId !== undefined) user.emailId = emailId.trim();
    if (country !== undefined) user.country = country.trim();
    if (typeof isAbroad === 'boolean') user.isAbroad = isAbroad;
    if (!user.isAbroad) {
      user.abroadCountry = null;
      user.abroadArea = null;
      user.abroadUnit = null;
    } else {
      if (abroadCountry !== undefined) user.abroadCountry = abroadCountry || null;
      if (abroadArea !== undefined) user.abroadArea = abroadArea || null;
      if (abroadUnit !== undefined) user.abroadUnit = abroadUnit || null;
    }
    if (typeof isActive === 'boolean') user.isActive = isActive;
    if (memberCategory !== undefined) applyMemberCategory(user, memberCategory, 'Admin');

    await user.save();
    const updated = await User.findById(user._id)
      .select('-password')
      .populate('abroadCountry', 'title')
      .populate('abroadArea', 'title')
      .populate('abroadUnit', 'title');
    res.json({ success: true, message: 'User updated successfully', data: { user: updated } });
  } catch (error) {
    console.error('Update user profile error:', error);
    if (error.code === 11000) return res.status(409).json({ success: false, message: 'Rukn ID is already in use' });
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Transfer user to a different unit / area / district, or mark as abroad
// @route   PUT /api/ihthisabi/admin/users/:id/transfer
// @access  Private (Super Admin only)
router.put('/users/:id/transfer', requireSuperAdmin, async (req, res) => {
  try {
    const { district, area, unit, isAbroad, abroadCountry, abroadArea, abroadUnit } = req.body;

    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    if (user.role === 'admin') return res.status(403).json({ success: false, message: 'Cannot transfer admin user' });

    const previousLocation = {
      district: user.district, area: user.area, unit: user.unit,
      isAbroad: user.isAbroad, abroadCountry: user.abroadCountry,
      abroadArea: user.abroadArea, abroadUnit: user.abroadUnit
    };

    if (typeof isAbroad === 'boolean' && isAbroad) {
      // Transfer to abroad
      user.isAbroad = true;
      user.abroadCountry = abroadCountry || null;
      user.abroadArea = abroadArea || null;
      user.abroadUnit = abroadUnit || null;
    } else if (typeof isAbroad === 'boolean' && !isAbroad) {
      // Clear abroad status; apply new location
      user.isAbroad = false;
      user.abroadCountry = null;
      user.abroadArea = null;
      user.abroadUnit = null;
      if (!unit) return res.status(400).json({ success: false, message: 'Target unit is required when not marking as abroad' });
      if (district !== undefined) user.district = district.trim();
      if (area !== undefined) user.area = area.trim();
      user.unit = unit.trim();
    } else {
      // No abroad flag provided — treat as a pure location transfer
      if (!unit) return res.status(400).json({ success: false, message: 'Target unit is required' });
      if (district !== undefined) user.district = district.trim();
      if (area !== undefined) user.area = area.trim();
      user.unit = unit.trim();
    }

    await user.save();
    const updated = await User.findById(user._id)
      .select('-password')
      .populate('abroadCountry', 'title')
      .populate('abroadArea', 'title')
      .populate('abroadUnit', 'title');

    const destination = user.isAbroad
      ? `Abroad (${updated.abroadCountry?.title || 'Unknown'})`
      : `${user.district} / ${user.area} / ${user.unit}`;

    res.json({
      success: true,
      message: `User transferred to ${destination}`,
      data: { user: updated, previousLocation }
    });
  } catch (error) {
    console.error('Transfer user error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Get members of a specific unit (for unit admin assignment)
// @route   GET /api/ihthisabi/admin/units/:unitName/members
// @access  Private (Admin only)
router.get('/units/:unitName/members', async (req, res) => {
  try {
    const unitName = decodeURIComponent(req.params.unitName);
    const { district, area } = req.query;
    // Unit names repeat across districts/areas — scope to the parent path when given
    const query = { unit: unitName, role: 'rukn', isActive: true };
    if (district) query.district = district;
    if (area) query.area = area;
    const members = await User.find(query)
      .select('ruknId name contactNo emailId district area unit isActive')
      .sort({ name: 1 })
      .lean();

    res.json({ success: true, data: { members, unit: unitName } });
  } catch (error) {
    console.error('Get unit members error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Create unit admin manually (super admin only)
// @route   POST /api/ihthisabi/admin/unitadmins
// @access  Private (Super Admin only)
router.post('/unitadmins', requireSuperAdmin, async (req, res) => {
  try {
    const { ruknId, name, unit, district, area, contactNo, emailId, password } = req.body;

    if (!ruknId || !name || !unit) {
      return res.status(400).json({ success: false, message: 'ruknId, name, and unit are required' });
    }
    if (!password || password.length < 6) {
      return res.status(400).json({ success: false, message: 'Password must be at least 6 characters' });
    }

    const existing = await UnitAdmin.findOne({ ruknId: ruknId.trim() });
    if (existing) return res.status(409).json({ success: false, message: 'A unit admin with this Rukn ID already exists' });

    const unitAdmin = await UnitAdmin.create({
      ruknId: ruknId.trim(),
      name: name.trim(),
      unit: unit.trim(),
      district: district?.trim() || '',
      area: area?.trim() || '',
      contactNo: contactNo?.trim() || '',
      emailId: emailId?.trim() || '',
      password,
      isActive: true
    });

    const created = await UnitAdmin.findById(unitAdmin._id).select('-password');
    res.status(201).json({ success: true, message: 'Unit admin created successfully', data: { unitAdmin: created } });
  } catch (error) {
    console.error('Create unit admin error:', error);
    if (error.code === 11000) return res.status(409).json({ success: false, message: 'Rukn ID is already in use' });
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Assign an existing member as unit admin (replaces current unit admin if any)
// @route   POST /api/ihthisabi/admin/unitadmins/assign-from-member
// @access  Private (Super Admin only)
router.post('/unitadmins/assign-from-member', requireSuperAdmin, async (req, res) => {
  try {
    const { userId, deactivatePrevious } = req.body;

    if (!userId) {
      return res.status(400).json({ success: false, message: 'userId is required' });
    }

    const member = await User.findById(userId);
    if (!member) return res.status(404).json({ success: false, message: 'Member not found' });
    if (member.role === 'admin') return res.status(400).json({ success: false, message: 'Cannot assign admin user as unit admin' });

    // Optionally deactivate existing unit admin for this unit
    if (deactivatePrevious) {
      // Only this exact unit — same-named units in other districts/areas keep their admins
      await UnitAdmin.updateMany(
        {
          unit: member.unit,
          district: member.district || { $in: [null, ''] },
          area: member.area || { $in: [null, ''] }
        },
        { isActive: false }
      );
    }

    // Use the member's ruknId as their password
    const password = member.ruknId;

    // Upsert: update if ruknId exists, else create
    let unitAdmin = await UnitAdmin.findOne({ ruknId: member.ruknId });
    if (unitAdmin) {
      unitAdmin.name = member.name;
      unitAdmin.unit = member.unit;
      unitAdmin.district = member.district || '';
      unitAdmin.area = member.area || '';
      unitAdmin.contactNo = member.contactNo || '';
      unitAdmin.emailId = member.emailId || '';
      unitAdmin.password = password; // will be hashed by pre-save
      unitAdmin.isActive = true;
      await unitAdmin.save();
    } else {
      unitAdmin = await UnitAdmin.create({
        ruknId: member.ruknId,
        name: member.name,
        unit: member.unit,
        district: member.district || '',
        area: member.area || '',
        contactNo: member.contactNo || '',
        emailId: member.emailId || '',
        password,
        isActive: true
      });
    }

    const result = await UnitAdmin.findById(unitAdmin._id).select('-password');
    res.json({ success: true, message: `${member.name} has been assigned as unit admin for ${member.unit}`, data: { unitAdmin: result } });
  } catch (error) {
    console.error('Assign unit admin error:', error);
    if (error.code === 11000) return res.status(409).json({ success: false, message: 'Rukn ID is already in use' });
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Full update for a unit admin
// @route   PUT /api/ihthisabi/admin/unitadmins/:id/profile
// @access  Private (Super Admin only)
router.put('/unitadmins/:id/profile', requireSuperAdmin, async (req, res) => {
  try {
    const { ruknId, name, unit, district, area, contactNo, emailId, isActive, password } = req.body;

    const unitAdmin = await UnitAdmin.findById(req.params.id);
    if (!unitAdmin) return res.status(404).json({ success: false, message: 'Unit admin not found' });

    // Check ruknId uniqueness if changed
    if (ruknId && ruknId.trim() !== unitAdmin.ruknId) {
      const duplicate = await UnitAdmin.findOne({ ruknId: ruknId.trim(), _id: { $ne: unitAdmin._id } });
      if (duplicate) return res.status(409).json({ success: false, message: 'Rukn ID is already in use' });
      unitAdmin.ruknId = ruknId.trim();
    }

    if (name !== undefined) unitAdmin.name = name.trim();
    if (unit !== undefined) unitAdmin.unit = unit.trim();
    if (district !== undefined) unitAdmin.district = district.trim();
    if (area !== undefined) unitAdmin.area = area.trim();
    if (contactNo !== undefined) unitAdmin.contactNo = contactNo.trim();
    if (emailId !== undefined) unitAdmin.emailId = emailId.trim();
    if (typeof isActive === 'boolean') unitAdmin.isActive = isActive;
    if (password && password.length >= 6) unitAdmin.password = password;

    await unitAdmin.save();
    const updated = await UnitAdmin.findById(unitAdmin._id).select('-password');
    res.json({ success: true, message: 'Unit admin updated successfully', data: { unitAdmin: updated } });
  } catch (error) {
    console.error('Update unit admin profile error:', error);
    if (error.code === 11000) return res.status(409).json({ success: false, message: 'Rukn ID is already in use' });
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Delete a single unit admin
// @route   DELETE /api/ihthisabi/admin/unitadmins/:id
// @access  Private (Super Admin only)
router.delete('/unitadmins/:id', requireSuperAdmin, async (req, res) => {
  try {
    const unitAdmin = await UnitAdmin.findByIdAndDelete(req.params.id);
    if (!unitAdmin) return res.status(404).json({ success: false, message: 'Unit admin not found' });

    res.json({ success: true, message: 'Unit admin deleted successfully' });
  } catch (error) {
    console.error('Delete unit admin error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// ==================== DISTRICT ADMIN MANAGEMENT ====================

// @desc    Get all district admins
// @route   GET /api/ihthisabi/admin/district-admins
// @access  Private (Admin only)
router.get('/district-admins', async (req, res) => {
  try {
    const { page = 1, limit = 10, district, search } = req.query;
    const query = {};

    if (district) {
      query.district = { $regex: district, $options: 'i' };
    }
    if (search) {
      query.$or = [
        { name: { $regex: search, $options: 'i' } },
        { ruknId: { $regex: search, $options: 'i' } },
        { emailId: { $regex: search, $options: 'i' } }
      ];
    }

    const districtAdmins = await DistrictAdmin.find(query)
      .select('-password')
      .sort({ createdAt: -1 })
      .limit(limit * 1)
      .skip((page - 1) * limit);

    const total = await DistrictAdmin.countDocuments(query);

    res.json({
      success: true,
      data: {
        districtAdmins,
        pagination: buildPaginationMeta(total, parseInt(page), parseInt(limit))
      }
    });
  } catch (error) {
    console.error('Get district admins error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Get all districts that have a district admin assigned
// @route   GET /api/ihthisabi/admin/district-admins/districts
// @access  Private (Admin only)
router.get('/district-admins/districts', async (req, res) => {
  try {
    const districts = await DistrictAdmin.distinct('district');
    res.json({ success: true, data: { districts: districts.sort() } });
  } catch (error) {
    console.error('Get district admin districts error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Get single district admin by ID
// @route   GET /api/ihthisabi/admin/district-admins/:id
// @access  Private (Admin only)
router.get('/district-admins/:id', async (req, res) => {
  try {
    const districtAdmin = await DistrictAdmin.findById(req.params.id).select('-password');
    if (!districtAdmin) {
      return res.status(404).json({ success: false, message: 'District admin not found' });
    }
    res.json({ success: true, data: { districtAdmin } });
  } catch (error) {
    console.error('Get district admin error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Create district admin manually (super admin only)
// @route   POST /api/ihthisabi/admin/district-admins
// @access  Private (Super Admin only)
router.post('/district-admins', requireSuperAdmin, async (req, res) => {
  try {
    const { ruknId, name, district, contactNo, emailId, password } = req.body;

    if (!ruknId || !name || !district) {
      return res.status(400).json({ success: false, message: 'ruknId, name, and district are required' });
    }
    if (!password || password.length < 6) {
      return res.status(400).json({ success: false, message: 'Password must be at least 6 characters' });
    }

    const existing = await DistrictAdmin.findOne({ ruknId: ruknId.trim() });
    if (existing) return res.status(409).json({ success: false, message: 'A district admin with this Rukn ID already exists' });

    const districtAdmin = await DistrictAdmin.create({
      ruknId: ruknId.trim(),
      name: name.trim(),
      district: district.trim(),
      contactNo: contactNo?.trim() || '',
      emailId: emailId?.trim() || '',
      password,
      isActive: true
    });

    const created = await DistrictAdmin.findById(districtAdmin._id).select('-password');
    res.status(201).json({ success: true, message: 'District admin created successfully', data: { districtAdmin: created } });
  } catch (error) {
    console.error('Create district admin error:', error);
    if (error.code === 11000) return res.status(409).json({ success: false, message: 'Rukn ID is already in use' });
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Full update for a district admin
// @route   PUT /api/ihthisabi/admin/district-admins/:id/profile
// @access  Private (Super Admin only)
router.put('/district-admins/:id/profile', requireSuperAdmin, async (req, res) => {
  try {
    const { ruknId, name, district, contactNo, emailId, isActive, password } = req.body;

    const districtAdmin = await DistrictAdmin.findById(req.params.id);
    if (!districtAdmin) return res.status(404).json({ success: false, message: 'District admin not found' });

    if (ruknId && ruknId.trim() !== districtAdmin.ruknId) {
      const duplicate = await DistrictAdmin.findOne({ ruknId: ruknId.trim(), _id: { $ne: districtAdmin._id } });
      if (duplicate) return res.status(409).json({ success: false, message: 'Rukn ID is already in use' });
      districtAdmin.ruknId = ruknId.trim();
    }

    if (name !== undefined) districtAdmin.name = name.trim();
    if (district !== undefined) districtAdmin.district = district.trim();
    if (contactNo !== undefined) districtAdmin.contactNo = contactNo.trim();
    if (emailId !== undefined) districtAdmin.emailId = emailId.trim();
    if (typeof isActive === 'boolean') districtAdmin.isActive = isActive;
    if (password && password.length >= 6) districtAdmin.password = password;

    await districtAdmin.save();
    const updated = await DistrictAdmin.findById(districtAdmin._id).select('-password');
    res.json({ success: true, message: 'District admin updated successfully', data: { districtAdmin: updated } });
  } catch (error) {
    console.error('Update district admin profile error:', error);
    if (error.code === 11000) return res.status(409).json({ success: false, message: 'Rukn ID is already in use' });
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Delete a single district admin
// @route   DELETE /api/ihthisabi/admin/district-admins/:id
// @access  Private (Super Admin only)
router.delete('/district-admins/:id', requireSuperAdmin, async (req, res) => {
  try {
    const districtAdmin = await DistrictAdmin.findByIdAndDelete(req.params.id);
    if (!districtAdmin) return res.status(404).json({ success: false, message: 'District admin not found' });

    res.json({ success: true, message: 'District admin deleted successfully' });
  } catch (error) {
    console.error('Delete district admin error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// ==================== MEKHALA NAZIM MANAGEMENT ====================

// @desc    Get all mekhala nazims
// @route   GET /api/ihthisabi/admin/mekhala-nazims
// @access  Private (Admin only)
router.get('/mekhala-nazims', async (req, res) => {
  try {
    const { page = 1, limit = 10, search } = req.query;
    const query = {};

    if (search) {
      query.$or = [
        { name: { $regex: search, $options: 'i' } },
        { ruknId: { $regex: search, $options: 'i' } },
        { emailId: { $regex: search, $options: 'i' } }
      ];
    }

    const nazims = await MekhalaNazim.find(query)
      .populate('mekhala', 'name districts')
      .sort({ createdAt: -1 })
      .limit(limit * 1)
      .skip((page - 1) * limit);

    const total = await MekhalaNazim.countDocuments(query);

    res.json({
      success: true,
      data: {
        mekhalaNazims: nazims,
        pagination: buildPaginationMeta(total, parseInt(page), parseInt(limit))
      }
    });
  } catch (error) {
    console.error('Get mekhala nazims error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Mekhalas that do not have a nazim yet (for the create form)
// @route   GET /api/ihthisabi/admin/mekhala-nazims/available-mekhalas
// @access  Private (Admin only)
router.get('/mekhala-nazims/available-mekhalas', async (req, res) => {
  try {
    const { includeId } = req.query;

    const [mekhalas, taken] = await Promise.all([
      Mekhala.find({}).select('name districts').sort({ name: 1 }).lean(),
      MekhalaNazim.find({}).select('mekhala').lean()
    ]);

    const takenIds = new Set(taken.map((n) => String(n.mekhala)));
    const data = mekhalas.filter(
      (m) => !takenIds.has(String(m._id)) || String(m._id) === String(includeId)
    );

    res.json({ success: true, data: { mekhalas: data } });
  } catch (error) {
    console.error('Get available mekhalas error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Get single mekhala nazim by ID
// @route   GET /api/ihthisabi/admin/mekhala-nazims/:id
// @access  Private (Admin only)
router.get('/mekhala-nazims/:id', async (req, res) => {
  try {
    const nazim = await MekhalaNazim.findById(req.params.id)
      .populate('mekhala', 'name districts');
    if (!nazim) {
      return res.status(404).json({ success: false, message: 'Mekhala nazim not found' });
    }
    res.json({ success: true, data: { mekhalaNazim: nazim } });
  } catch (error) {
    console.error('Get mekhala nazim error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Create mekhala nazim
// @route   POST /api/ihthisabi/admin/mekhala-nazims
// @access  Private (Super Admin only)
router.post('/mekhala-nazims', requireSuperAdmin, async (req, res) => {
  try {
    const { ruknId, name, mekhala, contactNo, emailId } = req.body;

    if (!ruknId || !name || !mekhala) {
      return res.status(400).json({ success: false, message: 'ruknId, name, and mekhala are required' });
    }

    const mekhalaDoc = await Mekhala.findById(mekhala);
    if (!mekhalaDoc) return res.status(404).json({ success: false, message: 'Mekhala not found' });

    // A nazim is always promoted from an existing member, never created fresh.
    const member = await User.findOne({ ruknId: ruknId.trim(), role: 'rukn' }).select('_id').lean();
    if (!member) {
      return res.status(400).json({
        success: false,
        message: `No member found with Rukn ID ${ruknId.trim()}. A mekhala nazim must be an existing member.`
      });
    }

    const existingId = await MekhalaNazim.findOne({ ruknId: ruknId.trim() });
    if (existingId) {
      return res.status(409).json({ success: false, message: 'A mekhala nazim with this Rukn ID already exists' });
    }

    const existingMekhala = await MekhalaNazim.findOne({ mekhala });
    if (existingMekhala) {
      return res.status(409).json({ success: false, message: `"${mekhalaDoc.name}" already has a nazim assigned` });
    }

    const nazim = await MekhalaNazim.create({
      ruknId: ruknId.trim(),
      name: name.trim(),
      mekhala,
      contactNo: contactNo?.trim() || '',
      emailId: emailId?.trim() || '',
      isActive: true
    });

    const created = await MekhalaNazim.findById(nazim._id).populate('mekhala', 'name districts');
    res.status(201).json({ success: true, message: 'Mekhala nazim created successfully', data: { mekhalaNazim: created } });
  } catch (error) {
    console.error('Create mekhala nazim error:', error);
    if (error.code === 11000) {
      return res.status(409).json({ success: false, message: 'Rukn ID or mekhala is already in use' });
    }
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Full update for a mekhala nazim
// @route   PUT /api/ihthisabi/admin/mekhala-nazims/:id/profile
// @access  Private (Super Admin only)
router.put('/mekhala-nazims/:id/profile', requireSuperAdmin, async (req, res) => {
  try {
    const { ruknId, name, mekhala, contactNo, emailId, isActive } = req.body;

    const nazim = await MekhalaNazim.findById(req.params.id);
    if (!nazim) return res.status(404).json({ success: false, message: 'Mekhala nazim not found' });

    if (ruknId && ruknId.trim() !== nazim.ruknId) {
      const member = await User.findOne({ ruknId: ruknId.trim(), role: 'rukn' }).select('_id').lean();
      if (!member) {
        return res.status(400).json({
          success: false,
          message: `No member found with Rukn ID ${ruknId.trim()}. A mekhala nazim must be an existing member.`
        });
      }

      const duplicate = await MekhalaNazim.findOne({ ruknId: ruknId.trim(), _id: { $ne: nazim._id } });
      if (duplicate) return res.status(409).json({ success: false, message: 'Rukn ID is already in use' });
      nazim.ruknId = ruknId.trim();
    }

    if (mekhala && String(mekhala) !== String(nazim.mekhala)) {
      const mekhalaDoc = await Mekhala.findById(mekhala);
      if (!mekhalaDoc) return res.status(404).json({ success: false, message: 'Mekhala not found' });

      const duplicate = await MekhalaNazim.findOne({ mekhala, _id: { $ne: nazim._id } });
      if (duplicate) return res.status(409).json({ success: false, message: `"${mekhalaDoc.name}" already has a nazim assigned` });
      nazim.mekhala = mekhala;
    }

    if (name !== undefined) nazim.name = name.trim();
    if (contactNo !== undefined) nazim.contactNo = contactNo.trim();
    if (emailId !== undefined) nazim.emailId = emailId.trim();
    if (typeof isActive === 'boolean') nazim.isActive = isActive;

    await nazim.save();
    const updated = await MekhalaNazim.findById(nazim._id).populate('mekhala', 'name districts');
    res.json({ success: true, message: 'Mekhala nazim updated successfully', data: { mekhalaNazim: updated } });
  } catch (error) {
    console.error('Update mekhala nazim error:', error);
    if (error.code === 11000) {
      return res.status(409).json({ success: false, message: 'Rukn ID or mekhala is already in use' });
    }
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Delete a mekhala nazim
// @route   DELETE /api/ihthisabi/admin/mekhala-nazims/:id
// @access  Private (Super Admin only)
router.delete('/mekhala-nazims/:id', requireSuperAdmin, async (req, res) => {
  try {
    const nazim = await MekhalaNazim.findByIdAndDelete(req.params.id);
    if (!nazim) return res.status(404).json({ success: false, message: 'Mekhala nazim not found' });

    res.json({ success: true, message: 'Mekhala nazim deleted successfully' });
  } catch (error) {
    console.error('Delete mekhala nazim error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// ── Reply templates (one per quarter) ──────────────────────────────────────

const REPLY_STATUS_VALUES = ['reported', 'form', 'alternative', 'pending', 'all'];
const REPLY_OPS_BY_KIND = {
  choice: ['in', 'notIn', 'answered', 'blank'],
  multi: ['in', 'notIn', 'answered', 'blank'],
  number: ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'between', 'answered', 'blank'],
  text: ['answered', 'blank', 'contains']
};
const MAX_REPLY_SECTIONS = 100;
const MAX_REPLY_TEXT = 10000;

// Same mapping as questionKind() in the frontend template engine.
const replyQuestionKind = (question, subFieldId) => {
  switch (question.type) {
    case 'radio':
    case 'dropdown':
      return 'choice';
    case 'checkbox':
      return 'multi';
    case 'number':
    case 'star':
      return 'number';
    case 'text':
    case 'textarea':
      return 'text';
    case 'group': {
      const sub = (question.subFields || []).find(s => s.fieldId === subFieldId);
      if (!sub) return null;
      return sub.type === 'text' ? 'text' : 'number';
    }
    default:
      return null;
  }
};

// Validates the paragraphs sent by the template editor against the quarter's
// form. Returns { sections } or { error } naming the paragraph at fault.
const sanitizeReplySections = (input, form) => {
  if (!Array.isArray(input) || input.length === 0) {
    return { error: 'Add at least one paragraph to the template' };
  }
  if (input.length > MAX_REPLY_SECTIONS) {
    return { error: `A template can have at most ${MAX_REPLY_SECTIONS} paragraphs` };
  }
  const questions = new Map((form?.questions || []).map(q => [q.questionId, q]));
  const str = v => (typeof v === 'string' ? v : '');
  const num = v => (v === '' || v === null || v === undefined ? null : Number(v));

  const sections = [];
  for (let i = 0; i < input.length; i += 1) {
    const s = input[i] || {};
    const where = `Paragraph ${i + 1}`;
    const text = str(s.text);
    if (text.length > MAX_REPLY_TEXT || str(s.emptyText).length > MAX_REPLY_TEXT) {
      return { error: `${where} is too long` };
    }

    if (s.kind === 'text') {
      if (!text.trim()) return { error: `${where} is empty. Write some text or remove it.` };
      sections.push({ id: str(s.id) || undefined, kind: 'text', text });
      continue;
    }
    if (s.kind !== 'members') return { error: `${where} has an unknown type` };
    if (!text.trim()) return { error: `${where}: write the sentence that lists the members` };

    const conditionInput = Array.isArray(s.conditions) ? s.conditions : [];
    if (conditionInput.length === 0) return { error: `${where}: choose which members to list` };
    if (conditionInput.length > 10) return { error: `${where}: use at most 10 conditions` };

    const conditions = [];
    for (const c of conditionInput) {
      if (c && c.type === 'status' && REPLY_STATUS_VALUES.includes(c.status)) {
        conditions.push({ type: 'status', status: c.status });
        continue;
      }
      if (!c || c.type !== 'question') return { error: `${where}: choose which members to list` };
      const question = questions.get(c.questionId);
      if (!question) {
        return { error: `${where} uses a question that is not in this quarter's form. Pick the question again.` };
      }
      const kind = replyQuestionKind(question, c.subFieldId);
      if (!kind) return { error: `${where}: choose which part of "${question.text}" to check` };
      if (!REPLY_OPS_BY_KIND[kind].includes(c.op)) {
        return { error: `${where}: choose a condition for "${question.text}"` };
      }

      const condition = { type: 'question', questionId: c.questionId, op: c.op };
      if (question.type === 'group') condition.subFieldId = c.subFieldId;
      if (c.op === 'in' || c.op === 'notIn') {
        const allowed = new Set(question.options.map(o => o.value));
        const values = (Array.isArray(c.values) ? c.values : []).filter(v => typeof v === 'string' && allowed.has(v));
        if (values.length === 0) return { error: `${where}: pick at least one answer for "${question.text}"` };
        condition.values = [...new Set(values)];
      } else if (c.op === 'contains') {
        const word = str(Array.isArray(c.values) ? c.values[0] : '').trim();
        if (!word) return { error: `${where}: type the word to look for in "${question.text}"` };
        condition.values = [word.slice(0, 200)];
      } else if (kind === 'number' && c.op !== 'answered' && c.op !== 'blank') {
        const value = num(c.value);
        if (value === null || !Number.isFinite(value)) {
          return { error: `${where}: enter a number for "${question.text}"` };
        }
        condition.value = value;
        if (c.op === 'between') {
          const value2 = num(c.value2);
          if (value2 === null || !Number.isFinite(value2)) {
            return { error: `${where}: enter both numbers for "${question.text}"` };
          }
          condition.value2 = value2;
        }
      }
      conditions.push(condition);
    }

    const limit = num(s.limit);
    sections.push({
      id: str(s.id) || undefined,
      kind: 'members',
      text,
      match: s.match === 'any' ? 'any' : 'all',
      conditions,
      emptyMode: s.emptyMode === 'text' ? 'text' : 'skip',
      emptyText: str(s.emptyText),
      listStyle: ['comma', 'lines', 'numbered'].includes(s.listStyle) ? s.listStyle : 'comma',
      showValue: s.showValue === true,
      limit: Number.isInteger(limit) && limit > 0 ? limit : null
    });
  }
  return { sections };
};

// @desc    One quarter's reply template, with that quarter's form questions,
//          the other saved templates (to copy from) and the units to preview with
// @route   GET /api/ihthisabi/admin/reply-template?year=&quarter=
// @access  Private (Admin only)
router.get('/reply-template', async (req, res) => {
  try {
    const period = parseReplyPeriod(req.query);
    if (!period) {
      return res.status(400).json({ success: false, message: 'Year and quarter are required' });
    }
    const periodMatch = replyPeriodMatch(period);

    const [template, form, submissionCount, saved, legacy, units, busiestUnits] = await Promise.all([
      ReplyTemplate.findOne({ year: period.year, quarter: period.quarter }).lean(),
      loadReplyForm(period.year, period.quarter),
      Submission.countDocuments(periodMatch),
      ReplyTemplate.find({ year: { $ne: null }, 'sections.0': { $exists: true } })
        .select('year quarter updatedAt')
        .sort({ year: -1, quarter: -1 })
        .lean(),
      ReplyTemplate.findOne({ year: null, 'blocks.0': { $exists: true } }).select('blocks').lean(),
      UnitAdmin.find({}).select('unit district area -_id').sort({ district: 1, area: 1, unit: 1 }).lean(),
      Submission.aggregate([
        { $match: periodMatch },
        { $group: { _id: '$unit', n: { $sum: 1 } } },
        { $sort: { n: -1 } },
        { $limit: 10 }
      ])
    ]);

    // Preview with the unit that sent the most reports, so the editor shows
    // real answers straight away.
    const unitNames = new Set(units.map(u => u.unit));
    const sampleUnit = (busiestUnits.find(u => unitNames.has(u._id)) || {})._id || units[0]?.unit || '';

    res.json({
      success: true,
      data: {
        year: period.year,
        quarter: period.quarter,
        template: template && template.sections && template.sections.length
          ? { sections: template.sections, updatedAt: template.updatedAt }
          : null,
        form,
        submissionCount,
        savedTemplates: saved
          .filter(t => !(t.year === period.year && t.quarter === period.quarter))
          .map(t => ({ year: t.year, quarter: t.quarter, updatedAt: t.updatedAt })),
        legacyBlocks: legacy ? legacy.blocks : null,
        units: units.map(u => ({ unit: u.unit, district: u.district || '', area: u.area || '' })),
        sampleUnit
      }
    });
  } catch (error) {
    console.error('Get reply template error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Save one quarter's reply template. Body: { year, quarter, sections }
// @route   PUT /api/ihthisabi/admin/reply-template
// @access  Private (Admin only)
router.put('/reply-template', async (req, res) => {
  try {
    const period = parseReplyPeriod(req.body || {});
    if (!period) {
      return res.status(400).json({ success: false, message: 'Year and quarter are required' });
    }
    const form = await loadReplyForm(period.year, period.quarter);
    const { sections, error } = sanitizeReplySections(req.body.sections, form);
    if (error) {
      return res.status(400).json({ success: false, message: error });
    }

    const template = await ReplyTemplate.findOneAndUpdate(
      { year: period.year, quarter: period.quarter },
      { $set: { sections, updatedBy: String(req.user.userId || req.user._id || ''), updatedAt: new Date() } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();

    res.json({
      success: true,
      data: { template: { sections: template.sections, updatedAt: template.updatedAt } }
    });
  } catch (error) {
    console.error('Save reply template error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// ==================== ARCHIVE QUARTER MANAGEMENT (Super Admin Only) ====================

// @desc    List all archived quarters
// @route   GET /api/ihthisabi/admin/archive-quarters
// @access  Private (Super Admin only)
router.get('/archive-quarters', requireSuperAdmin, async (req, res) => {
  try {
    const { page, limit, skip } = parsePagination(req.query);
    const [archivedQuarters, total] = await Promise.all([
      ArchivedQuarter.find({}).sort({ year: -1, quarter: -1 }).skip(skip).limit(limit).lean(),
      ArchivedQuarter.countDocuments({})
    ]);

    res.json({
      success: true,
      data: archivedQuarters,
      pagination: buildPaginationMeta(total, page, limit)
    });
  } catch (error) {
    console.error('List archived quarters error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Archive a quarter (hide from unit admins and users)
// @route   POST /api/ihthisabi/admin/archive-quarters
// @access  Private (Super Admin only)
router.post('/archive-quarters', requireSuperAdmin, async (req, res) => {
  try {
    const { quarter, year } = req.body;
    const quarterNum = parseInt(quarter, 10);
    const yearNum = parseInt(year, 10);

    if (!quarterNum || quarterNum < 1 || quarterNum > 4) {
      return res.status(400).json({ success: false, message: 'Invalid quarter. Must be 1, 2, 3, or 4.' });
    }
    if (!yearNum || yearNum < 2020 || yearNum > 2100) {
      return res.status(400).json({ success: false, message: 'Invalid year.' });
    }

    const existing = await ArchivedQuarter.findOne({ quarter: quarterNum, year: yearNum });
    if (existing) {
      return res.status(409).json({ success: false, message: `Q${quarterNum} ${yearNum} is already archived.` });
    }

    const archived = await ArchivedQuarter.create({
      quarter: quarterNum,
      year: yearNum,
      archivedBy: req.user?.email || req.user?.username || 'admin',
      archivedAt: new Date()
    });

    res.status(201).json({ success: true, message: `Q${quarterNum} ${yearNum} archived successfully.`, data: archived });
  } catch (error) {
    console.error('Archive quarter error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Unarchive a quarter (restore visibility)
// @route   DELETE /api/ihthisabi/admin/archive-quarters/:id
// @access  Private (Super Admin only)
router.delete('/archive-quarters/:id', requireSuperAdmin, async (req, res) => {
  try {
    const archived = await ArchivedQuarter.findByIdAndDelete(req.params.id);
    if (!archived) {
      return res.status(404).json({ success: false, message: 'Archived quarter not found.' });
    }
    res.json({ success: true, message: `Q${archived.quarter} ${archived.year} unarchived successfully.` });
  } catch (error) {
    console.error('Unarchive quarter error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

// @desc    Get rukn users who have NOT submitted for a specific quarter/year
// @route   GET /api/ihthisabi/admin/non-submitted
// @access  Private (Admin only)
router.get('/non-submitted', async (req, res) => {
  try {
    const { quarter, year, district, area, unit, search } = req.query;

    if (!quarter || !year) {
      return res.status(400).json({ success: false, message: 'Quarter and year are required' });
    }

    const quarterNum = parseInt(quarter, 10);
    const yearNum = parseInt(year, 10);

    if (isNaN(quarterNum) || quarterNum < 1 || quarterNum > 4) {
      return res.status(400).json({ success: false, message: 'Invalid quarter (1–4 required)' });
    }
    if (isNaN(yearNum) || yearNum < 2000 || yearNum > 2100) {
      return res.status(400).json({ success: false, message: 'Invalid year' });
    }

    // Build user filter — only active rukn, exclude abroad members
    const userFilter = { role: 'rukn', isAbroad: { $ne: true } };
    if (district && district !== 'all') userFilter.district = district;
    if (area && area !== 'all') userFilter.area = area;
    if (unit && unit !== 'all') userFilter.unit = unit;
    if (search && search.trim()) {
      const searchRegex = { $regex: escapeRegexSubmissions(search.trim()), $options: 'i' };
      userFilter.$or = [{ name: searchRegex }, { ruknId: searchRegex }];
    }

    // Fetch all rukn users matching location filter
    const allRukns = await User.find(userFilter)
      .select('_id name ruknId district area unit')
      .lean();

    if (allRukns.length === 0) {
      const { page: emptyPage, limit: emptyLimit } = parsePagination(req.query);
      return res.json({
        success: true,
        data: {
          nonSubmitted: [],
          total: 0,
          totalRukns: 0,
          period: { quarter: quarterNum, year: yearNum },
          periodDisplay: `Q${quarterNum} ${yearNum}`,
          pagination: buildPaginationMeta(0, emptyPage, emptyLimit)
        }
      });
    }

    // Find everyone who submitted for this quarter/year. Legacy docs may lack
    // submissionPeriod.quarter (the list view derives it from month), so match
    // the month range as a fallback — otherwise their owners leak into "pending".
    const monthStart = (quarterNum - 1) * 3 + 1;
    const periodMatch = {
      'submissionPeriod.year': yearNum,
      $or: [
        { 'submissionPeriod.quarter': quarterNum },
        {
          'submissionPeriod.quarter': { $in: [null] },
          'submissionPeriod.month': { $gte: monthStart, $lte: monthStart + 2 }
        }
      ]
    };
    // Alternative submissions (aged/sick) block a regular submission for the same
    // quarter, so those members are counted as submitted — not pending forever.
    const [submissions, altSubmissions] = await Promise.all([
      Submission.find(periodMatch).select('userId ruknId').lean(),
      AlternativeSubmit.find(periodMatch).select('userId ruknId').lean()
    ]);
    const allPeriodDocs = [...submissions, ...altSubmissions];

    const submittedUserIds = new Set(allPeriodDocs.map(s => String(s.userId)));
    // ruknId is the cross-role owner key (a member may submit while logged in as
    // Unit Admin, or their User record may have been re-imported with a new _id).
    const submittedRuknIds = new Set(
      allPeriodDocs.map(s => s.ruknId && String(s.ruknId).trim()).filter(Boolean)
    );

    // Legacy submissions without a stored ruknId: unit admins submit with
    // userId = UnitAdmin._id (not User._id) — cross-reference by ruknId so their
    // corresponding User records are not listed as non-submitted.
    const docsWithoutRuknId = allPeriodDocs.filter(s => !s.ruknId);
    if (docsWithoutRuknId.length > 0) {
      const submittedUnitAdmins = await UnitAdmin.find(
        { _id: { $in: docsWithoutRuknId.map(s => s.userId) } }
      ).select('ruknId').lean();
      submittedUnitAdmins.forEach(ua => {
        if (ua.ruknId) submittedRuknIds.add(String(ua.ruknId).trim());
      });
    }

    // Members who have not submitted
    const nonSubmitted = allRukns
      .filter(u =>
        !submittedUserIds.has(String(u._id)) &&
        !(u.ruknId && submittedRuknIds.has(String(u.ruknId).trim()))
      )
      .map(u => ({
        id: u._id,
        name: u.name || 'Unknown',
        ruknId: u.ruknId || null,
        district: u.district || '',
        area: u.area || '',
        unit: u.unit || ''
      }));

    // The non-submitted set is a set-difference of two full collections, so it must be
    // computed in full before it can be paginated — slice the computed result below.
    const { page, limit, skip } = parsePagination(req.query);
    const total = nonSubmitted.length;
    const pagedNonSubmitted = nonSubmitted.slice(skip, skip + limit);

    res.json({
      success: true,
      data: {
        nonSubmitted: pagedNonSubmitted,
        total,
        totalRukns: allRukns.length,
        period: { quarter: quarterNum, year: yearNum },
        periodDisplay: `Q${quarterNum} ${yearNum}`,
        pagination: buildPaginationMeta(total, page, limit)
      }
    });
  } catch (error) {
    console.error('Non-submitted fetch error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
});

module.exports = router;