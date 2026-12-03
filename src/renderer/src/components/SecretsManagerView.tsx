import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Lock,
  Search,
  RefreshCw,
  Plus,
  Eye,
  EyeOff,
  Copy,
  Edit3,
  Trash2,
  RotateCcw,
  KeyRound,
  Braces,
  Table2,
  AlertCircle,
  AlertTriangle,
  Loader2,
  X,
  Check,
  ShieldAlert,
  ChevronRight,
  Tag,
  FileCode
} from 'lucide-react'
import type {
  AwsIdentity,
  SecretDetail,
  SecretListItem,
  SecretValueResult
} from '@shared/types'
import { formatPrettyJson, formatRelativeOrShortDate } from '../utils/formatters'

interface SecretsManagerViewProps {
  identity: AwsIdentity
  onExpiredToken: (msg: string) => void
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void
}

interface KvPair {
  id: string
  key: string
  value: string
}

function tryParseJsonObject(raw?: string): Record<string, unknown> | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
    return null
  } catch {
    return null
  }
}

function stringifyKvValue(val: unknown): string {
  if (val === null || val === undefined) return ''
  if (typeof val === 'string') return val
  return JSON.stringify(val)
}

function pairsToJsonString(pairs: KvPair[]): string {
  const obj: Record<string, string> = {}
  for (const row of pairs) {
    const k = row.key.trim()
    if (!k) continue
    obj[k] = row.value
  }
  return JSON.stringify(obj, null, 2)
}

function jsonStringToPairs(raw: string): KvPair[] {
  const parsed = tryParseJsonObject(raw)
  if (!parsed) {
    return [{ id: '1', key: '', value: '' }]
  }
  const entries = Object.entries(parsed)
  if (entries.length === 0) {
    return [{ id: '1', key: '', value: '' }]
  }
  return entries.map(([k, v], idx) => ({
    id: `${Date.now()}-${idx}`,
    key: k,
    value: stringifyKvValue(v)
  }))
}

