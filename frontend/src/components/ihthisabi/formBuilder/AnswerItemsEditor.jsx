import React from 'react'
import { DndContext, closestCenter } from '@dnd-kit/core'
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { CopyPlus, GripVertical, Plus, X } from 'lucide-react'
import { duplicateItem, editItem, makeOption, makeSubField } from '../../../utils/ihthisabi/quarterlyForm'
import { INPUT } from './Field'
import { HANDLE, useDragSensors, verticalOnly } from './sortable'

const KINDS = {
  option: { title: 'Options', noun: 'option', idField: 'value', idLabel: 'Saved value', make: makeOption },
  subField: { title: 'Sub-fields', noun: 'sub-field', idField: 'fieldId', idLabel: 'Field ID', make: makeSubField }
}

const ItemRow = ({ item, number, kind, locked, onChange, onDuplicate, onRemove }) => {
  const { noun, idField, idLabel } = KINDS[kind]
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: item._key, disabled: locked })
  const name = `${noun} ${number}`

  return (
    <li ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`relative flex items-center gap-1 rounded-xl border bg-white/95 p-1.5 ${isDragging ? 'z-10 border-primary shadow-lg' : 'border-gray-200'}`}>
      <button type="button" ref={setActivatorNodeRef} {...attributes} {...listeners} disabled={locked}
        title="Drag to reorder" aria-label={`Drag ${name} to reorder`} className={HANDLE}>
        <GripVertical className="h-4 w-4" />
      </button>

      <div className={`grid min-w-0 flex-1 grid-cols-2 gap-1.5 ${
        kind === 'subField' ? 'sm:grid-cols-[minmax(0,3fr)_minmax(0,3fr)_minmax(0,2fr)_7rem]' : 'sm:grid-cols-[minmax(0,3fr)_minmax(0,3fr)_minmax(0,2fr)]'
      }`}>
        <input type="text" value={item.label} onChange={(e) => onChange({ label: e.target.value })}
          aria-label={`Label of ${name}`} placeholder={`Label of ${name}`} className={`${INPUT} max-sm:col-span-2`} />
        <input type="text" value={item.labelMl || ''} onChange={(e) => onChange({ labelMl: e.target.value })}
          aria-label={`Malayalam label of ${name}`} placeholder="Malayalam" title="Shown to members instead of the label when filled" className={INPUT} />
        <input type="text" value={item[idField]} onChange={(e) => onChange({ [idField]: e.target.value })}
          aria-label={`${idLabel} of ${name}`} placeholder={idLabel} title={`${idLabel}: what the answer is stored under. Filled in from the label.`} className={INPUT} />
        {kind === 'subField' && (
          <select value={item.type} onChange={(e) => onChange({ type: e.target.value })} aria-label={`Type of ${name}`} className={`${INPUT} max-sm:col-span-2`}>
            <option value="number">Number</option>
            <option value="text">Text</option>
          </select>
        )}
      </div>

      <div className="flex shrink-0 flex-col sm:flex-row">
        <button type="button" onClick={onDuplicate} title={`Duplicate ${noun}`} aria-label={`Duplicate ${name}`}
          className="ih-icon-btn hover:bg-primary/10 hover:text-primary disabled:opacity-40">
          <CopyPlus className="h-4 w-4" />
        </button>
        <button type="button" onClick={onRemove} title={`Remove ${noun}`} aria-label={`Remove ${name}`}
          className="ih-icon-btn hover:bg-red-50 hover:text-red-600 disabled:opacity-40">
          <X className="h-4 w-4" />
        </button>
      </div>
    </li>
  )
}

/** The options of a choice question, or the sub-fields of a grouped one. */
const AnswerItemsEditor = ({ kind, items, locked, onChange }) => {
  const { title, noun, idField, make } = KINDS[kind]
  const sensors = useDragSensors()

  const handleDragEnd = ({ active, over }) => {
    if (!over || active.id === over.id) return
    const position = (key) => items.findIndex(item => item._key === key)
    onChange(arrayMove(items, position(active.id), position(over.id)))
  }

  return (
    <div>
      <p className="mb-1 text-sm font-medium text-gray-700">{title}</p>
      <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[verticalOnly]} onDragEnd={handleDragEnd}>
        <SortableContext items={items.map(item => item._key)} strategy={verticalListSortingStrategy}>
          <ul className="space-y-1.5">
            {items.map((item, i) => (
              <ItemRow key={item._key} item={item} number={i + 1} kind={kind} locked={locked}
                onChange={(patch) => onChange(editItem(items, i, patch, idField))}
                onDuplicate={() => onChange(duplicateItem(items, i, idField))}
                onRemove={() => onChange(items.filter((_, j) => j !== i))} />
            ))}
          </ul>
        </SortableContext>
      </DndContext>
      <button type="button" onClick={() => onChange([...items, make()])}
        className="mt-1.5 inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm font-medium text-primary hover:bg-primary/10 disabled:opacity-40">
        <Plus className="h-4 w-4" /> Add {noun}
      </button>
    </div>
  )
}

export default AnswerItemsEditor
