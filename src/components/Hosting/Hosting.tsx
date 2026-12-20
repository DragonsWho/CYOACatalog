import { lazy, Suspense, useState, useEffect, useCallback } from 'react'
import {
  Box, Button, TextField, Typography, Card, CardContent,
  IconButton, Alert, LinearProgress, Stack, Link, Tooltip, Chip,
  Collapse, Divider, FormControlLabel, Checkbox, Menu, MenuItem
} from '@mui/material'
import CloudUploadIcon from '@mui/icons-material/CloudUpload'
import MoreHorizIcon from '@mui/icons-material/MoreHoriz'
import FolderOpenIcon from '@mui/icons-material/FolderOpen'
import RefreshIcon from '@mui/icons-material/Refresh'
import CheckCircleIcon from '@mui/icons-material/CheckCircle'
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown'
import KeyboardArrowUpIcon from '@mui/icons-material/KeyboardArrowUp'
import { pb, authedFetch } from '../../pocketbase/pocketbase'
import { useReloadHold } from '../../utils/appReload'

import { zipFiles } from '../CreatorTools/zip'
import { HOSTING_ARCHIVE_ACCEPT, hostingErrorText } from './hostingErrors'

interface VersionMeta {
  v: number
  uploaded_at: string
  size_bytes: number
  file_count: number
  note?: string
}

export interface HostedGame {
  id: string
  slug: string
  title: string
  description: string
  version: number
  size_bytes: number
  file_count: number
  status: string
  url: string
  created: string
  updated: string
  versions: VersionMeta[]
}

interface Limits {
  max_games: number
  max_upload_mb: number
  daily_limit_mb: number
  daily_used_mb: number
}

const DEFAULT_LIMITS: Limits = {
  max_games: 20,
  max_upload_mb: 200,
  daily_limit_mb: 500,
  daily_used_mb: 0,
}

const darkInputSx = {
  '& .MuiOutlinedInput-root': {
    bgcolor: 'rgba(0, 0, 0, 0.2)',
  }
}

// `embedded` = compact inset inside /add-next (no page title/outer padding), same logic. Standalone
// /hosting renders without the prop.
const HostedFiles = lazy(() => import('./HostedFiles'))