export const SecretsManagerView: React.FC<SecretsManagerViewProps> = ({
  identity,
  onExpiredToken,
  onNotify
}) => {
  // Listado de secretos
  const [secrets, setSecrets] = useState<SecretListItem[]>([])
  const [nextToken, setNextToken] = useState<string | undefined>(undefined)
  const [loadingList, setLoadingList] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [listRestricted, setListRestricted] = useState(false)
  const [errorBanner, setErrorBanner] = useState<string | null>(null)
  const [includeDeleted, setIncludeDeleted] = useState(false)

  // Consulta directa y filtro local
  const [directSecretInput, setDirectSecretInput] = useState('')
  const [localFilter, setLocalFilter] = useState('')

  // Secreto seleccionado e inspector derecho
  const [selectedSecretId, setSelectedSecretId] = useState<string | null>(null)
  const [secretDetail, setSecretDetail] = useState<SecretDetail | null>(null)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)

  // Valor del secreto (oculto por defecto hasta que el usuario pulsa Revelar)
  const [secretValue, setSecretValue] = useState<SecretValueResult | null>(null)
  const [loadingValue, setLoadingValue] = useState(false)
  const [valueError, setValueError] = useState<string | null>(null)
  const [selectedVersionId, setSelectedVersionId] = useState<string>('AWSCURRENT')
  const [valueViewMode, setValueViewMode] = useState<'table' | 'raw'>('table')
  const [revealedKeys, setRevealedKeys] = useState<Record<string, boolean>>({})
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  // Modal Crear Secreto
  const [createModal, setCreateModal] = useState<{
    name: string
    description: string
    kmsKeyId: string
    format: 'kv' | 'raw'
    pairs: KvPair[]
    rawText: string
  } | null>(null)
  const [creatingSecret, setCreatingSecret] = useState(false)

  // Modal Editar Valor del Secreto
  const [editModal, setEditModal] = useState<{
    secretId: string
    secretName: string
    format: 'kv' | 'raw'
    pairs: KvPair[]
    rawText: string
  } | null>(null)
  const [updatingValue, setUpdatingValue] = useState(false)

  // Modal Eliminar Secreto
  const [deleteModal, setDeleteModal] = useState<{
    secretId: string
    secretName: string
    recoveryDays: number
    forceDelete: boolean
  } | null>(null)
  const [deletingSecret, setDeletingSecret] = useState(false)
  const [restoringSecret, setRestoringSecret] = useState(false)

  const copyText = (text: string, tag: string, label?: string) => {
    void navigator.clipboard.writeText(text)
    setCopiedKey(tag)
    setTimeout(() => setCopiedKey((prev) => (prev === tag ? null : prev)), 1800)
    if (label) {
      onNotify('info', `${label} copiado al portapapeles.`)
    }
  }

  const fetchSecrets = useCallback(
    async (opts?: { filterText?: string; appendToken?: string; showDeleted?: boolean }) => {
      const isMore = Boolean(opts?.appendToken)
      if (isMore) {
        setLoadingMore(true)
      } else {
        setLoadingList(true)
        setErrorBanner(null)
      }

      try {
        const resp = await window.api.listSecrets({
          filterText: opts?.filterText,
          includePlannedDeletion: opts?.showDeleted ?? includeDeleted,
          nextToken: opts?.appendToken
        })

        if (!resp.success) {
          if (resp.isExpiredToken) {
            onExpiredToken(resp.error)
            return
          }
          setErrorBanner(resp.error)
          if (!isMore) setSecrets([])
          return
        }

        if (resp.data.listRestricted) {
          setListRestricted(true)
          setErrorBanner(resp.data.restrictionMessage || null)
          if (!isMore) setSecrets([])
          setNextToken(undefined)
          return
        }

        setListRestricted(false)
        setNextToken(resp.data.nextToken)

        if (isMore) {
          setSecrets((prev) => {
            const seen = new Set(prev.map((s) => s.arn || s.name))
            const merged = [...prev]
            for (const item of resp.data.secrets) {
              if (!seen.has(item.arn || item.name)) {
                merged.push(item)
              }
            }
            return merged.sort((a, b) => a.name.localeCompare(b.name))
          })
        } else {
          setSecrets(resp.data.secrets)
        }
      } finally {
        setLoadingList(false)
        setLoadingMore(false)
      }
    },
    [includeDeleted, onExpiredToken]
  )

  useEffect(() => {
    setSelectedSecretId(null)
    setSecretDetail(null)
    setSecretValue(null)
    setValueError(null)
    void fetchSecrets({ showDeleted: includeDeleted })
  }, [identity.region, identity.accountId, includeDeleted, fetchSecrets])

  const loadSecretMetadata = useCallback(
    async (secretId: string) => {
      setSelectedSecretId(secretId)
      setLoadingDetail(true)
      setDetailError(null)
      setSecretValue(null)
      setValueError(null)
      setSelectedVersionId('AWSCURRENT')
      setRevealedKeys({})

      try {
        const resp = await window.api.describeSecret(secretId)
        if (!resp.success) {
          if (resp.isExpiredToken) {
            onExpiredToken(resp.error)
            return null
          }
          setDetailError(resp.error)
          setSecretDetail(null)
          return null
        }

        setSecretDetail(resp.data)
        return resp.data
      } finally {
        setLoadingDetail(false)
      }
    },
    [onExpiredToken]
  )

  const handleRevealSecretValue = async (overrideVersion?: string) => {
    if (!selectedSecretId) return
    const targetVersion = overrideVersion ?? selectedVersionId
    setLoadingValue(true)
    setValueError(null)

    try {
      const resp = await window.api.getSecretValue({
        secretId: selectedSecretId,
        versionId:
          targetVersion !== 'AWSCURRENT' && targetVersion !== 'AWSPREVIOUS'
            ? targetVersion
            : undefined,
        versionStage:
          targetVersion === 'AWSCURRENT' || targetVersion === 'AWSPREVIOUS'
            ? targetVersion
            : undefined
      })

      if (!resp.success) {
        if (resp.isExpiredToken) {
          onExpiredToken(resp.error)
          return
        }
        setValueError(resp.error)
        return
      }

      setSecretValue(resp.data)
      setValueViewMode(resp.data.isJsonObject ? 'table' : 'raw')
      setRevealedKeys({})
    } finally {
      setLoadingValue(false)
    }
  }

  const handleDirectOpenSecret = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = directSecretInput.trim()
    if (!trimmed) {
      await fetchSecrets()
      return
    }

    const detail = await loadSecretMetadata(trimmed)
    if (detail) {
      setSecrets((prev) =>
        prev.some((s) => s.arn === detail.arn || s.name === detail.name)
          ? prev
          : [detail, ...prev]
      )
    }
  }

  const handleOpenCreateModal = () => {
    setCreateModal({
      name: '',
      description: '',
      kmsKeyId: '',
      format: 'kv',
      pairs: [{ id: 'row-1', key: '', value: '' }],
      rawText: ''
    })
  }

  const handleCreateSecret = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!createModal) return

    const secretString =
      createModal.format === 'kv'
        ? pairsToJsonString(createModal.pairs)
        : createModal.rawText

    if (createModal.format === 'kv' && secretString === '{}') {
      onNotify('error', 'Agrega al menos un par clave/valor valido para el secreto.')
      return
    }
    if (createModal.format === 'raw' && !secretString.trim()) {
      onNotify('error', 'Ingresa un valor para el secreto.')
      return
    }

    setCreatingSecret(true)
    try {
      const resp = await window.api.createSecret({
        name: createModal.name.trim(),
        description: createModal.description.trim() || undefined,
        kmsKeyId: createModal.kmsKeyId.trim() || undefined,
        secretString
      })

      if (!resp.success) {
        if (resp.isExpiredToken) {
          onExpiredToken(resp.error)
          return
        }
        onNotify('error', resp.error)
        return
      }

      onNotify('success', `Secreto '${resp.data.name}' creado correctamente en Secrets Manager.`)
      const createdId = resp.data.arn || resp.data.name
      setCreateModal(null)
      if (!listRestricted) {
        await fetchSecrets()
      }
      await loadSecretMetadata(createdId)
    } finally {
      setCreatingSecret(false)
    }
  }

  const handleOpenEditValueModal = async () => {
    if (!secretDetail) return
    let currentStr = secretValue?.secretString

    if (currentStr === undefined && !secretValue?.isBinary) {
      setLoadingValue(true)
      const resp = await window.api.getSecretValue({
        secretId: secretDetail.arn || secretDetail.name,
        versionStage: 'AWSCURRENT'
      })
      setLoadingValue(false)
      if (!resp.success) {
        if (resp.isExpiredToken) {
          onExpiredToken(resp.error)
          return
        }
        onNotify('error', resp.error)
        return
      }
      if (resp.data.isBinary) {
        onNotify('error', 'Este secreto es binario y no se puede editar como texto plano.')
        return
      }
      setSecretValue(resp.data)
      currentStr = resp.data.secretString || ''
    }

    const parsedObj = tryParseJsonObject(currentStr)
    setEditModal({
      secretId: secretDetail.arn || secretDetail.name,
      secretName: secretDetail.name,
      format: parsedObj ? 'kv' : 'raw',
      pairs: parsedObj ? jsonStringToPairs(currentStr || '') : [{ id: '1', key: '', value: '' }],
      rawText: parsedObj ? formatPrettyJson(currentStr || '') : currentStr || ''
    })
  }

  const handleSaveUpdatedValue = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editModal) return

    const secretString =
      editModal.format === 'kv' ? pairsToJsonString(editModal.pairs) : editModal.rawText

    if (!secretString.trim()) {
      onNotify('error', 'El valor del secreto no puede quedar vacio.')
      return
    }

    setUpdatingValue(true)
    try {
      const resp = await window.api.updateSecretValue({
        secretId: editModal.secretId,
        secretString
      })

      if (!resp.success) {
        if (resp.isExpiredToken) {
          onExpiredToken(resp.error)
          return
        }
        onNotify('error', resp.error)
        return
      }

      onNotify('success', `Nueva version guardada para '${editModal.secretName}'.`)
      const targetId = editModal.secretId
      setEditModal(null)
      await loadSecretMetadata(targetId)
      await handleRevealSecretValue('AWSCURRENT')
    } finally {
      setUpdatingValue(false)
    }
  }

  const handleConfirmDeleteSecret = async () => {
    if (!deleteModal) return
    setDeletingSecret(true)
    try {
      const resp = await window.api.deleteSecret({
        secretId: deleteModal.secretId,
        recoveryWindowInDays: deleteModal.recoveryDays,
        forceDeleteWithoutRecovery: deleteModal.forceDelete
      })

      if (!resp.success) {
        if (resp.isExpiredToken) {
          onExpiredToken(resp.error)
          return
        }
        onNotify('error', resp.error)
        return
      }

      onNotify(
        'success',
        deleteModal.forceDelete
          ? `Secreto '${deleteModal.secretName}' eliminado inmediatamente.`
          : `Secreto '${deleteModal.secretName}' programado para eliminacion (${deleteModal.recoveryDays} dias de recuperacion).`
      )
      setDeleteModal(null)
      setSelectedSecretId(null)
      setSecretDetail(null)
      setSecretValue(null)
      if (!listRestricted) {
        await fetchSecrets()
      }
    } finally {
      setDeletingSecret(false)
    }
  }

  const handleRestoreSecret = async () => {
    if (!secretDetail) return
    setRestoringSecret(true)
    try {
      const resp = await window.api.restoreSecret(secretDetail.arn || secretDetail.name)
      if (!resp.success) {
        if (resp.isExpiredToken) {
          onExpiredToken(resp.error)
          return
        }
        onNotify('error', resp.error)
        return
      }
      onNotify('success', `Secreto '${resp.data.name}' restaurado correctamente.`)
      await loadSecretMetadata(resp.data.arn || resp.data.name)
      if (!listRestricted) {
        await fetchSecrets()
      }
    } finally {
      setRestoringSecret(false)
    }
  }

  const filteredSecrets = useMemo(() => {
    const q = localFilter.trim().toLowerCase()
    if (!q) return secrets
    return secrets.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        (s.description || '').toLowerCase().includes(q) ||
        s.tags.some(
          (t) => t.key.toLowerCase().includes(q) || t.value.toLowerCase().includes(q)
        )
    )
  }, [secrets, localFilter])

  const parsedSecretObject = useMemo(
    () => tryParseJsonObject(secretValue?.secretString),
    [secretValue?.secretString]
  )

  const versionOptions = useMemo(() => {
    const opts: Array<{ value: string; label: string }> = [
      { value: 'AWSCURRENT', label: 'AWSCURRENT (Actual)' }
    ]
    const map = secretDetail?.versionIdsToStages || {}
    const hasPrev = Object.values(map).some((stages) => stages.includes('AWSPREVIOUS'))
    if (hasPrev) {
      opts.push({ value: 'AWSPREVIOUS', label: 'AWSPREVIOUS (Anterior)' })
    }
    for (const [verId, stages] of Object.entries(map)) {
      const shortVer = verId.slice(0, 12)
      opts.push({
        value: verId,
        label: `${shortVer}... [${stages.join(', ')}]`
      })
    }
    return opts
  }, [secretDetail?.versionIdsToStages])

  const buildEnvFromSecretObject = (obj: Record<string, unknown>): string => {
    return Object.entries(obj)
      .map(([k, v]) => {
        const key = k.replace(/[^A-Za-z0-9_]/g, '_').toUpperCase()
        const str = stringifyKvValue(v)
        const formatted = /[\s#"'\n\r=]/.test(str) ? JSON.stringify(str) : str
        return `${key}=${formatted}`
      })
      .join('\n')
  }

  return (
    <div className="flex h-full flex-col bg-slate-950">
      {/* ==================== BARRA SUPERIOR ==================== */}
      <div className="shrink-0 border-b border-slate-800 bg-slate-900/70 px-5 py-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 border border-amber-500/30">
              <Lock className="h-4 w-4" />
            </div>
            <div>
              <h1 className="text-sm font-bold text-white">AWS Secrets Manager</h1>
              <p className="text-[11px] text-slate-400">
                Inspecciona, revela bajo demanda y actualiza secretos en{' '}
                <span className="font-mono text-amber-300">{identity.region}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <label className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={includeDeleted}
                onChange={(e) => setIncludeDeleted(e.target.checked)}
                className="rounded border-slate-600 bg-slate-900 text-amber-500"
              />
              <span>Ver eliminados</span>
            </label>

            <button
              type="button"
              onClick={() => void fetchSecrets()}
              disabled={loadingList}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50 transition"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingList ? 'animate-spin' : ''}`} />
              Actualizar
            </button>

            <button
              type="button"
              onClick={handleOpenCreateModal}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 shadow transition"
            >
              <Plus className="h-3.5 w-3.5 stroke-[2.5]" />
              Nuevo Secreto
            </button>
          </div>
        </div>

        {/* Barra de acceso directo por nombre o ARN + filtro rapido */}
        <div className="flex flex-wrap items-center gap-2">
          <form onSubmit={(e) => void handleDirectOpenSecret(e)} className="flex flex-1 min-w-[280px] gap-2">
            <div className="relative flex-1">
              <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={directSecretInput}
                onChange={(e) => setDirectSecretInput(e.target.value)}
                placeholder="Abrir secreto directo por nombre o ARN (ideal si no tienes secretsmanager:ListSecrets)..."
                className="w-full rounded-xl border border-slate-700 bg-slate-950 pl-9 pr-3 py-2 text-xs font-mono text-slate-100 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              className="rounded-xl border border-amber-500/40 bg-amber-500/15 px-3.5 py-2 text-xs font-semibold text-amber-300 hover:bg-amber-500/25 transition"
            >
              Abrir Secreto
            </button>
          </form>

          <div className="relative w-60">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={localFilter}
              onChange={(e) => setLocalFilter(e.target.value)}
              placeholder="Filtrar por nombre o tag..."
              className="w-full rounded-xl border border-slate-800 bg-slate-950 pl-8 pr-3 py-2 text-xs text-slate-200 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* Banner de error o permisos restringidos */}
      {errorBanner && (
        <div className="shrink-0 flex items-start gap-2.5 border-b border-amber-500/30 bg-amber-500/10 px-5 py-2.5 text-xs text-amber-200">
          <AlertCircle className="h-4 w-4 shrink-0 text-amber-400 mt-0.5" />
          <span className="leading-relaxed">{errorBanner}</span>
        </div>
      )}

      {/* ==================== CUERPO SPLIT: LISTA DE SECRETOS + INSPECTOR ==================== */}
      <div className="flex flex-1 overflow-hidden">
        {/* Panel izquierdo: Lista de secretos */}
        <div className="flex w-[370px] xl:w-[420px] shrink-0 flex-col border-r border-slate-800 overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-800/80 bg-slate-900/40 px-4 py-2 text-[11px] text-slate-400">
            <span>
              <strong className="text-slate-200">{filteredSecrets.length}</strong> secreto(s)
            </span>
            {nextToken && (
              <button
                type="button"
                onClick={() => void fetchSecrets({ appendToken: nextToken })}
                disabled={loadingMore}
                className="inline-flex items-center gap-1 text-amber-400 hover:text-amber-300 font-medium"
              >
                {loadingMore && <Loader2 className="h-3 w-3 animate-spin" />}
                Cargar mas
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-800/60">
            {loadingList ? (
              <div className="flex h-60 flex-col items-center justify-center gap-2 text-xs text-slate-400">
                <Loader2 className="h-6 w-6 animate-spin text-amber-400" />
                <span>Listando secretos en {identity.region}...</span>
              </div>
            ) : filteredSecrets.length === 0 ? (
              <div className="flex h-64 flex-col items-center justify-center px-6 text-center text-xs text-slate-400 space-y-2">
                <Lock className="h-8 w-8 text-slate-600" />
                <p className="font-semibold text-slate-300">
                  {listRestricted
                    ? 'Listado restringido por IAM'
                    : 'No hay secretos disponibles'}
                </p>
                <p className="text-slate-500 leading-relaxed">
                  {listRestricted
                    ? 'Pega el nombre exacto o ARN del secreto en el campo superior y pulsa "Abrir Secreto".'
                    : 'Verifica la region seleccionada o crea un nuevo secreto.'}
                </p>
              </div>
            ) : (
              filteredSecrets.map((item) => {
                const isSelected =
                  selectedSecretId === item.arn || selectedSecretId === item.name
                const isDeleted = Boolean(item.deletedDate)
                return (
                  <button
                    key={item.arn || item.name}
                    type="button"
                    onClick={() => void loadSecretMetadata(item.arn || item.name)}
                    className={`w-full text-left px-4 py-3 transition flex items-start justify-between gap-2 ${
                      isSelected
                        ? 'bg-amber-500/15 border-l-2 border-amber-400'
                        : 'hover:bg-slate-900/70'
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-slate-100 break-all">
                          {item.name}
                        </span>
                      </div>
                      {item.description && (
                        <p className="text-[11px] text-slate-400 line-clamp-1">
                          {item.description}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-500">
                        <span>Modificado: {formatRelativeOrShortDate(item.lastChangedDate)}</span>
                        {item.rotationEnabled && (
                          <span className="rounded bg-emerald-500/15 border border-emerald-500/30 px-1.5 py-0.2 text-emerald-300">
                            Rotacion activa
                          </span>
                        )}
                        {isDeleted && (
                          <span className="rounded bg-red-500/15 border border-red-500/30 px-1.5 py-0.2 text-red-300">
                            Eliminacion programada
                          </span>
                        )}
                      </div>
                    </div>
                    <ChevronRight className="h-4 w-4 shrink-0 text-slate-500 mt-0.5" />
                  </button>
                )
              })
            )}
          </div>
        </div>

        {/* Panel derecho: Detalle e Inspector del Secreto */}
        <div className="flex flex-1 flex-col overflow-hidden bg-slate-950">
          {!selectedSecretId ? (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center text-xs text-slate-500 space-y-2">
              <KeyRound className="h-10 w-10 text-slate-700" />
              <p className="text-sm font-semibold text-slate-300">
                Selecciona un secreto para inspeccionarlo
              </p>
              <p className="max-w-md leading-relaxed">
                Por seguridad, los valores secretos nunca se descargan ni descifran automaticamente
                al navegar. Solo se solicitan a AWS cuando pulsas &quot;Revelar Valor&quot;.
              </p>
            </div>
          ) : loadingDetail ? (
            <div className="flex flex-1 items-center justify-center gap-2 text-xs text-slate-400">
              <Loader2 className="h-5 w-5 animate-spin text-amber-400" />
              <span>Consultando metadatos del secreto...</span>
            </div>
          ) : detailError || !secretDetail ? (
            <div className="p-6">
              <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-xs text-red-200 flex items-start gap-2.5">
                <ShieldAlert className="h-5 w-5 shrink-0 text-red-400" />
                <div className="space-y-1">
                  <p className="font-semibold">No se pudo cargar el secreto</p>
                  <p>{detailError || 'Error desconocido.'}</p>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {/* Banner si esta programado para eliminacion */}
              {secretDetail.deletedDate && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-500/40 bg-red-500/15 px-4 py-3 text-xs text-red-200">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 text-red-400 shrink-0" />
                    <span>
                      Este secreto esta programado para eliminacion (fecha:{' '}
                      {formatRelativeOrShortDate(secretDetail.deletedDate)}).
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={restoringSecret}
                    onClick={() => void handleRestoreSecret()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                  >
                    {restoringSecret ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RotateCcw className="h-3.5 w-3.5" />
                    )}
                    Restaurar Secreto
                  </button>
                </div>
              )}

              {/* Cabecera del Secreto */}
              <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="font-mono text-sm font-bold text-white break-all">
                        {secretDetail.name}
                      </h2>
                      {secretDetail.rotationEnabled && (
                        <span className="rounded-md bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                          Rotacion automatica ON
                        </span>
                      )}
                    </div>
                    {secretDetail.description && (
                      <p className="text-xs text-slate-300">{secretDetail.description}</p>
                    )}
                    <div className="flex items-center gap-2 pt-1">
                      <span className="font-mono text-[11px] text-slate-400 break-all">
                        {secretDetail.arn}
                      </span>
                      <button
                        type="button"
                        onClick={() => copyText(secretDetail.arn, 'arn', 'ARN del secreto')}
                        className="shrink-0 rounded border border-slate-700 bg-slate-800 p-1 text-slate-300 hover:bg-slate-700"
                        title="Copiar ARN"
                      >
                        {copiedKey === 'arn' ? (
                          <Check className="h-3 w-3 text-emerald-400" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                      </button>
                    </div>
                  </div>

                  {!secretDetail.deletedDate && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleOpenEditValueModal()}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-300 hover:bg-amber-500/25 transition"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        Editar Valor
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setDeleteModal({
                            secretId: secretDetail.arn || secretDetail.name,
                            secretName: secretDetail.name,
                            recoveryDays: 30,
                            forceDelete: false
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-300 hover:bg-red-500/20 transition"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Eliminar
                      </button>
                    </div>
                  )}
                </div>

                {/* Grid de metadatos */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-800/80 text-xs">
                  <div>
                    <span className="text-[10px] text-slate-500 block">Ultimo cambio</span>
                    <span className="text-slate-200">
                      {formatRelativeOrShortDate(secretDetail.lastChangedDate)}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-500 block">Ultimo acceso</span>
                    <span className="text-slate-200">
                      {formatRelativeOrShortDate(secretDetail.lastAccessedDate)}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-500 block">Creado</span>
                    <span className="text-slate-200">
                      {formatRelativeOrShortDate(secretDetail.createdDate)}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-500 block">Llave KMS</span>
                    <span className="font-mono text-[11px] text-amber-300 truncate block" title={secretDetail.kmsKeyId || 'aws/secretsmanager'}>
                      {secretDetail.kmsKeyId || 'aws/secretsmanager (default)'}
                    </span>
                  </div>
                </div>

                {secretDetail.tags.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <Tag className="h-3 w-3 text-slate-500" />
                    {secretDetail.tags.map((t) => (
                      <span
                        key={t.key}
                        className="rounded-md border border-slate-700 bg-slate-950 px-2 py-0.5 text-[10px] text-slate-300 font-mono"
                      >
                        {t.key}={t.value}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* ==================== SECCION DEL VALOR DEL SECRETO ==================== */}
              <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                      Valor del Secreto
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      {secretValue
                        ? `Version cargada: ${secretValue.versionId?.slice(0, 14) || '-'} (${secretValue.versionStages.join(', ')})`
                        : 'Oculto por seguridad hasta que lo solicites.'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={selectedVersionId}
                      onChange={(e) => {
                        const nextVer = e.target.value
                        setSelectedVersionId(nextVer)
                        if (secretValue) {
                          void handleRevealSecretValue(nextVer)
                        }
                      }}
                      className="rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs font-mono text-slate-200 focus:border-amber-500 focus:outline-none"
                      title="Seleccionar version o stage del secreto"
                    >
                      {versionOptions.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>

                    {!secretValue ? (
                      <button
                        type="button"
                        disabled={loadingValue}
                        onClick={() => void handleRevealSecretValue()}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50 transition"
                      >
                        {loadingValue ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                        Revelar Valor del Secreto
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setSecretValue(null)
                          setRevealedKeys({})
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 transition"
                      >
                        <EyeOff className="h-3.5 w-3.5 text-amber-400" />
                        Ocultar Valor
                      </button>
                    )}
                  </div>
                </div>

                {valueError && (
                  <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200 flex items-start gap-2">
                    <ShieldAlert className="h-4 w-4 shrink-0 text-red-400 mt-0.5" />
                    <span>{valueError}</span>
                  </div>
                )}

                {loadingValue && (
                  <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-400">
                    <Loader2 className="h-5 w-5 animate-spin text-amber-400" />
                    <span>Descifrando secreto con AWS KMS...</span>
                  </div>
                )}

                {!loadingValue && secretValue && (
                  <div className="space-y-3">
                    {secretValue.isBinary ? (
                      <div className="space-y-2">
                        <p className="text-xs text-amber-300">
                          Secreto en formato binario (codificado en Base64):
                        </p>
                        <pre className="max-h-60 overflow-auto rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-slate-200 break-all whitespace-pre-wrap">
                          {secretValue.binaryBase64}
                        </pre>
                        <button
                          type="button"
                          onClick={() =>
                            copyText(secretValue.binaryBase64 || '', 'bin', 'Base64 del secreto')
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
                        >
                          <Copy className="h-3.5 w-3.5" />
                          Copiar Base64
                        </button>
                      </div>
                    ) : (
                      <>
                        {/* Controles de formato Tabla Clave/Valor vs JSON Raw + Copiar .env */}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          {parsedSecretObject ? (
                            <div className="inline-flex rounded-xl border border-slate-800 bg-slate-950 p-1">
                              <button
                                type="button"
                                onClick={() => setValueViewMode('table')}
                                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition ${
                                  valueViewMode === 'table'
                                    ? 'bg-slate-800 text-white'
                                    : 'text-slate-400 hover:text-slate-200'
                                }`}
                              >
                                <Table2 className="h-3.5 w-3.5" />
                                Clave / Valor ({Object.keys(parsedSecretObject).length})
                              </button>
                              <button
                                type="button"
                                onClick={() => setValueViewMode('raw')}
                                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition ${
                                  valueViewMode === 'raw'
                                    ? 'bg-slate-800 text-white'
                                    : 'text-slate-400 hover:text-slate-200'
                                }`}
                              >
                                <Braces className="h-3.5 w-3.5" />
                                JSON Raw
                              </button>
                            </div>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
                              <FileCode className="h-3.5 w-3.5" />
                              Texto plano
                            </span>
                          )}

                          <div className="flex items-center gap-2">
                            {parsedSecretObject && (
                              <button
                                type="button"
                                onClick={() =>
                                  copyText(
                                    buildEnvFromSecretObject(parsedSecretObject),
                                    'copy-env',
                                    'Formato .env'
                                  )
                                }
                                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-emerald-300 hover:bg-slate-700"
                              >
                                {copiedKey === 'copy-env' ? (
                                  <Check className="h-3.5 w-3.5" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                                Copiar como .env
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() =>
                                copyText(
                                  secretValue.secretString || '',
                                  'copy-raw',
                                  'Contenido completo del secreto'
                                )
                              }
                              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
                            >
                              {copiedKey === 'copy-raw' ? (
                                <Check className="h-3.5 w-3.5 text-emerald-400" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                              Copiar Todo
                            </button>
                          </div>
                        </div>

                        {/* Vista Tabla Clave/Valor */}
                        {parsedSecretObject && valueViewMode === 'table' ? (
                          <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-950">
                            <table className="w-full text-left text-xs">
                              <thead className="bg-slate-900 text-[11px] uppercase tracking-wider text-slate-400 border-b border-slate-800">
                                <tr>
                                  <th className="px-3.5 py-2 font-semibold w-1/3">Clave</th>
                                  <th className="px-3.5 py-2 font-semibold">Valor</th>
                                  <th className="px-3 py-2 w-24 text-right">Acciones</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-800/70">
                                {Object.entries(parsedSecretObject).map(([k, v]) => {
                                  const strVal = stringifyKvValue(v)
                                  const isKeyShown = Boolean(revealedKeys[k])
                                  return (
                                    <tr key={k} className="hover:bg-slate-900/50">
                                      <td className="px-3.5 py-2.5 font-mono font-semibold text-amber-300 break-all align-top">
                                        {k}
                                      </td>
                                      <td className="px-3.5 py-2.5 font-mono text-emerald-200 break-all align-top">
                                        {isKeyShown ? strVal : '••••••••••••••'}
                                      </td>
                                      <td className="px-3 py-2.5 text-right whitespace-nowrap align-top">
                                        <div className="inline-flex items-center gap-1">
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setRevealedKeys((prev) => ({
                                                ...prev,
                                                [k]: !prev[k]
                                              }))
                                            }
                                            className="rounded-lg border border-slate-800 bg-slate-900 p-1 text-slate-300 hover:bg-slate-800"
                                            title={isKeyShown ? 'Ocultar' : 'Mostrar'}
                                          >
                                            {isKeyShown ? (
                                              <EyeOff className="h-3.5 w-3.5 text-amber-400" />
                                            ) : (
                                              <Eye className="h-3.5 w-3.5" />
                                            )}
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              copyText(strVal, `kv-${k}`, `Valor de '${k}'`)
                                            }
                                            className="rounded-lg border border-slate-800 bg-slate-900 p-1 text-slate-300 hover:bg-slate-800"
                                            title="Copiar valor"
                                          >
                                            {copiedKey === `kv-${k}` ? (
                                              <Check className="h-3.5 w-3.5 text-emerald-400" />
                                            ) : (
                                              <Copy className="h-3.5 w-3.5" />
                                            )}
                                          </button>
                                        </div>
                                      </td>
                                    </tr>
                                  )
                                })}
                              </tbody>
                            </table>
                            <div className="flex justify-end border-t border-slate-800 bg-slate-900/50 px-3.5 py-2">
                              <button
                                type="button"
                                onClick={() => {
                                  const allKeys = Object.keys(parsedSecretObject)
                                  const allRevealed = allKeys.every((k) => revealedKeys[k])
                                  const next: Record<string, boolean> = {}
                                  for (const k of allKeys) next[k] = !allRevealed
                                  setRevealedKeys(next)
                                }}
                                className="text-[11px] font-medium text-amber-400 hover:text-amber-300"
                              >
                                {Object.keys(parsedSecretObject).every((k) => revealedKeys[k])
                                  ? 'Ocultar todos los campos'
                                  : 'Mostrar todos los campos'}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <pre className="max-h-96 overflow-auto rounded-xl border border-slate-800 bg-slate-950 p-4 font-mono text-xs text-emerald-200 whitespace-pre-wrap break-all select-text">
                            {formatPrettyJson(secretValue.secretString || '')}
                          </pre>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ==================== MODAL CREAR NUEVO SECRETO ==================== */}
      {createModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-2xl rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5 shrink-0">
              <h3 className="text-sm font-bold text-white">Crear Nuevo Secreto en Secrets Manager</h3>
              <button
                type="button"
                onClick={() => setCreateModal(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleCreateSecret(e)}
              className="p-5 space-y-4 text-xs overflow-y-auto"
            >
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-300 mb-1">Nombre del Secreto</label>
                  <input
                    type="text"
                    required
                    value={createModal.name}
                    onChange={(e) => setCreateModal({ ...createModal, name: e.target.value })}
                    placeholder="prod/backend/db-credentials"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100 focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-300 mb-1">
                    KMS Key ID (opcional)
                  </label>
                  <input
                    type="text"
                    value={createModal.kmsKeyId}
                    onChange={(e) => setCreateModal({ ...createModal, kmsKeyId: e.target.value })}
                    placeholder="Por defecto: aws/secretsmanager"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100 focus:border-amber-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-300 mb-1">Descripcion (opcional)</label>
                <input
                  type="text"
                  value={createModal.description}
                  onChange={(e) => setCreateModal({ ...createModal, description: e.target.value })}
                  placeholder="Credenciales de base de datos o API externa"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 focus:border-amber-500 focus:outline-none"
                />
              </div>

              {/* Selector Clave/Valor vs Texto Plano / JSON */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-slate-300">Contenido del Secreto</span>
                  <div className="inline-flex rounded-xl border border-slate-800 bg-slate-950 p-1">
                    <button
                      type="button"
                      onClick={() =>
                        setCreateModal({
                          ...createModal,
                          format: 'kv',
                          pairs: createModal.rawText.trim()
                            ? jsonStringToPairs(createModal.rawText)
                            : createModal.pairs
                        })
                      }
                      className={`rounded-lg px-3 py-1 text-[11px] font-medium ${
                        createModal.format === 'kv'
                          ? 'bg-slate-800 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Clave / Valor (JSON)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setCreateModal({
                          ...createModal,
                          format: 'raw',
                          rawText:
                            createModal.format === 'kv'
                              ? pairsToJsonString(createModal.pairs)
                              : createModal.rawText
                        })
                      }
                      className={`rounded-lg px-3 py-1 text-[11px] font-medium ${
                        createModal.format === 'raw'
                          ? 'bg-slate-800 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Texto Plano / JSON
                    </button>
                  </div>
                </div>

                {createModal.format === 'kv' ? (
                  <div className="space-y-2">
                    {createModal.pairs.map((row, idx) => (
                      <div key={row.id} className="flex gap-2 items-center">
                        <input
                          type="text"
                          value={row.key}
                          onChange={(e) => {
                            const copy = [...createModal.pairs]
                            copy[idx] = { ...row, key: e.target.value }
                            setCreateModal({ ...createModal, pairs: copy })
                          }}
                          placeholder="CLAVE (ej. DB_PASSWORD)"
                          className="w-2/5 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-amber-300 focus:border-amber-500 focus:outline-none"
                        />
                        <input
                          type="text"
                          value={row.value}
                          onChange={(e) => {
                            const copy = [...createModal.pairs]
                            copy[idx] = { ...row, value: e.target.value }
                            setCreateModal({ ...createModal, pairs: copy })
                          }}
                          placeholder="Valor secreto"
                          className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100 focus:border-amber-500 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const next = createModal.pairs.filter((_, i) => i !== idx)
                            setCreateModal({
                              ...createModal,
                              pairs:
                                next.length > 0
                                  ? next
                                  : [{ id: String(Date.now()), key: '', value: '' }]
                            })
                          }}
                          className="rounded-lg border border-slate-800 bg-slate-950 p-2 text-slate-400 hover:text-red-400"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        setCreateModal({
                          ...createModal,
                          pairs: [
                            ...createModal.pairs,
                            { id: `${Date.now()}-${Math.random()}`, key: '', value: '' }
                          ]
                        })
                      }
                      className="inline-flex items-center gap-1 text-xs font-medium text-amber-400 hover:text-amber-300"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Agregar fila clave/valor
                    </button>
                  </div>
                ) : (
                  <textarea
                    rows={7}
                    value={createModal.rawText}
                    onChange={(e) => setCreateModal({ ...createModal, rawText: e.target.value })}
                    placeholder='{"username": "admin", "password": "..."}'
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-slate-100 focus:border-amber-500 focus:outline-none"
                  />
                )}
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setCreateModal(null)}
                  className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 font-medium text-slate-300 hover:bg-slate-700"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={creatingSecret}
                  className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                >
                  {creatingSecret && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Crear Secreto
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== MODAL EDITAR VALOR DEL SECRETO ==================== */}
      {editModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-2xl rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5 shrink-0">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-white">Actualizar Valor del Secreto</h3>
                <p className="font-mono text-[11px] text-amber-300 truncate">{editModal.secretName}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditModal(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSaveUpdatedValue(e)}
              className="p-5 space-y-4 text-xs overflow-y-auto"
            >
              <div className="flex items-center justify-between">
                <span className="text-slate-400">
                  Esto creara una nueva version <span className="font-mono text-emerald-300">AWSCURRENT</span>.
                </span>
                <div className="inline-flex rounded-xl border border-slate-800 bg-slate-950 p-1">
                  <button
                    type="button"
                    onClick={() =>
                      setEditModal({
                        ...editModal,
                        format: 'kv',
                        pairs: jsonStringToPairs(editModal.rawText)
                      })
                    }
                    className={`rounded-lg px-3 py-1 text-[11px] font-medium ${
                      editModal.format === 'kv'
                        ? 'bg-slate-800 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Clave / Valor
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setEditModal({
                        ...editModal,
                        format: 'raw',
                        rawText:
                          editModal.format === 'kv'
                            ? pairsToJsonString(editModal.pairs)
                            : editModal.rawText
                      })
                    }
                    className={`rounded-lg px-3 py-1 text-[11px] font-medium ${
                      editModal.format === 'raw'
                        ? 'bg-slate-800 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Texto / JSON Raw
                  </button>
                </div>
              </div>

              {editModal.format === 'kv' ? (
                <div className="space-y-2">
                  {editModal.pairs.map((row, idx) => (
                    <div key={row.id} className="flex gap-2 items-center">
                      <input
                        type="text"
                        value={row.key}
                        onChange={(e) => {
                          const copy = [...editModal.pairs]
                          copy[idx] = { ...row, key: e.target.value }
                          setEditModal({ ...editModal, pairs: copy })
                        }}
                        placeholder="Clave"
                        className="w-2/5 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-amber-300 focus:border-amber-500 focus:outline-none"
                      />
                      <input
                        type="text"
                        value={row.value}
                        onChange={(e) => {
                          const copy = [...editModal.pairs]
                          copy[idx] = { ...row, value: e.target.value }
                          setEditModal({ ...editModal, pairs: copy })
                        }}
                        placeholder="Valor"
                        className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100 focus:border-amber-500 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const next = editModal.pairs.filter((_, i) => i !== idx)
                          setEditModal({
                            ...editModal,
                            pairs:
                              next.length > 0
                                ? next
                                : [{ id: String(Date.now()), key: '', value: '' }]
                          })
                        }}
                        className="rounded-lg border border-slate-800 bg-slate-950 p-2 text-slate-400 hover:text-red-400"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() =>
                      setEditModal({
                        ...editModal,
                        pairs: [
                          ...editModal.pairs,
                          { id: `${Date.now()}-${Math.random()}`, key: '', value: '' }
                        ]
                      })
                    }
                    className="inline-flex items-center gap-1 text-xs font-medium text-amber-400 hover:text-amber-300"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Agregar fila clave/valor
                  </button>
                </div>
              ) : (
                <textarea
                  rows={8}
                  value={editModal.rawText}
                  onChange={(e) => setEditModal({ ...editModal, rawText: e.target.value })}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-slate-100 focus:border-amber-500 focus:outline-none"
                />
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setEditModal(null)}
                  className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 font-medium text-slate-300 hover:bg-slate-700"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={updatingValue}
                  className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                >
                  {updatingValue && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Guardar Nueva Version
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== MODAL ELIMINAR SECRETO ==================== */}
      {deleteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-red-500/40 bg-slate-900 p-5 shadow-2xl space-y-4 text-xs">
            <div className="flex items-start gap-3">
              <div className="rounded-xl bg-red-500/15 p-2 text-red-400">
                <Trash2 className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-white">Eliminar secreto</h3>
                <p className="text-slate-300 leading-relaxed">
                  Vas a eliminar{' '}
                  <span className="font-mono text-red-300 break-all">{deleteModal.secretName}</span>.
                </p>
              </div>
            </div>

            {!deleteModal.forceDelete && (
              <div>
                <label className="block font-medium text-slate-300 mb-1">
                  Ventana de recuperacion (7 a 30 dias)
                </label>
                <input
                  type="number"
                  min={7}
                  max={30}
                  value={deleteModal.recoveryDays}
                  onChange={(e) =>
                    setDeleteModal({
                      ...deleteModal,
                      recoveryDays: Math.max(7, Math.min(30, Number(e.target.value) || 7))
                    })
                  }
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100 focus:border-amber-500 focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  Podras restaurar el secreto durante este periodo si alguna aplicacion lo necesita.
                </p>
              </div>
            )}

            <label className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-red-200 cursor-pointer">
              <input
                type="checkbox"
                checked={deleteModal.forceDelete}
                onChange={(e) =>
                  setDeleteModal({ ...deleteModal, forceDelete: e.target.checked })
                }
                className="mt-0.5 rounded border-red-500 bg-slate-950 text-red-500"
              />
              <span>
                <strong>Eliminar inmediatamente sin ventana de recuperacion</strong> (accion
                irreversible).
              </span>
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteModal(null)}
                className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 font-medium text-slate-300 hover:bg-slate-700"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deletingSecret}
                onClick={() => void handleConfirmDeleteSecret()}
                className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2 font-semibold text-white hover:bg-red-500 disabled:opacity-50"
              >
                {deletingSecret && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {deleteModal.forceDelete ? 'Eliminar Ahora' : 'Programar Eliminacion'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
