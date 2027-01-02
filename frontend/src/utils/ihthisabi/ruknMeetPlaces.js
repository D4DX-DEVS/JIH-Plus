// Walks the district > area > unit tree from GET /ihthisabi/rukn-meet/options.
export const PLACE_LEVELS = [
  { key: 'district', any: 'All districts', choose: 'Choose district' },
  { key: 'area', any: 'All areas', choose: 'Choose area' },
  { key: 'unit', any: 'All units', choose: 'Choose unit' },
]

// '-' stands for "no area" / "no unit", as it does in the member records.
export const placeValue = (node) => node.name || '-'

// Whether a member is in the chosen place; levels not chosen do not count.
// Different casings of a name are one place, as they are in the tree.
export const isInPlace = (member, value) => PLACE_LEVELS.every(({ key }) => (
  !value[key] || (member[key] || '-').toUpperCase() === value[key].toUpperCase()
))

// What can be chosen at `depth` (0 = district) given the levels above it.
export const placeChoices = (options, value, depth) => {
  let node = options
  for (let i = 0; i < depth; i += 1) {
    node = node?.children.find((child) => placeValue(child) === value[PLACE_LEVELS[i].key])
  }
  return node?.children || []
}

// The chosen place's { count, withoutPhoto }, or null until all `levels` are chosen.
export const selectedPlace = (options, value, levels) => {
  if (!options || levels === 0) return options
  return placeChoices(options, value, levels - 1)
    .find((child) => placeValue(child) === value[PLACE_LEVELS[levels - 1].key]) || null
}
