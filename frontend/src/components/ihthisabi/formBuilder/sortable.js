import { KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core'
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable'

// Handles need `touch-none` so a finger on them drags instead of scrolling.
export const HANDLE = 'ih-icon-btn cursor-grab touch-none hover:bg-gray-100 hover:text-gray-700 active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-40'

export const verticalOnly = ({ transform }) => ({ ...transform, x: 0 })

export const useDragSensors = () => useSensors(
  useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
  useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
)