export default function Hosting({ embedded = false, gamesOnly, onHost, onCreateCard, onOptimize, onEditor }: {
  embedded?: boolean; gamesOnly?: boolean; onHost?: () => void; onCreateCard?: (game: HostedGame) => void; onOptimize?: () => void; onEditor?: () => void;
}) {
  const [actions, setActions] = useState<{anchor:HTMLElement;game:HostedGame} | null>(null)
  const [dragging,setDragging] = useState(false)
  const [managing, setManaging] = useState<HostedGame | null>(null)
  const [fetchError, setFetchError] = useState('')
  const [games, setGames] = useState<HostedGame[]>([])
  const [loading, setLoading] = useState(false)
  // loading covers all mutations (upload, new version, rollback, version switch): none may be
  // interrupted by reload — hold the tab.
  useReloadHold('hosting-op', loading)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const [title, setTitle] = useState('')
  const [slug, setSlug] = useState('')
  const [description, setDescription] = useState('')
  const [file, setFile] = useState<File | null>(null)
  
  const [isHomepage, setIsHomepage] = useState(false)

  const [hostingSlug, setHostingSlug] = useState('')
  const [homepage, setHomepage] = useState('')
  const [limits, setLimits] = useState<Limits>(DEFAULT_LIMITS)
  const [expandedVersions, setExpandedVersions] = useState<Set<string>>(new Set())
  const [expandedNotes, setExpandedNotes] = useState<Set<string>>(new Set())

  const fetchGames = useCallback(async () => {
    try {
      const res = await authedFetch('/api/hosting/my-games')
      if (res.ok) {
        const data = await res.json()
        setFetchError('')
        setGames(data.games || [])
        setHostingSlug(data.hosting_slug || '')
        setHomepage(data.homepage || '')
        if (data.limits) setLimits(data.limits)
      } else {
        setFetchError(await hostingErrorText(res, 'Hosting is unavailable'))
      }
    } catch {
      setFetchError('Could not reach hosting. Please try again.')
    }
  }, [])

  useEffect(() => {
    if (pb.authStore.isValid) fetchGames()

    const unsub = pb.authStore.onChange(() => {
      if (pb.authStore.isValid) fetchGames()
      else {
        setManaging(null)
        setGames([])
        setHostingSlug('')
        setHomepage('')
        setLimits(DEFAULT_LIMITS)
      }
    })

    return unsub
  }, [fetchGames])

  // The slug is always derived from the title.
  const handleTitleChange = (val: string) => {
    setTitle(val)
    setSlug(titleToSlug(val))
  }

  const titleToSlug = (t: string) =>
    t.toLowerCase()
      .replace(/[^a-z0-9\s-]/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .slice(0, 60)

  const archiveLimit = Math.min(95, limits.max_upload_mb)
  const chooseArchive = (archive?: File) => {
    if (!archive) return
    setError('')
    setFile(null)
    if (!HOSTING_ARCHIVE_ACCEPT.split(',').some(ext=>archive.name.toLowerCase().endsWith(ext))) {
      setError('Choose a ZIP, 7z, RAR or tar archive. To upload a folder, click Choose folder.')
      return
    }
    if (archive.size > archiveLimit * 1048576) {
      setError(`This archive exceeds ${archiveLimit} MB. Optimize your images or choose another archive.`)
      return
    }
    setFile(archive)
  }

  const chooseFolder = async (input: HTMLInputElement) => {
    const files = Array.from(input.files || [])
    input.value = ''
    if (!files.length) return
    setFile(null)
    setError('')
    setLoading(true)
    try {
      const entries = files.map(blob => ({ name: blob.webkitRelativePath.split('/').slice(1).join('/'), blob }))
      if (!entries.some(f => f.name === 'index.html')) throw new Error('Select the game folder containing index.html.')
      if (entries.length > 10000 || files.reduce((n, f) => n + f.size, 0) > archiveLimit * 1048576) {
        throw new Error(`Choose up to 10,000 files and ${archiveLimit} MB, or select a compressed archive.`)
      }
      const zip = await zipFiles(entries)
      setFile(new File([zip], files[0].webkitRelativePath.split('/')[0] + '.zip', { type: 'application/zip' }))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!file) return
    if (file.size > archiveLimit * 1048576) {
      setError(`Choose a smaller archive (up to ${archiveLimit} MB).`)
      return
    }
    
    const finalSlug = isHomepage ? '_home' : slug
    if (!finalSlug) {
      setError('Title must contain at least some English letters or numbers to generate a valid link.')
      return
    }

    setLoading(true)
    setError('')
    setSuccess('')

    const form = new FormData()
    form.append('title', title)
    form.append('slug', finalSlug)
    form.append('description', description)
    form.append('archive', file)

    try {
      const res = await authedFetch('/api/hosting/upload', {
        method: 'POST',
        body: form,
      })
      // Check status before parsing: on 413/5xx Cloudflare returns HTML, res.json() threw and the
      // user saw "Network error" instead of the real cause.
      if (!res.ok) {
        setError(await hostingErrorText(res, 'Upload failed'))
        return
      }
      const data = await res.json()
      if (res.ok) {
        setSuccess(`Uploaded! ${data.url}`)
        setTitle('')
        setSlug('')
        setDescription('')
        setFile(null)
        setIsHomepage(false)
        fetchGames()
      } else {
        setError(data.error || 'Upload failed')
      }
    } catch {
      setError('Network error')
    } finally {
      setLoading(false)
    }
  }

  const handleUpdate = async (game: HostedGame) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = HOSTING_ARCHIVE_ACCEPT
    input.onchange = async () => {
      const zipFile = input.files?.[0]
      if (!zipFile) return
      if (zipFile.size > archiveLimit * 1048576) {
        setError(`Choose a smaller archive (up to ${archiveLimit} MB).`)
        return
      }

      const note = prompt(
        `Upload a new version of "${game.title}"\n\nVersion note (optional):`,
        ''
      )
      if (note === null) return

      setLoading(true)
      setError('')
      setSuccess('')

      const form = new FormData()
      form.append('archive', zipFile)
      if (note.trim()) form.append('version_note', note.trim())

      try {
        const res = await authedFetch(`/api/hosting/update/${game.id}`, {
          method: 'POST',
          body: form,
        })
        if (!res.ok) {
          setError(await hostingErrorText(res, 'Update failed'))
          return
        }
        const data = await res.json()
        setSuccess(`"${game.title}" updated to v${data.version}`)
        fetchGames()
      } catch {
        setError('Network error')
      } finally {
        setLoading(false)
      }
    }
    input.click()
  }

  const handleHide = async (game: HostedGame) => {
    if (!confirm(`Hide "${game.title}"? It will go offline, but files are saved and can be restored anytime.`)) return
    
    try {
      const res = await authedFetch(`/api/hosting/games/${game.id}`, {
        method: 'DELETE',
      })
      if (res.ok) {
        fetchGames()
        setSuccess('Game hidden')
      } else {
        // Non-ok used to fail silently: the game stayed as is without explanation.
        setError('Failed to hide game')
      }
    } catch {
      setError('Failed to hide game')
    }
  }

  const handleRestore = async (game: HostedGame) => {
    setLoading(true)
    setError('')
    try {
      const res = await authedFetch(`/api/hosting/restore/${game.id}`, {
        method: 'POST',
      })
      const data = await res.json()
      if (res.ok) {
        fetchGames()
        setSuccess(`"${game.title}" is back online!`)
      } else {
        setError(data.error || 'Restore failed')
      }
    } catch {
      setError('Network error')
    } finally {
      setLoading(false)
    }
  }

  const handleSwitchVersion = async (game: HostedGame, targetVersion: number) => {
    if (targetVersion === game.version) return
    if (!confirm(
      `Switch "${game.title}" to v${targetVersion}?\n\nAll visitors will see version ${targetVersion}.`
    )) return

    setLoading(true)
    setError('')
    try {
      const res = await authedFetch(`/api/hosting/version/${game.id}`, {
        method: 'POST',
        body: JSON.stringify({ version: targetVersion }),
      })
      const data = await res.json()
      if (res.ok) {
        fetchGames()
        setSuccess(`"${game.title}" switched to v${targetVersion}`)
      } else {
        setError(data.error || 'Switch failed')
      }
    } catch {
      setError('Network error')
    } finally {
      setLoading(false)
    }
  }

  const toggleVersions = (gameId: string) => {
    setExpandedVersions(prev => {
      const next = new Set(prev)
      if (next.has(gameId)) next.delete(gameId)
      else next.add(gameId)
      return next
    })
  }

  const toggleNote = (key: string) => {
    setExpandedNotes(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const formatSize = (bytes: number) => {
    if (!bytes) return '0 B'
    if (bytes < 1024) return bytes + ' B'
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB'
    return (bytes / 1024 / 1024).toFixed(1) + ' MB'
  }

  const formatDatetime = (iso: string) => {
    if (!iso) return ''
    const d = new Date(iso)
    return d.toLocaleString('en-US', {
      month: 'short', day: 'numeric', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    })
  }

  const truncateNote = (note: string, max: number) => {
    if (note.length <= max) return note
    return note.slice(0, max) + '…'
  }

  const activeCount = games.filter(g => g.status === 'active').length
  const dailyPercent = limits.daily_limit_mb > 0
    ? Math.min(100, (limits.daily_used_mb / limits.daily_limit_mb) * 100)
    : 0

  const hasHomepage = games.some(g => g.slug === '_home')

  const sortedGames = [...games].sort((a, b) => {
    if (a.slug === '_home') return -1
    if (b.slug === '_home') return 1
    return 0
  })

  if (!pb.authStore.isValid) {
    return (
      <Box sx={{ p: 4, textAlign: 'center' }}>
        <Typography variant="h5"><Link href="/login">Log in</Link> to use hosting</Typography>
      </Box>
    )
  }

  return (
    <Box sx={{ maxWidth: embedded ? '100%' : 700, mx: 'auto', p: embedded ? 0 : 3 }}>
      {!embedded && (
        <Typography variant="h4" gutterBottom>
          CYOA Hosting
        </Typography>
      )}
      {fetchError && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {fetchError}
        </Alert>
      )}
      {error && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>
          {error}
        </Alert>
      )}
      {success && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setSuccess('')}>
          {success}
        </Alert>
      )}

      <Card variant="outlined" hidden={gamesOnly} sx={{ mb: 3 }}>
        <CardContent>
          <form onSubmit={handleUpload}>
            <Stack spacing={2}>
              <Stack
                spacing={1.25}
                alignItems="center"
                onDragOver={(e) => {
                  e.preventDefault()
                  setDragging(true)
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault()
                  setDragging(false)
                  if (!loading) chooseArchive(e.dataTransfer.files[0])
                }}
                sx={{
                  p: { xs: 2, sm: 3 },
                  border: '1px dashed',
                  borderColor: dragging ? 'primary.main' : '#54545b',
                  borderRadius: 2,
                  bgcolor: dragging ? 'action.hover' : '#151517',
                  textAlign: 'center',
                }}
              >
                <CloudUploadIcon sx={{ fontSize: 32, color: '#ff8288' }} />
                <Typography fontWeight={600} sx={{ overflowWrap: 'anywhere', maxWidth: '100%' }}>
                  {file ? file.name + ' · ' + formatSize(file.size) : 'Drop your game archive here'}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  ZIP, 7z, RAR or tar.gz · Up to {archiveLimit} MB · Include index.html
                </Typography>
                <Stack direction="row" gap={1} flexWrap="wrap" justifyContent="center">
                  <Button variant="outlined" component="label" disabled={loading}>
                    Choose archive
                    <input
                      type="file"
                      accept={HOSTING_ARCHIVE_ACCEPT}
                      hidden
                      onChange={(e) => {
                        chooseArchive(e.target.files?.[0])
                        e.target.value = ''
                      }}
                    />
                  </Button>
                  <Button variant="outlined" component="label" disabled={loading}>
                    Choose folder
                    <input
                      type="file"
                      multiple
                      hidden
                      ref={(el) => {
                        el?.setAttribute('webkitdirectory', '')
                      }}
                      onChange={(e) => void chooseFolder(e.target)}
                    />
                  </Button>
                </Stack>
              </Stack>
              <TextField
                label="Game title"
                placeholder="Moonlit Harbor"
                value={title}
                onChange={(e) => handleTitleChange(e.target.value)}
                required
                fullWidth
                sx={darkInputSx}
              />

              {!hasHomepage && (
                <FormControlLabel
                  control={
                    <Checkbox
                      checked={isHomepage}
                      onChange={(e) => setIsHomepage(e.target.checked)}
                      sx={{
                        color: 'rgba(255,255,255,0.3)',
                        '&.Mui-checked': { color: 'primary.main' },
                      }}
                    />
                  }
                  label="Use this game as my subdomain homepage"
                />
              )}

              {title && (
                <Box sx={{ px: 1, mt: -1 }}>
                  <Typography variant="caption" color="text.secondary">
                    Game link ·{' '}
                    <Typography
                      component="span"
                      variant="caption"
                      color="primary.light"
                      sx={{ fontWeight: 'bold' }}
                    >
                      https://{hostingSlug || '...'}.cyoa.cafe/{!isHomepage && slug ? slug + '/' : ''}
                    </Typography>
                  </Typography>
                </Box>
              )}

              <TextField
                label="Description (optional)"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                multiline
                minRows={2}
                fullWidth
                sx={darkInputSx}
              />
              {loading && <LinearProgress />}
              <Stack direction="row" gap={1} justifyContent="space-between" alignItems="center" flexWrap="wrap">
                <Link
                  component="button"
                  type="button"
                  variant="body2"
                  onClick={
                    onOptimize ||
                    (() => {
                      window.location.href = '/create?tool=images'
                    })
                  }
                >
                  Optimize images
                </Link>
                <Button
                  type="submit"
                  variant="contained"
                  disabled={loading || !file || !title.trim() || (!isHomepage && !slug)}
                >
                  Host game
                </Button>
              </Stack>
            </Stack>
          </form>
        </CardContent>
      </Card>

      {homepage && (
        <Typography variant="body2" sx={{ mb: 2 }}>
          Your page:{' '}
          <Link href={homepage} target="_blank">
            {homepage}
          </Link>
        </Typography>
      )}

      {limits.daily_used_mb > 0 && (
        <Box sx={{ mb: 2 }}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.5 }}>
            <Typography variant="caption" color="text.secondary">
              Uploaded today
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {limits.daily_used_mb.toFixed(1)} / {limits.daily_limit_mb} MB
            </Typography>
          </Box>
          <LinearProgress
            variant="determinate"
            value={dailyPercent}
            sx={{
              height: 4,
              borderRadius: 2,
              bgcolor: 'action.hover',
              '& .MuiLinearProgress-bar': {
                bgcolor: dailyPercent > 80 ? 'warning.main' : 'primary.main',
              },
            }}
          />
        </Box>
      )}

      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
        <Typography variant="h6" component="h2">
          {gamesOnly ? '' : 'My games · '}
          {activeCount} of {limits.max_games} active
        </Typography>
        <Stack direction="row" alignItems="center">
          {gamesOnly && (
            <Button variant="outlined" onClick={onHost}>
              Host a game
            </Button>
          )}
          <IconButton aria-label="Refresh games" onClick={fetchGames}>
            <RefreshIcon />
          </IconButton>
        </Stack>
      </Box>

      {sortedGames.map((game) => {
        const isExpanded = expandedVersions.has(game.id)
        const versions = [...(game.versions || [])].sort((a, b) => b.v - a.v)
        const isHomeGame = game.slug === '_home'

        return (
          <Card
            variant="outlined"
            key={game.id}
            sx={{
              mb: 1.5,
              opacity: game.status === 'blocked' ? 0.4 : 1,
              borderLeft:
                game.status === 'hidden'
                  ? '3px solid #f44336'
                  : game.status === 'blocked'
                    ? '3px solid #d32f2f'
                    : '3px solid transparent',
            }}
          >
            <CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1.5 }}>
                <Box
                  sx={{
                    display: { xs: 'none', sm: 'flex' },
                    p: 1.25,
                    color: '#ff858a',
                    bgcolor: '#382026',
                    borderRadius: 2,
                  }}
                >
                  <FolderOpenIcon />
                </Box>
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                    <Link
                      href={game.url}
                      target="_blank"
                      underline="hover"
                      sx={{
                        color: game.status !== 'active' ? 'text.disabled' : 'inherit',
                        fontWeight: 600,
                        fontSize: '1.05em',
                        overflowWrap: 'anywhere',
                      }}
                    >
                      {game.title}
                    </Link>
                    {isHomeGame && <Chip label="Homepage" size="small" color="primary" variant="outlined" />}
                    {game.status === 'hidden' && (
                      <Chip label="hidden" size="small" color="error" variant="outlined" />
                    )}
                    {game.status === 'blocked' && (
                      <Chip label="blocked" size="small" color="error" variant="outlined" />
                    )}
                  </Box>
                  <Typography variant="caption" display="block" color="text.secondary" sx={{ mt: 0.3 }}>
                    v{game.version}
                    {versions.length > 1 && ` (${versions.length} versions)`}
                    {' · '}
                    {formatSize(game.size_bytes)} · {game.file_count} files
                  </Typography>
                </Box>

                {game.status !== 'blocked' && (
                  <Stack direction="row" alignItems="center" gap={0.5}>
                    <Button size="small" variant="outlined" disabled={loading} onClick={() => setManaging(game)}>
                      Manage files
                    </Button>
                    <IconButton
                      aria-label={`More actions for ${game.title}`}
                      disabled={loading}
                      onClick={(e) => setActions({ anchor: e.currentTarget, game })}
                    >
                      <MoreHorizIcon />
                    </IconButton>
                  </Stack>
                )}
              </Box>
              <Collapse in={isExpanded}>
                <Divider sx={{ my: 1.5 }} />
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ mb: 1, display: 'block', fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.5 }}
                >
                  Version History
                </Typography>
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                  {versions.map((ver) => {
                    const isCurrent = ver.v === game.version
                    const noteKey = `${game.id}-v${ver.v}`
                    const hasNote = !!ver.note
                    const isNoteExpanded = expandedNotes.has(noteKey)
                    const NOTE_PREVIEW_LEN = 60

                    return (
                      <Box
                        key={ver.v}
                        sx={{
                          px: 1.5,
                          py: 1,
                          borderRadius: 1,
                          bgcolor: isCurrent ? 'action.selected' : 'transparent',
                          border: '1px solid',
                          borderColor: isCurrent ? 'primary.main' : 'divider',
                          transition: 'all 0.15s',
                          '&:hover': { bgcolor: isCurrent ? 'action.selected' : 'action.hover' },
                        }}
                      >
                        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0, flex: 1 }}>
                            {isCurrent && (
                              <CheckCircleIcon sx={{ fontSize: 16, color: 'primary.main', flexShrink: 0 }} />
                            )}
                            <Box sx={{ minWidth: 0 }}>
                              <Typography
                                variant="body2"
                                sx={{
                                  fontWeight: isCurrent ? 600 : 400,
                                  color: isCurrent ? 'primary.main' : 'text.primary',
                                }}
                              >
                                v{ver.v}
                                {isCurrent && ' (active)'}
                              </Typography>
                              <Typography variant="caption" color="text.secondary">
                                {formatDatetime(ver.uploaded_at)} · {formatSize(ver.size_bytes)} · {ver.file_count}{' '}
                                files
                              </Typography>

                              {hasNote && (
                                <Box sx={{ mt: 0.5 }}>
                                  <Typography
                                    variant="caption"
                                    sx={{
                                      color: 'text.secondary',
                                      fontStyle: 'italic',
                                      display: 'block',
                                      lineHeight: 1.4,
                                      whiteSpace: isNoteExpanded ? 'pre-wrap' : 'nowrap',
                                      overflow: isNoteExpanded ? 'visible' : 'hidden',
                                      textOverflow: isNoteExpanded ? 'clip' : 'ellipsis',
                                    }}
                                  >
                                    {isNoteExpanded ? ver.note : truncateNote(ver.note!, NOTE_PREVIEW_LEN)}
                                  </Typography>
                                  {ver.note!.length > NOTE_PREVIEW_LEN && (
                                    <Typography
                                      variant="caption"
                                      onClick={() => toggleNote(noteKey)}
                                      sx={{
                                        color: 'primary.main',
                                        cursor: 'pointer',
                                        userSelect: 'none',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: 0.3,
                                        '&:hover': { textDecoration: 'underline' },
                                      }}
                                    >
                                      {isNoteExpanded ? (
                                        <>
                                          less <KeyboardArrowUpIcon sx={{ fontSize: 14 }} />
                                        </>
                                      ) : (
                                        <>
                                          more <KeyboardArrowDownIcon sx={{ fontSize: 14 }} />
                                        </>
                                      )}
                                    </Typography>
                                  )}
                                </Box>
                              )}
                            </Box>
                          </Box>

                          {!isCurrent && (
                            <Tooltip title={`Switch to v${ver.v}`}>
                              <Button
                                size="small"
                                variant="outlined"
                                onClick={() => handleSwitchVersion(game, ver.v)}
                                disabled={loading || game.status === 'blocked'}
                                sx={{
                                  ml: 1,
                                  minWidth: 'auto',
                                  px: 1.5,
                                  textTransform: 'none',
                                  fontSize: '0.75rem',
                                  flexShrink: 0,
                                }}
                              >
                                Activate
                              </Button>
                            </Tooltip>
                          )}
                        </Box>
                      </Box>
                    )
                  })}
                </Box>
              </Collapse>
            </CardContent>
          </Card>
        )
      })}

      {actions && (
        <Menu open anchorEl={actions.anchor} onClose={() => setActions(null)} onClick={() => setActions(null)}>
          {actions.game.status === 'active' && onCreateCard && (
            <MenuItem onClick={() => onCreateCard(actions.game)}>Create catalog card</MenuItem>
          )}
          <MenuItem onClick={() => handleUpdate(actions.game)}>Upload new version</MenuItem>
          {actions.game.versions?.length > 1 && (
            <MenuItem onClick={() => toggleVersions(actions.game.id)}>
              {expandedVersions.has(actions.game.id) ? 'Hide versions' : 'Version history'}
            </MenuItem>
          )}
          {actions.game.status === 'active' && (
            <MenuItem
              component="a"
              href={`/create/screenshots?url=${encodeURIComponent(actions.game.url)}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              Take a screenshot
            </MenuItem>
          )}
          {onEditor && <MenuItem onClick={onEditor}>Open in ICC2+</MenuItem>}
          <Divider />
          <MenuItem
            onClick={() =>
              actions.game.status === 'active' ? handleHide(actions.game) : handleRestore(actions.game)
            }
          >
            {actions.game.status === 'active' ? 'Hide game' : 'Restore game'}
          </MenuItem>
        </Menu>
      )}
      {activeCount >= limits.max_games && (
        <Typography variant="body2">
          Need more slots?{' '}
          <Link href="https://discord.gg/URn6seuvNa" target="_blank" rel="noopener">
            Ask on Discord
          </Link>
        </Typography>
      )}
      {managing && (
        <Suspense fallback={<LinearProgress />}>
          <HostedFiles
            game={managing}
            onClose={() => setManaging(null)}
            onPublished={() => {
              setSuccess('Changes published. Your game link stays the same.')
              void fetchGames()
            }}
          />
        </Suspense>
      )}
      {games.length === 0 && !fetchError && (
        <Typography color="text.secondary" textAlign="center" sx={{ py: 3 }}>
          No games uploaded yet
        </Typography>
      )}
    </Box>
  )
}