/**
 * Members Application — notification fan-out.
 *
 * In-app notifications go to whoever holds the target role inside the
 * application's scope; WhatsApp goes to the applicant on a final decision.
 * Both are best-effort: a notification failure must never roll back a stage
 * transition that already succeeded.
 */

const Notification = require('../../models/members/Notification');
const MemberAdmin = require('../../models/members/MemberAdmin');
const Role = require('../../models/members/Role');
const { sendWhatsAppMessage } = require('../whatsapp');
const { SCOPE_FIELD_BY_TYPE } = require('./scopeFilter');

/**
 * Notify every holder of `roleKey` whose posting covers `scope`.
 * Falls back to a role-addressed notification when no account matches, so the
 * message is still visible to whoever is later assigned that posting.
 */
async function notifyRole({ roleKey, scope, title, body, applicationId }) {
  try {
    if (!roleKey) return;

    const role = await Role.findOne({ key: roleKey, isActive: true }).lean();
    if (!role) return;

    const query = { role: role._id, isActive: true };
    if (role.scopeType !== 'state') {
      const value = scope?.[role.scopeType];
      if (!value) return;
      query[`scope.${role.scopeType}`] = value;
    }

    const recipients = await MemberAdmin.find(query).select('_id').lean();

    if (!recipients.length) {
      await Notification.create({ recipientRoleKey: roleKey, scope, title, body, applicationId });
      return;
    }

    await Notification.insertMany(recipients.map(r => ({
      recipientAdminId: r._id,
      recipientRoleKey: roleKey,
      scope,
      title,
      body,
      applicationId
    })));
  } catch (error) {
    console.error('Members notifyRole error:', error);
  }
}

/** Notify one specific account. */
async function notifyAccount({ adminId, scope, title, body, applicationId }) {
  try {
    if (!adminId) return;
    await Notification.create({ recipientAdminId: adminId, scope, title, body, applicationId });
  } catch (error) {
    console.error('Members notifyAccount error:', error);
  }
}

/**
 * WhatsApp the applicant about a final decision.
 * sendWhatsAppMessage never throws — it returns { success: false } on failure.
 */
async function notifyApplicantDecision(application, outcome, note) {
  if (!application?.applicantMobile) return { success: false, error: 'no mobile number' };

  const formLabel = application.formType === 'rukn' ? 'Rukn' : 'Karkun';
  const heading = outcome === 'approved'
    ? `*${formLabel} Application Approved*`
    : outcome === 'rejected'
      ? `*${formLabel} Application Rejected*`
      : `*${formLabel} Application On Hold*`;

  const lines = [heading, '', `Applicant: ${application.applicantName || 'Applicant'}`];
  if (application.memberId) lines.push(`${formLabel} ID: ${application.memberId}`);
  if (note) lines.push('', note);

  return sendWhatsAppMessage(application.applicantMobile, lines.join('\n'));
}

/**
 * WhatsApp a Karkun applicant the General Secretary's acceptance letter.
 * Sent only when the Karkun ID is assigned, the last stage of an approved
 * Karkun application. Same DXING account as every other message.
 */
async function notifyKarkunAccepted(application) {
  if (!application?.applicantMobile) return { success: false, error: 'no mobile number' };

  const greeting = ['പ്രിയ', application.applicantName].filter(Boolean).join(' ');
  const message = [
    `${greeting}, السلام علیکم ورحمةالله وبركاته`,
    'ക്ഷേമമായിരിക്കട്ടെ.',
    'ജമാഅത്തെ ഇസ്‌ലാമി ഹിന്ദ് കാര്‍കുന്‍ ആകാന്‍ സന്നദ്ധത പ്രകടിപ്പിച്ചുകൊണ്ട് താങ്കള്‍ നല്‍കിയ അപേക്ഷ ഹല്‍ഖാ അമീര്‍ അംഗീകരിച്ചിരിക്കുന്നു. പ്രസ്ഥാന കുടുംബത്തിലേക്ക് താങ്കളെ സ്വാഗതം ചെയ്യുന്നു.',
    'ജമാഅത്തെ ഇസ്‌ലാമി ഹിന്ദ് ഭരണഘടനയിലെ ആദര്‍ശം, ലക്ഷ്യം, പ്രവര്‍ത്തനമാര്‍ഗ്ഗം എന്നിവ വിശദാംശങ്ങള്‍ സഹിതം താങ്കള്‍ മനസ്സിലാക്കിയിരിക്കുമല്ലോ.',
    'ദീനീ, പ്രസ്ഥാന മാര്‍ഗ്ഗത്തിലുള്ള എതിര്‍പ്പുകളും പ്രയാസങ്ങളും സ്ഥൈര്യത്തോടെയും ക്ഷമയോടെയും നേരിടാനുള്ള കഴിവും യോഗ്യതയും അല്ലാഹു താങ്കള്‍ക്ക് പ്രദാനം ചെയ്യട്ടെ. പ്രസ്ഥാനം ഉദ്ദേശിക്കുന്ന രൂപത്തില്‍ മഹത്തായ ഈ ഉത്തരവാദിത്തം നിര്‍വ്വഹിച്ച് പാരത്രികമോക്ഷം പ്രാപിക്കുന്നവരില്‍ അവന്‍ നമ്മെ ഉള്‍പ്പെടുത്തട്ടെ',
    'പ്രാര്‍ത്ഥനയോടെ,',
    '',
    'ജനറൽ സെക്രട്ടറി',
    'ജമാഅത്തെ ഇസ്‌ലാമി ഹിന്ദ് കേരളം'
  ].join('\n');

  return sendWhatsAppMessage(application.applicantMobile, message);
}

module.exports = { notifyRole, notifyAccount, notifyApplicantDecision, notifyKarkunAccepted, SCOPE_FIELD_BY_TYPE };
