// Save a downloaded file under `filename`.
export const saveBlob = (blob, filename) => {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename.replace(/[\\/:*?"<>|]+/g, '')
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  // Large files are still being written when click() returns.
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}
