const mongoose = require('mongoose');
const ihthisabiConnection = require('../../config/ihthisabiConnection');

// One profile photo per person, keyed by RUKN ID rather than by role account:
// a member who is also a unit admin (or district admin / mekhala nazim) holds
// several account documents under the same RUKN ID, and the photo must follow
// the person whichever role they are signed in as. The image lives on
// DigitalOcean Spaces; only its CDN URL is stored here.
const profilePhotoSchema = new mongoose.Schema({
  ruknId: {
    type: String,
    required: true,
    unique: true,
    trim: true
  },
  url: {
    type: String,
    required: true,
    trim: true
  },
  // Role the person was signed in as when they last uploaded (audit only).
  uploadedByRole: {
    type: String,
    trim: true
  }
}, {
  timestamps: true
});

module.exports = ihthisabiConnection.model('ProfilePhoto', profilePhotoSchema);
