// Where each portal reads Report Management submissions and opens them. The
// admin sees every report; district and unit admins see their own scope only
// (the backend enforces it), read-only.
export const REPORT_SCOPES = {
  admin: {
    api: '/ihthisabi/admin/report-submissions',
    list: '/ihthisabi/admin/dynamic-forms',
    submission: (id) => `/ihthisabi/admin/dynamic-forms/submissions/${id}`,
    // Location filters shown, top down
    levels: ['district', 'area', 'unit'],
    searchPlaceholder: 'Search unit, name or Rukn ID...'
  },
  districtAdmin: {
    api: '/districtadmin/report-submissions',
    reportsApi: '/districtadmin/reports',
    list: '/ihthisabi/districtadmin/reports',
    report: (id) => `/ihthisabi/districtadmin/reports/${id}`,
    submission: (id) => `/ihthisabi/districtadmin/reports/submissions/${id}`,
    levels: ['area', 'unit'],
    searchPlaceholder: 'Search unit, name or Rukn ID...'
  },
  unitAdmin: {
    api: '/unitadmin/report-submissions',
    reportsApi: '/unitadmin/reports',
    list: '/ihthisabi/unitadmin/member-reports',
    report: (id) => `/ihthisabi/unitadmin/member-reports/${id}`,
    submission: (id) => `/ihthisabi/unitadmin/member-reports/submissions/${id}`,
    levels: [],
    searchPlaceholder: 'Search name or Rukn ID...'
  }
}
