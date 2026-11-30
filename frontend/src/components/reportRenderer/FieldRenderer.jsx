import NumericInput from "../NumericInput";
import React from 'react';
import FileUploadField from './FileUploadField';
import RowColumnField from './RowColumnField';
import MasterDataSelect from './MasterDataSelect';
import { ACCEPTED_VALUE, confirmOptionText } from '../../utils/formFieldTypes';

// Input width tuned to the kind of value the field type actually holds,
// so a 4-digit count field doesn't stretch as wide as a free-text field.
const FIELD_WIDTH_CLASS = {
  number: 'w-24 sm:w-28',
  phone: 'w-40 sm:w-48',
  date: 'w-40 sm:w-48',
  time: 'w-32 sm:w-36',
  datetime: 'w-56 sm:w-64',
  email: 'w-full sm:w-80',
};

export default function FieldRenderer({
  field,
  value,
  onChange,
  disabled = false,
  controlId,
  labelledBy,
  ariaInvalid = false,
  ariaDescribedBy,
  // masterdata fields only: parent values chosen in the form (DynamicFormRenderer).
  masterScope,
}) {
  const inputBase =
    'border border-gray-300 rounded-lg px-3 py-2 text-base sm:text-sm outline-none focus:ring-2 focus:ring-blue-400 focus:border-blue-400 disabled:bg-gray-50 disabled:text-gray-500';
  const widthClass = (type) => FIELD_WIDTH_CLASS[type] || 'w-full';

  const handleChange = (val) => onChange(val);
  const controlA11y = {
    id: controlId,
    'aria-invalid': ariaInvalid || undefined,
    'aria-describedby': ariaDescribedBy,
  };

  switch (field.type) {
    case 'title':
      return (
        <div>
          <h3 className="mb-1 border-b pb-1 text-base font-bold leading-snug text-gray-800 sm:text-lg">
            {field.label}
          </h3>
          {field.helpText && <p className="text-xs text-gray-500">{field.helpText}</p>}
        </div>
      );

    // One step lighter than a section title: semibold instead of bold, no rule.
    case 'subtitle':
      return (
        <div>
          <h4 data-fr="subtitle" className="text-sm font-semibold leading-snug text-gray-700 sm:text-base">
            {field.label}
          </h4>
          {field.helpText && <p className="text-xs text-gray-500">{field.helpText}</p>}
        </div>
      );

    case 'note':
      return (
        <p data-fr="note" className="whitespace-pre-line text-sm font-normal leading-relaxed text-gray-700">
          {field.label}
        </p>
      );

    // Agree-to-terms tick box. Always required; stores ACCEPTED_VALUE when ticked.
    case 'accept':
      return (
        <label className="flex min-h-[44px] items-center gap-2 cursor-pointer">
          <input
            {...controlA11y}
            type="checkbox"
            aria-required="true"
            checked={value === ACCEPTED_VALUE}
            onChange={e => handleChange(e.target.checked ? ACCEPTED_VALUE : '')}
            disabled={disabled}
            className="rounded text-blue-600"
          />
          <span className="min-w-0 flex-1 break-words text-sm font-medium text-gray-800">
            {field.label}
            {!disabled && <span className="text-red-500 ml-0.5">*</span>}
          </span>
        </label>
      );

    // A question with one answer to tick. The question is the label above;
    // ticking stores the answer text. Any stored answer counts as ticked, so
    // renaming the option later doesn't untick earlier submissions.
    case 'confirm': {
      const option = confirmOptionText(field);
      return (
        <div role="group" aria-labelledby={labelledBy} aria-describedby={ariaDescribedBy} className="flex flex-wrap">
          <label className="flex min-h-[44px] items-center gap-2 cursor-pointer">
            <input
              id={controlId}
              type="checkbox"
              aria-required="true"
              aria-invalid={ariaInvalid || undefined}
              checked={Boolean(value)}
              onChange={e => handleChange(e.target.checked ? option : '')}
              disabled={disabled}
              className="rounded text-blue-600"
            />
            <span className="min-w-0 flex-1 break-words text-sm text-gray-700">{value || option}</span>
          </label>
        </div>
      );
    }

    case 'html':
      return (
        <div
          className="prose prose-sm max-w-none text-gray-700"
          dangerouslySetInnerHTML={{ __html: field.label || '' }}
        />
      );

    case 'textarea':
      return (
        <textarea
          {...controlA11y}
          rows={field.rows || 4}
          value={value || ''}
          onChange={e => handleChange(e.target.value)}
          placeholder={field.placeholder || ''}
          disabled={disabled}
          className={`${inputBase} w-full`}
        />
      );

    case 'select':
    case 'dropdown':
      return (
        <select
          {...controlA11y}
          value={value || ''}
          onChange={e => handleChange(e.target.value)}
          disabled={disabled}
          className={`${inputBase} w-full`}
        >
          <option value="">Select...</option>
          {(field.options || []).map((opt, i) => (
            <option key={i} value={opt}>{opt}</option>
          ))}
        </select>
      );

    case 'masterdata':
      return (
        <MasterDataSelect
          field={field}
          value={value}
          onChange={handleChange}
          disabled={disabled}
          controlA11y={controlA11y}
          className={`${inputBase} w-full`}
          scope={masterScope}
        />
      );

    case 'radio':
      return (
        <div role="radiogroup" aria-labelledby={labelledBy} aria-describedby={ariaDescribedBy} className="flex flex-wrap gap-x-4 gap-y-0">
          {(field.options || []).map((opt, i) => (
            <label key={i} className="flex min-h-[44px] items-center gap-2 cursor-pointer">
              <input
                type="radio"
                name={`field_${field.id}`}
                value={opt}
                checked={value === opt}
                onChange={() => handleChange(opt)}
                disabled={disabled}
                className="text-blue-600"
              />
              <span className="min-w-0 flex-1 break-words text-sm text-gray-700">{opt}</span>
            </label>
          ))}
        </div>
      );

    case 'checkbox': {
      const checked = Array.isArray(value) ? value : [];
      return (
        <div role="group" aria-labelledby={labelledBy} aria-describedby={ariaDescribedBy} className="space-y-2">
          {(field.options || []).map((opt, i) => (
            <label key={i} className="flex min-h-[44px] items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={checked.includes(opt)}
                onChange={e => {
                  const next = e.target.checked
                    ? [...checked, opt]
                    : checked.filter(v => v !== opt);
                  handleChange(next);
                }}
                disabled={disabled}
                className="rounded text-blue-600"
              />
              <span className="min-w-0 flex-1 break-words text-sm text-gray-700">{opt}</span>
            </label>
          ))}
        </div>
      );
    }

    case 'multiselect': {
      const selected = Array.isArray(value) ? value : [];
      return (
        <div role="group" aria-labelledby={labelledBy} aria-describedby={ariaDescribedBy} className="space-y-1">
          {(field.options || []).map((opt, i) => (
            <label key={i} className="flex min-h-[44px] items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={selected.includes(opt)}
                onChange={e => {
                  const next = e.target.checked
                    ? [...selected, opt]
                    : selected.filter(v => v !== opt);
                  handleChange(next);
                }}
                disabled={disabled}
                className="rounded text-blue-600"
              />
              <span className="min-w-0 flex-1 break-words text-sm text-gray-700">{opt}</span>
            </label>
          ))}
        </div>
      );
    }

    case 'yesno':
      return (
        <div role="radiogroup" aria-labelledby={labelledBy} aria-describedby={ariaDescribedBy} className="flex flex-wrap gap-x-4 gap-y-0">
          {['Yes', 'No'].map(opt => (
            <label key={opt} className="flex min-h-[44px] items-center gap-2 cursor-pointer">
              <input
                type="radio"
                name={`field_${field.id}`}
                value={opt}
                checked={value === opt}
                onChange={() => handleChange(opt)}
                disabled={disabled}
                className="text-blue-600"
              />
              <span className="min-w-0 flex-1 break-words text-sm text-gray-700">{opt}</span>
            </label>
          ))}
        </div>
      );

    case 'file':
      return <FileUploadField field={field} value={value} onChange={handleChange} inputId={controlId} ariaInvalid={ariaInvalid} ariaDescribedBy={ariaDescribedBy} disabled={disabled} />;

    case 'row':
      return (
        <div role="group" aria-labelledby={labelledBy} aria-describedby={ariaDescribedBy}>
          <RowColumnField
            field={field}
            value={value}
            onChange={handleChange}
            disabled={disabled}
          />
        </div>
      );

    case 'date':
    case 'time':
    case 'datetime': {
      const inputType = field.type === 'datetime' ? 'datetime-local' : field.type;
      return (
        <input
          {...controlA11y}
          type={inputType}
          value={value || ''}
          onChange={e => handleChange(e.target.value)}
          disabled={disabled}
          className={`${inputBase} ${widthClass(field.type)}`}
        />
      );
    }

    case 'number':
      return (
        <NumericInput
          {...controlA11y}
          type="number"
          value={value ?? ''}
          onChange={e => handleChange(e.target.value)}
          placeholder={field.placeholder || ''}
          min={field.validation?.min}
          max={field.validation?.max}
          disabled={disabled}
          className={`${inputBase} ${widthClass('number')}`}
        />
      );

    default:
      return (
        <input
          {...controlA11y}
          type={field.type === 'email' ? 'email' : field.type === 'phone' ? 'tel' : 'text'}
          inputMode={field.type === 'phone' ? 'tel' : field.type === 'email' ? 'email' : field.type === 'url' ? 'url' : undefined}
          value={value || ''}
          onChange={e => handleChange(e.target.value)}
          placeholder={field.placeholder || ''}
          disabled={disabled}
          className={`${inputBase} ${widthClass(field.type)}`}
        />
      );
  }
}
