// Archive types the server unpacks (hosting_archive.go).
export const HOSTING_ARCHIVE_ACCEPT = '.zip,.7z,.rar,.tar,.tgz,.gz'

// Readable error for a failed hosting request: the server's own message, or – when the edge proxy
// answered with HTML (413 over ~100 MB, 5xx) – a sentence instead of "Network error".
export async function hostingErrorText(res: Response, fallback: string): Promise<string> {
  const raw = await res.text().catch(() => '')
  try {
    const parsed = JSON.parse(raw)
    if (parsed?.error || parsed?.message) return parsed.error || parsed.message
  } catch { /* not JSON */ }
  if (res.status === 413) return 'This upload is too large. Choose a smaller archive or fewer files.'
  if (res.status >= 500) return `The server had a problem (${res.status}). Please try again in a minute.`
  return `${fallback} (${res.status})`
}
