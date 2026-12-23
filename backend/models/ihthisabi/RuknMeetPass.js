const mongoose = require('mongoose');
const ihthisabiConnection = require('../../config/ihthisabiConnection');

// One Rukn Meet entry pass per member: the code printed in the badge's
// registration QR, the attendance the admin marked, and that member's single
// check-in and check-out. Keyed by RUKN ID (like ProfilePhoto), so a printed
// badge keeps working when the member list is re-imported, and generating
// badges again prints the same QR.
const ruknMeetPassSchema = new mongoose.Schema({
  ruknId: {
    type: String,
    required: true,
    unique: true,
    trim: true
  },
  // Random, so a QR cannot be made up from a RUKN ID.
  code: {
    type: String,
    required: true,
    unique: true
  },
  // Whether a badge has been generated. Marking attendance also creates the
  // pass, before any badge exists.
  hasBadge: { type: Boolean, default: false },
  // Marked by the admin; null is not marked. Checking in counts as present
  // whatever was marked (attendanceOf in routes/ihthisabi/ruknMeet.js).
  attendance: { type: String, enum: ['present', 'absent', 'leave', null], default: null },
  checkInAt: { type: Date, default: null },
  checkOutAt: { type: Date, default: null }
}, {
  timestamps: true
});

module.exports = ihthisabiConnection.model('RuknMeetPass', ruknMeetPassSchema);
