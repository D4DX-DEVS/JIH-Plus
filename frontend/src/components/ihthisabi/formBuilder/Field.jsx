import React from 'react'

export const INPUT = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:bg-gray-50 disabled:text-gray-500'

/** A labelled control; the label wraps it, so tapping either focuses the input. */
const Field = ({ label, className = '', children }) => (
  <label className={`block min-w-0 ${className}`}>
    <span className="mb-1 block text-sm font-medium text-gray-700">{label}</span>
    {children}
  </label>
)

export default Field
