import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  SlidersHorizontal,
  Search,
  RefreshCw,
  Plus,
  Eye,
  EyeOff,
  Copy,
  Edit3,
  Trash2,
  Lock,
  FileText,
  List,
  History,
  AlertCircle,
  Loader2,
  X,
  Check,
  Braces,
  ChevronRight,
  FolderTree,
  ShieldAlert,
  Download
} from 'lucide-react'
import type {
  AwsIdentity,
  SsmParameterDetail,
  SsmParameterHistoryItem,
  SsmParameterMetadata,
  SsmParameterTier,
  SsmParameterType
} from '@shared/types'
import { formatPrettyJson, formatRelativeOrShortDate } from '../utils/formatters'

interface ParameterStoreManagerProps {
  identity: AwsIdentity
  onExpiredToken: (msg: string) => void
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void
}

type TypeFilter = 'ALL' | 'String' | 'SecureString' | 'StringList'
type InspectorTab = 'value' | 'history'

function isJsonString(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return false
  try {
    JSON.parse(trimmed)
    return true
  } catch {
    return false
  }
}

export const ParameterStoreManager: React.FC<ParameterStoreManagerProps> = ({
  identity,
  onExpiredToken,
  onNotify
}) => {
  // Listado y navegacion por prefijo/ruta
  const [parameters, setParameters] = useState<SsmParameterMetadata[]>([])
  const [nextToken, setNextToken] = useState<string | undefined>(undefined)
  const [loadingList, setLoadingList] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [listRestricted, setListRestricted] = useState(false)
  const [errorBanner, setErrorBanner] = useState<string | null>(null)

  // Barra de ruta/consulta directa y filtros
  const [queryInput, setQueryInput] = useState('')
  const [activePathPrefix, setActivePathPrefix] = useState('')
  const [localFilter, setLocalFilter] = useState('')
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('ALL')

  // Parametro seleccionado e inspector derecho
  const [selectedParam, setSelectedParam] = useState<SsmParameterMetadata | null>(null)
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('value')
  const [paramDetail, setParamDetail] = useState<SsmParameterDetail | null>(null)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)
  const [revealValue, setRevealValue] = useState(false)
  const [prettyJson, setPrettyJson] = useState(true)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  // Historial de versiones
  const [historyItems, setHistoryItems] = useState<SsmParameterHistoryItem[]>([])
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [historyDecrypted, setHistoryDecrypted] = useState(false)
  const [historyError, setHistoryError] = useState<string | null>(null)

  // Modal Crear / Editar Parametro
  const [editorModal, setEditorModal] = useState<{
    mode: 'create' | 'edit'
    name: string
    type: SsmParameterType
    tier: SsmParameterTier
    description: string
    keyId: string
    value: string
    overwrite: boolean
  } | null>(null)
  const [savingParam, setSavingParam] = useState(false)

  // Modal Eliminar
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null)
  const [deletingParam, setDeletingParam] = useState(false)

  // Modal Exportar .env (para prefijo actual o parametro seleccionado)
  const [envExportModal, setEnvExportModal] = useState<{
    loading: boolean
    content: string
    count: number
    failedCount: number
  } | null>(null)

  const copyText = (text: string, tag: string, label?: string) => {
    void navigator.clipboard.writeText(text)
    setCopiedKey(tag)
    setTimeout(() => setCopiedKey((prev) => (prev === tag ? null : prev)), 1800)
    if (label) {
      onNotify('info', `${label} copiado al portapapeles.`)
    }
  }

  const fetchParameters = useCallback(
    async (opts?: { pathPrefix?: string; nameFilter?: string; appendToken?: string }) => {
      const isMore = Boolean(opts?.appendToken)
      if (isMore) {
        setLoadingMore(true)
      } else {
        setLoadingList(true)
        setErrorBanner(null)
      }

      try {
        const resp = await window.api.listSsmParameters({
          pathPrefix: opts?.pathPrefix,
          nameFilter: opts?.nameFilter,
          nextToken: opts?.appendToken
        })

        if (!resp.success) {
          if (resp.isExpiredToken) {
            onExpiredToken(resp.error)
            return
          }
          setErrorBanner(resp.error)
          if (!isMore) setParameters([])
          return
        }

        if (resp.data.listRestricted) {
          setListRestricted(true)
          setErrorBanner(resp.data.restrictionMessage || null)
          if (!isMore) setParameters([])
          setNextToken(undefined)
          return
        }

        setListRestricted(false)
        setNextToken(resp.data.nextToken)
        if (isMore) {
          setParameters((prev) => {
            const seen = new Set(prev.map((item) => item.name))
            const merged = [...prev]
            for (const item of resp.data.parameters) {
              if (!seen.has(item.name)) {
                merged.push(item)
              }
            }
            return merged.sort((a, b) => a.name.localeCompare(b.name))
          })
        } else {
          setParameters(resp.data.parameters)
        }
      } finally {
        setLoadingList(false)
        setLoadingMore(false)
      }
    },
    [onExpiredToken]
  )

  useEffect(() => {
    setSelectedParam(null)
    setParamDetail(null)
    setHistoryItems([])
    setActivePathPrefix('')
    setQueryInput('')
    void fetchParameters()
  }, [identity.region, identity.accountId, fetchParameters])

  const loadParameterDetail = useCallback(
    async (name: string, withDecryption: boolean) => {
      setLoadingDetail(true)
      setDetailError(null)
      try {
        const resp = await window.api.getSsmParameter({ name, withDecryption })
        if (!resp.success) {
          if (resp.isExpiredToken) {
            onExpiredToken(resp.error)
            return null
          }
          setDetailError(resp.error)
          return null
        }
        setParamDetail(resp.data)
        return resp.data
      } finally {
        setLoadingDetail(false)
      }
    },
    [onExpiredToken]
  )

  const loadParameterHistory = useCallback(
    async (name: string, withDecryption: boolean) => {
      setLoadingHistory(true)
      setHistoryError(null)
      try {
        const resp = await window.api.getSsmParameterHistory({ name, withDecryption })
        if (!resp.success) {
          if (resp.isExpiredToken) {
            onExpiredToken(resp.error)
            return
          }
          setHistoryError(resp.error)
          setHistoryItems([])
          return
        }
        setHistoryItems(resp.data)
        setHistoryDecrypted(withDecryption)
      } finally {
        setLoadingHistory(false)
      }
    },
    [onExpiredToken]
  )

  const handleSelectParameter = async (meta: SsmParameterMetadata) => {
    setSelectedParam(meta)
    setInspectorTab('value')
    setParamDetail(null)
    setDetailError(null)
    setHistoryItems([])
    setHistoryError(null)
    setHistoryDecrypted(false)

    // Por seguridad, los SecureString no se descifran ni muestran hasta que el usuario pulse "Revelar"
    if (meta.type === 'SecureString') {
      setRevealValue(false)
      await loadParameterDetail(meta.name, false)
    } else {
      setRevealValue(true)
      await loadParameterDetail(meta.name, false)
    }
  }

  const handleToggleReveal = async () => {
    if (!selectedParam) return
    if (revealValue) {
      setRevealValue(false)
      return
    }
    if (selectedParam.type === 'SecureString' && (!paramDetail || !paramDetail.decrypted)) {
      const decrypted = await loadParameterDetail(selectedParam.name, true)
      if (decrypted) {
        setRevealValue(true)
      }
      return
    }
    setRevealValue(true)
  }

  // Consulta directa: soporta buscar por prefijo (/prod/api/) o abrir un parametro exacto aunque no haya DescribeParameters
  const handleDirectQuerySubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const raw = queryInput.trim()
    if (!raw) {
      setActivePathPrefix('')
      await fetchParameters()
      return
    }

    // Si termina en '/', tratar siempre como prefijo de ruta
    if (raw.endsWith('/')) {
      setActivePathPrefix(raw)
      await fetchParameters({ pathPrefix: raw })
      return
    }

    // Si el listado general esta restringido, consultar primero el parametro exacto por nombre
    if (listRestricted) {
      const direct = await loadParameterDetail(raw, false)
      if (direct) {
        const syntheticMeta: SsmParameterMetadata = {
          name: direct.name,
          type: direct.type,
          version: direct.version,
          lastModifiedDate: direct.lastModifiedDate,
          dataType: direct.dataType
        }
        setSelectedParam(syntheticMeta)
        setInspectorTab('value')
        setRevealValue(direct.type !== 'SecureString')
        setParameters((prev) =>
          prev.some((item) => item.name === syntheticMeta.name)
            ? prev
            : [syntheticMeta, ...prev]
        )
        return
      }
      // Si no era un nombre exacto y empieza por '/', intentar como ruta
      if (raw.startsWith('/')) {
        setActivePathPrefix(raw)
        await fetchParameters({ pathPrefix: raw })
      }
      return
    }

    // Modo normal: buscar en servidor por prefijo o contiene
    if (raw.startsWith('/')) {
      setActivePathPrefix(raw)
      await fetchParameters({ pathPrefix: raw })
    } else {
      setActivePathPrefix('')
      await fetchParameters({ nameFilter: raw })
    }
  }

  const handleOpenCreateModal = () => {
    const defaultPrefix = activePathPrefix
      ? activePathPrefix.endsWith('/')
        ? activePathPrefix
        : `${activePathPrefix}/`
      : '/'
    setEditorModal({
      mode: 'create',
      name: defaultPrefix,
      type: 'String',
      tier: 'Standard',
      description: '',
      keyId: '',
      value: '',
      overwrite: false
    })
  }

  const handleOpenEditModal = async () => {
    if (!selectedParam) return
    let currentValue = paramDetail?.value ?? ''
    if (selectedParam.type === 'SecureString' && !paramDetail?.decrypted) {
      const decrypted = await loadParameterDetail(selectedParam.name, true)
      if (!decrypted) return
      currentValue = decrypted.value
    }

    const normalizedType: SsmParameterType =
      selectedParam.type === 'SecureString'
        ? 'SecureString'
        : selectedParam.type === 'StringList'
          ? 'StringList'
          : 'String'

    const normalizedTier: SsmParameterTier =
      selectedParam.tier === 'Advanced'
        ? 'Advanced'
        : selectedParam.tier === 'Intelligent-Tiering'
          ? 'Intelligent-Tiering'
          : 'Standard'

    setEditorModal({
      mode: 'edit',
      name: selectedParam.name,
      type: normalizedType,
      tier: normalizedTier,
      description: selectedParam.description || '',
      keyId: selectedParam.keyId || '',
      value: currentValue,
      overwrite: true
    })
  }

  const handleSaveParameter = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editorModal) return

    setSavingParam(true)
    try {
      const resp = await window.api.putSsmParameter({
        name: editorModal.name.trim(),
        value: editorModal.value,
        type: editorModal.type,
        tier: editorModal.tier,
        description: editorModal.description.trim() || undefined,
        keyId: editorModal.type === 'SecureString' ? editorModal.keyId.trim() || undefined : undefined,
        overwrite: editorModal.overwrite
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
        `Parametro '${resp.data.name}' guardado correctamente (v${resp.data.version}).`
      )
      const savedName = resp.data.name
      const savedType = editorModal.type
      const savedDescription = editorModal.description.trim() || undefined
      const savedTier = editorModal.tier
      const savedKeyId = editorModal.keyId.trim() || undefined
      setEditorModal(null)

      if (!listRestricted) {
        await fetchParameters(activePathPrefix ? { pathPrefix: activePathPrefix } : undefined)
      }

      const updatedMeta: SsmParameterMetadata = {
        name: savedName,
        type: savedType,
        version: resp.data.version,
        description: savedDescription,
        tier: savedTier,
        keyId: savedKeyId,
        lastModifiedDate: new Date().toISOString()
      }
      setSelectedParam(updatedMeta)
      setRevealValue(savedType !== 'SecureString')
      await loadParameterDetail(savedName, savedType !== 'SecureString')
    } finally {
      setSavingParam(false)
    }
  }

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return
    setDeletingParam(true)
    try {
      const resp = await window.api.deleteSsmParameter(deleteTarget)
      if (!resp.success) {
        if (resp.isExpiredToken) {
          onExpiredToken(resp.error)
          return
        }
        onNotify('error', resp.error)
        return
      }

      onNotify('success', `Parametro '${deleteTarget}' eliminado de Parameter Store.`)
      setParameters((prev) => prev.filter((item) => item.name !== deleteTarget))
      if (selectedParam?.name === deleteTarget) {
        setSelectedParam(null)
        setParamDetail(null)
        setHistoryItems([])
      }
      setDeleteTarget(null)
    } finally {
      setDeletingParam(false)
    }
  }

  // Exportar parametros visibles como formato .env (descifrando bajo demanda hasta 30 elementos)
  const handleExportVisibleAsEnv = async () => {
    const targets = filteredParameters.slice(0, 30)
    if (targets.length === 0) {
      onNotify('info', 'No hay parametros visibles para exportar.')
      return
    }

    setEnvExportModal({ loading: true, content: '', count: 0, failedCount: 0 })

    const lines: string[] = [
      `# Exportado desde NoCLI AWS - Parameter Store (${identity.region})`,
      `# Cuenta: ${identity.accountId}`,
      ''
    ]
    let okCount = 0
    let failCount = 0

    for (const meta of targets) {
      const resp = await window.api.getSsmParameter({ name: meta.name, withDecryption: true })
      if (resp.success) {
        okCount += 1
        const leaf = meta.name.split('/').filter(Boolean).pop() || meta.name
        const envKey = leaf.replace(/[^A-Za-z0-9_]/g, '_').toUpperCase()
        const rawVal = resp.data.value
        const needsQuotes = /[\s#"'\n\r=]/.test(rawVal)
        const formatted = needsQuotes
          ? JSON.stringify(rawVal)
          : rawVal
        lines.push(`${envKey}=${formatted}`)
      } else {
        if (resp.isExpiredToken) {
          setEnvExportModal(null)
          onExpiredToken(resp.error)
          return
        }
        failCount += 1
        lines.push(`# [SIN PERMISO] ${meta.name}: ${resp.error}`)
      }
    }

    setEnvExportModal({
      loading: false,
      content: lines.join('\n'),
      count: okCount,
      failedCount: failCount
    })
  }

  // Extraer prefijos comunes de primer/segundo nivel para navegacion rapida tipo carpetas
  const quickPrefixes = useMemo(() => {
    const counts = new Map<string, number>()
    for (const p of parameters) {
      if (!p.name.startsWith('/')) continue
      const segments = p.name.split('/').filter(Boolean)
      if (segments.length >= 2) {
        const prefix = `/${segments[0]}/`
        counts.set(prefix, (counts.get(prefix) || 0) + 1)
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
  }, [parameters])

  const filteredParameters = useMemo(() => {
    const q = localFilter.trim().toLowerCase()
    return parameters.filter((item) => {
      if (typeFilter !== 'ALL' && item.type !== typeFilter) return false
      if (!q) return true
      return (
        item.name.toLowerCase().includes(q) ||
        (item.description || '').toLowerCase().includes(q)
      )
    })
  }, [parameters, localFilter, typeFilter])

  const renderTypeBadge = (type: string) => {
    if (type === 'SecureString') {
      return (
        <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
          <Lock className="h-3 w-3" />
          SecureString
        </span>
      )
    }
    if (type === 'StringList') {
      return (
        <span className="inline-flex items-center gap-1 rounded-md border border-violet-500/40 bg-violet-500/10 px-2 py-0.5 text-[10px] font-semibold text-violet-300">
          <List className="h-3 w-3" />
          StringList
        </span>
      )
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 text-[10px] font-semibold text-sky-300">
        <FileText className="h-3 w-3" />
        String
      </span>
    )
  }

  const displayedValue = useMemo(() => {
    if (!paramDetail) return ''
    if (!revealValue) return '••••••••••••••••••••••••••••••••'
    if (prettyJson && isJsonString(paramDetail.value)) {
      return formatPrettyJson(paramDetail.value)
    }
    return paramDetail.value
  }, [paramDetail, revealValue, prettyJson])

  const stringListItems = useMemo(() => {
    if (!paramDetail || paramDetail.type !== 'StringList' || !revealValue) return null
    return paramDetail.value.split(',').map((s) => s.trim())
  }, [paramDetail, revealValue])

  return (
    <div className="flex h-full flex-col bg-slate-950">
      {/* ==================== BARRA SUPERIOR ==================== */}
      <div className="shrink-0 border-b border-slate-800 bg-slate-900/70 px-5 py-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 border border-amber-500/30">
              <SlidersHorizontal className="h-4 w-4" />
            </div>
            <div>
              <h1 className="text-sm font-bold text-white">AWS Parameter Store (SSM)</h1>
              <p className="text-[11px] text-slate-400">
                Explora, descifra, edita y versiona parametros en{' '}
                <span className="font-mono text-amber-300">{identity.region}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleExportVisibleAsEnv()}
              disabled={filteredParameters.length === 0}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40 transition"
              title="Exportar hasta 30 parametros visibles como variables .env"
            >
              <Download className="h-3.5 w-3.5 text-emerald-400" />
              Exportar .env
            </button>

            <button
              type="button"
              onClick={() =>
                void fetchParameters(
                  activePathPrefix ? { pathPrefix: activePathPrefix } : undefined
                )
              }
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
              Nuevo Parametro
            </button>
          </div>
        </div>

        {/* Barra de consulta por prefijo o nombre exacto (funciona incluso con IAM restringido) */}
        <div className="flex flex-wrap items-center gap-2">
          <form onSubmit={(e) => void handleDirectQuerySubmit(e)} className="flex flex-1 min-w-[280px] gap-2">
            <div className="relative flex-1">
              <FolderTree className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={queryInput}
                onChange={(e) => setQueryInput(e.target.value)}
                placeholder="Buscar en AWS por prefijo (/prod/api/) o nombre exacto del parametro..."
                className="w-full rounded-xl border border-slate-700 bg-slate-950 pl-9 pr-3 py-2 text-xs font-mono text-slate-100 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={loadingList}
              className="rounded-xl border border-amber-500/40 bg-amber-500/15 px-3.5 py-2 text-xs font-semibold text-amber-300 hover:bg-amber-500/25 transition"
            >
              Consultar
            </button>
            {activePathPrefix && (
              <button
                type="button"
                onClick={() => {
                  setQueryInput('')
                  setActivePathPrefix('')
                  void fetchParameters()
                }}
                className="rounded-xl border border-slate-700 bg-slate-800 px-2.5 py-2 text-xs text-slate-300 hover:bg-slate-700"
                title="Limpiar filtro de ruta"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </form>

          {/* Filtro rapido local y filtro por tipo */}
          <div className="relative w-52">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={localFilter}
              onChange={(e) => setLocalFilter(e.target.value)}
              placeholder="Filtrar lista actual..."
              className="w-full rounded-xl border border-slate-800 bg-slate-950 pl-8 pr-3 py-2 text-xs text-slate-200 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
            />
          </div>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as TypeFilter)}
            className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-200 focus:border-amber-500 focus:outline-none"
          >
            <option value="ALL">Todos los tipos</option>
            <option value="String">String</option>
            <option value="SecureString">SecureString</option>
            <option value="StringList">StringList</option>
          </select>
        </div>

        {/* Chips de prefijos jerarquicos detectados */}
        {quickPrefixes.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-slate-500 mr-1">Rutas rapidas:</span>
            <button
              type="button"
              onClick={() => {
                setActivePathPrefix('')
                setQueryInput('')
                void fetchParameters()
              }}
              className={`rounded-lg px-2 py-0.5 font-mono transition ${
                activePathPrefix === ''
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                  : 'bg-slate-800/80 text-slate-400 hover:text-white border border-slate-800'
              }`}
            >
              Todas
            </button>
            {quickPrefixes.map(([prefix, count]) => (
              <button
                key={prefix}
                type="button"
                onClick={() => {
                  setActivePathPrefix(prefix)
                  setQueryInput(prefix)
                  void fetchParameters({ pathPrefix: prefix })
                }}
                className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 font-mono transition ${
                  activePathPrefix === prefix
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                    : 'bg-slate-800/80 text-slate-300 hover:text-white border border-slate-800'
                }`}
              >
                <span>{prefix}</span>
                <span className="text-[10px] text-slate-500">({count})</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Banner de error o permisos restringidos */}
      {errorBanner && (
        <div className="shrink-0 flex items-start gap-2.5 border-b border-amber-500/30 bg-amber-500/10 px-5 py-2.5 text-xs text-amber-200">
          <AlertCircle className="h-4 w-4 shrink-0 text-amber-400 mt-0.5" />
          <span className="leading-relaxed">{errorBanner}</span>
        </div>
      )}

      {/* ==================== CUERPO SPLIT: TABLA + INSPECTOR ==================== */}
      <div className="flex flex-1 overflow-hidden">
        {/* Columna izquierda: Listado de parametros */}
        <div className="flex flex-1 flex-col overflow-hidden border-r border-slate-800">
          <div className="flex items-center justify-between border-b border-slate-800/80 bg-slate-900/40 px-4 py-2 text-[11px] text-slate-400">
            <span>
              Mostrando <strong className="text-slate-200">{filteredParameters.length}</strong> de{' '}
              {parameters.length} parametro(s)
              {activePathPrefix ? (
                <span className="ml-2 font-mono text-amber-300">({activePathPrefix})</span>
              ) : null}
            </span>
            {nextToken && (
              <button
                type="button"
                onClick={() =>
                  void fetchParameters({
                    pathPrefix: activePathPrefix || undefined,
                    appendToken: nextToken
                  })
                }
                disabled={loadingMore}
                className="inline-flex items-center gap-1 text-amber-400 hover:text-amber-300 font-medium"
              >
                {loadingMore && <Loader2 className="h-3 w-3 animate-spin" />}
                Cargar mas resultados
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto">
            {loadingList ? (
              <div className="flex h-60 flex-col items-center justify-center gap-2 text-xs text-slate-400">
                <Loader2 className="h-6 w-6 animate-spin text-amber-400" />
                <span>Consultando AWS Parameter Store...</span>
              </div>
            ) : filteredParameters.length === 0 ? (
              <div className="flex h-64 flex-col items-center justify-center px-6 text-center text-xs text-slate-400 space-y-2">
                <SlidersHorizontal className="h-8 w-8 text-slate-600" />
                <p className="font-semibold text-slate-300">
                  {listRestricted
                    ? 'Listado general restringido por IAM'
                    : 'No se encontraron parametros'}
                </p>
                <p className="max-w-md text-slate-500">
                  {listRestricted
                    ? 'Escribe el nombre exacto de un parametro (ej. /prod/db/url) o una ruta con permisos arriba y pulsa Consultar.'
                    : 'Prueba cambiando el filtro de busqueda, seleccionando otra region o creando un nuevo parametro.'}
                </p>
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 z-10 bg-slate-900/95 text-[11px] uppercase tracking-wider text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Nombre del Parametro</th>
                    <th className="px-3 py-2.5 font-semibold w-32">Tipo</th>
                    <th className="px-3 py-2.5 font-semibold w-20 text-center">Ver.</th>
                    <th className="px-3 py-2.5 font-semibold w-36">Modificado</th>
                    <th className="px-3 py-2.5 w-8"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {filteredParameters.map((item) => {
                    const isSelected = selectedParam?.name === item.name
                    return (
                      <tr
                        key={item.name}
                        onClick={() => void handleSelectParameter(item)}
                        className={`cursor-pointer transition ${
                          isSelected
                            ? 'bg-amber-500/15 text-white'
                            : 'hover:bg-slate-900/80 text-slate-200'
                        }`}
                      >
                        <td className="px-4 py-2.5">
                          <div className="font-mono text-xs font-medium break-all text-slate-100">
                            {item.name}
                          </div>
                          {item.description && (
                            <div className="mt-0.5 text-[11px] text-slate-400 truncate max-w-md">
                              {item.description}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {renderTypeBadge(item.type)}
                        </td>
                        <td className="px-3 py-2.5 text-center font-mono text-slate-400">
                          v{item.version}
                        </td>
                        <td className="px-3 py-2.5 text-[11px] text-slate-400 whitespace-nowrap">
                          {formatRelativeOrShortDate(item.lastModifiedDate)}
                        </td>
                        <td className="px-3 py-2.5 text-slate-500">
                          <ChevronRight className="h-4 w-4" />
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {/* Columna derecha: Inspector del parametro */}
        <div className="flex w-[440px] xl:w-[500px] shrink-0 flex-col bg-slate-900/40 overflow-hidden">
          {!selectedParam ? (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center text-xs text-slate-500 space-y-2">
              <SlidersHorizontal className="h-9 w-9 text-slate-700" />
              <p className="font-medium text-slate-300">Selecciona un parametro</p>
              <p className="max-w-xs leading-relaxed">
                Haz clic en cualquier parametro de la lista para ver o descifrar su valor, editarlo
                o consultar su historial de versiones.
              </p>
            </div>
          ) : (
            <>
              {/* Cabecera del inspector */}
              <div className="shrink-0 border-b border-slate-800 p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      {renderTypeBadge(selectedParam.type)}
                      <span className="rounded-md border border-slate-700 bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                        v{paramDetail?.version ?? selectedParam.version}
                      </span>
                      {selectedParam.tier && (
                        <span className="rounded-md border border-slate-800 bg-slate-950 px-1.5 py-0.5 text-[10px] text-slate-400">
                          {selectedParam.tier}
                        </span>
                      )}
                    </div>
                    <h2 className="mt-2 font-mono text-xs font-bold text-white break-all">
                      {selectedParam.name}
                    </h2>
                    {selectedParam.description && (
                      <p className="mt-1 text-[11px] text-slate-400">{selectedParam.description}</p>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => copyText(selectedParam.name, 'name', 'Nombre del parametro')}
                    className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700"
                    title="Copiar nombre del parametro"
                  >
                    {copiedKey === 'name' ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>

                {/* Acciones rapidas del parametro */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleOpenEditModal()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-medium text-amber-300 hover:bg-amber-500/25 transition"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    Editar Valor
                  </button>

                  <button
                    type="button"
                    onClick={() => setDeleteTarget(selectedParam.name)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-300 hover:bg-red-500/20 transition"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Eliminar
                  </button>
                </div>

                {/* Tabs Valor / Historial */}
                <div className="flex gap-1 rounded-xl bg-slate-950 p-1 border border-slate-800">
                  <button
                    type="button"
                    onClick={() => setInspectorTab('value')}
                    className={`flex-1 rounded-lg py-1.5 text-xs font-medium transition ${
                      inspectorTab === 'value'
                        ? 'bg-slate-800 text-white shadow'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Valor y Metadatos
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setInspectorTab('history')
                      if (historyItems.length === 0) {
                        void loadParameterHistory(selectedParam.name, false)
                      }
                    }}
                    className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium transition ${
                      inspectorTab === 'history'
                        ? 'bg-slate-800 text-white shadow'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <History className="h-3.5 w-3.5" />
                    Historial
                  </button>
                </div>
              </div>

              {/* Contenido del Inspector */}
              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                {inspectorTab === 'value' ? (
                  <>
                    {/* Bloque de Valor */}
                    <div className="rounded-xl border border-slate-800 bg-slate-950/90 p-3.5 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          Valor del Parametro
                        </span>
                        <div className="flex items-center gap-1.5">
                          {paramDetail && revealValue && isJsonString(paramDetail.value) && (
                            <button
                              type="button"
                              onClick={() => setPrettyJson((prev) => !prev)}
                              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition ${
                                prettyJson
                                  ? 'border-sky-500/40 bg-sky-500/15 text-sky-300'
                                  : 'border-slate-700 bg-slate-800 text-slate-300'
                              }`}
                            >
                              <Braces className="h-3 w-3" />
                              JSON
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => void handleToggleReveal()}
                            disabled={loadingDetail}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700 transition"
                          >
                            {revealValue ? (
                              <>
                                <EyeOff className="h-3.5 w-3.5 text-amber-400" />
                                Ocultar
                              </>
                            ) : (
                              <>
                                <Eye className="h-3.5 w-3.5 text-amber-400" />
                                {selectedParam.type === 'SecureString'
                                  ? 'Descifrar y Mostrar'
                                  : 'Mostrar'}
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={async () => {
                              let valToCopy = paramDetail?.value
                              if (
                                selectedParam.type === 'SecureString' &&
                                !paramDetail?.decrypted
                              ) {
                                const decrypted = await loadParameterDetail(
                                  selectedParam.name,
                                  true
                                )
                                if (!decrypted) return
                                valToCopy = decrypted.value
                              }
                              if (valToCopy !== undefined) {
                                copyText(valToCopy, 'value', 'Valor del parametro')
                              }
                            }}
                            disabled={loadingDetail}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700 transition"
                          >
                            {copiedKey === 'value' ? (
                              <Check className="h-3.5 w-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            Copiar
                          </button>
                        </div>
                      </div>

                      {loadingDetail ? (
                        <div className="flex items-center gap-2 py-6 justify-center text-xs text-slate-400">
                          <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
                          <span>Obteniendo valor desde AWS...</span>
                        </div>
                      ) : detailError ? (
                        <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200 flex items-start gap-2">
                          <ShieldAlert className="h-4 w-4 shrink-0 text-red-400 mt-0.5" />
                          <span>{detailError}</span>
                        </div>
                      ) : stringListItems ? (
                        <div className="space-y-1.5">
                          {stringListItems.map((entry, idx) => (
                            <div
                              key={`${idx}-${entry}`}
                              className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-100"
                            >
                              <span className="break-all">{entry}</span>
                              <button
                                type="button"
                                onClick={() => copyText(entry, `list-${idx}`, 'Elemento')}
                                className="ml-2 text-slate-500 hover:text-slate-200"
                              >
                                <Copy className="h-3 w-3" />
                              </button>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <pre className="max-h-72 overflow-auto rounded-lg border border-slate-800/80 bg-slate-900/90 p-3 font-mono text-xs text-emerald-200 whitespace-pre-wrap break-all select-text">
                          {displayedValue || '(vacio)'}
                        </pre>
                      )}

                      {selectedParam.type === 'SecureString' && !revealValue && !detailError && (
                        <p className="text-[11px] text-amber-300/80">
                          Valor protegido con KMS. Pulsa &quot;Descifrar y Mostrar&quot; para
                          solicitarlo en claro con <span className="font-mono">WithDecryption</span>.
                        </p>
                      )}
                    </div>

                    {/* Metadatos */}
                    <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 space-y-2 text-xs">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
                        Metadatos
                      </div>
                      {paramDetail?.arn && (
                        <div className="flex flex-col gap-0.5">
                          <span className="text-[10px] text-slate-500">ARN</span>
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-[11px] text-slate-300 break-all">
                              {paramDetail.arn}
                            </span>
                            <button
                              type="button"
                              onClick={() => copyText(paramDetail.arn!, 'arn', 'ARN')}
                              className="shrink-0 text-slate-400 hover:text-white"
                            >
                              <Copy className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      )}
                      <div className="grid grid-cols-2 gap-3 pt-1">
                        <div>
                          <span className="text-[10px] text-slate-500 block">Ultima modificacion</span>
                          <span className="text-slate-200">
                            {formatRelativeOrShortDate(
                              paramDetail?.lastModifiedDate || selectedParam.lastModifiedDate
                            )}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] text-slate-500 block">Data Type</span>
                          <span className="font-mono text-slate-200">
                            {paramDetail?.dataType || selectedParam.dataType || 'text'}
                          </span>
                        </div>
                        {selectedParam.keyId && (
                          <div className="col-span-2">
                            <span className="text-[10px] text-slate-500 block">KMS Key ID</span>
                            <span className="font-mono text-[11px] text-amber-300 break-all">
                              {selectedParam.keyId}
                            </span>
                          </div>
                        )}
                        {selectedParam.lastModifiedUser && (
                          <div className="col-span-2">
                            <span className="text-[10px] text-slate-500 block">Modificado por</span>
                            <span className="font-mono text-[11px] text-slate-300 break-all">
                              {selectedParam.lastModifiedUser}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  </>
                ) : (
                  /* Tab Historial */
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-300">
                        Versiones anteriores ({historyItems.length})
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          void loadParameterHistory(selectedParam.name, !historyDecrypted)
                        }
                        disabled={loadingHistory}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
                      >
                        {historyDecrypted ? (
                          <>
                            <EyeOff className="h-3.5 w-3.5 text-amber-400" />
                            Ocultar valores
                          </>
                        ) : (
                          <>
                            <Eye className="h-3.5 w-3.5 text-amber-400" />
                            Descifrar historial
                          </>
                        )}
                      </button>
                    </div>

                    {loadingHistory ? (
                      <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-400">
                        <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
                        <span>Cargando historial de versiones...</span>
                      </div>
                    ) : historyError ? (
                      <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200">
                        {historyError}
                      </div>
                    ) : historyItems.length === 0 ? (
                      <p className="text-xs text-slate-500 py-6 text-center">
                        No hay historial disponible para este parametro.
                      </p>
                    ) : (
                      <div className="space-y-2.5">
                        {historyItems.map((h) => (
                          <div
                            key={h.version}
                            className="rounded-xl border border-slate-800 bg-slate-950/80 p-3 space-y-2 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="rounded-md bg-amber-500/20 border border-amber-500/40 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-300">
                                  v{h.version}
                                </span>
                                <span className="text-[11px] text-slate-400">
                                  {formatRelativeOrShortDate(h.lastModifiedDate)}
                                </span>
                              </div>
                              {h.labels.length > 0 && (
                                <div className="flex gap-1">
                                  {h.labels.map((lbl) => (
                                    <span
                                      key={lbl}
                                      className="rounded bg-emerald-500/15 border border-emerald-500/30 px-1.5 py-0.5 text-[10px] text-emerald-300"
                                    >
                                      {lbl}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>

                            {h.lastModifiedUser && (
                              <p className="font-mono text-[10px] text-slate-500 truncate">
                                {h.lastModifiedUser}
                              </p>
                            )}

                            {h.value !== undefined && (
                              <pre className="max-h-28 overflow-auto rounded-lg bg-slate-900 border border-slate-800 p-2 font-mono text-[11px] text-slate-200 whitespace-pre-wrap break-all">
                                {h.type === 'SecureString' && !historyDecrypted
                                  ? '•••••••• (cifrado)'
                                  : h.value}
                              </pre>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* ==================== MODAL CREAR / EDITAR PARAMETRO ==================== */}
      {editorModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-xl rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
              <h3 className="text-sm font-bold text-white">
                {editorModal.mode === 'create'
                  ? 'Crear Nuevo Parametro en SSM'
                  : 'Editar Parametro en SSM'}
              </h3>
              <button
                type="button"
                onClick={() => setEditorModal(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveParameter(e)} className="p-5 space-y-4 text-xs">
              <div>
                <label className="block font-medium text-slate-300 mb-1">
                  Nombre / Ruta del Parametro
                </label>
                <input
                  type="text"
                  required
                  disabled={editorModal.mode === 'edit'}
                  value={editorModal.name}
                  onChange={(e) => setEditorModal({ ...editorModal, name: e.target.value })}
                  placeholder="/prod/mi-servicio/DATABASE_URL"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100 disabled:opacity-60 focus:border-amber-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-300 mb-1">Tipo</label>
                  <select
                    value={editorModal.type}
                    onChange={(e) =>
                      setEditorModal({ ...editorModal, type: e.target.value as SsmParameterType })
                    }
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 focus:border-amber-500 focus:outline-none"
                  >
                    <option value="String">String (texto plano)</option>
                    <option value="SecureString">SecureString (cifrado KMS)</option>
                    <option value="StringList">StringList (lista separada por comas)</option>
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-300 mb-1">Tier</label>
                  <select
                    value={editorModal.tier}
                    onChange={(e) =>
                      setEditorModal({ ...editorModal, tier: e.target.value as SsmParameterTier })
                    }
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 focus:border-amber-500 focus:outline-none"
                  >
                    <option value="Standard">Standard (hasta 4 KB - gratis)</option>
                    <option value="Advanced">Advanced (hasta 8 KB)</option>
                    <option value="Intelligent-Tiering">Intelligent-Tiering</option>
                  </select>
                </div>
              </div>

              {editorModal.type === 'SecureString' && (
                <div>
                  <label className="block font-medium text-slate-300 mb-1">
                    KMS Key ID o Alias (opcional)
                  </label>
                  <input
                    type="text"
                    value={editorModal.keyId}
                    onChange={(e) => setEditorModal({ ...editorModal, keyId: e.target.value })}
                    placeholder="Dejar vacio para usar alias/aws/ssm por defecto"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100 focus:border-amber-500 focus:outline-none"
                  />
                </div>
              )}

              <div>
                <label className="block font-medium text-slate-300 mb-1">
                  Descripcion (opcional)
                </label>
                <input
                  type="text"
                  value={editorModal.description}
                  onChange={(e) => setEditorModal({ ...editorModal, description: e.target.value })}
                  placeholder="Proposito de este parametro"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 focus:border-amber-500 focus:outline-none"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-medium text-slate-300">Valor</label>
                  {isJsonString(editorModal.value) && (
                    <button
                      type="button"
                      onClick={() =>
                        setEditorModal({
                          ...editorModal,
                          value: formatPrettyJson(editorModal.value)
                        })
                      }
                      className="text-[11px] text-sky-400 hover:text-sky-300"
                    >
                      Formatear JSON
                    </button>
                  )}
                </div>
                <textarea
                  rows={6}
                  required
                  value={editorModal.value}
                  onChange={(e) => setEditorModal({ ...editorModal, value: e.target.value })}
                  placeholder={
                    editorModal.type === 'StringList'
                      ? 'valor1,valor2,valor3'
                      : 'Ingresa el valor del parametro...'
                  }
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-slate-100 focus:border-amber-500 focus:outline-none"
                />
              </div>

              {editorModal.mode === 'create' && (
                <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editorModal.overwrite}
                    onChange={(e) =>
                      setEditorModal({ ...editorModal, overwrite: e.target.checked })
                    }
                    className="rounded border-slate-600 bg-slate-950 text-amber-500"
                  />
                  <span>Sobrescribir si ya existe un parametro con este mismo nombre</span>
                </label>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setEditorModal(null)}
                  className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 font-medium text-slate-300 hover:bg-slate-700"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingParam}
                  className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                >
                  {savingParam && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {editorModal.mode === 'create' ? 'Crear Parametro' : 'Guardar Nueva Version'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== MODAL CONFIRMAR ELIMINACION ==================== */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-red-500/40 bg-slate-900 p-5 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="rounded-xl bg-red-500/15 p-2 text-red-400">
                <Trash2 className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-white">Eliminar parametro</h3>
                <p className="text-xs text-slate-300 leading-relaxed">
                  Esta accion eliminara permanentemente el parametro{' '}
                  <span className="font-mono text-red-300 break-all">{deleteTarget}</span> y todas
                  sus versiones de Parameter Store.
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-700"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deletingParam}
                onClick={() => void handleConfirmDelete()}
                className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-50"
              >
                {deletingParam && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Eliminar Definitivamente
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL EXPORTAR .ENV ==================== */}
      {envExportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-2xl rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
              <div>
                <h3 className="text-sm font-bold text-white">Exportar Parametros a formato .env</h3>
                <p className="text-[11px] text-slate-400">
                  {envExportModal.loading
                    ? 'Obteniendo y descifrando parametros seleccionados...'
                    : `${envExportModal.count} parametro(s) listos${
                        envExportModal.failedCount > 0
                          ? ` (${envExportModal.failedCount} sin permiso)`
                          : ''
                      }`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEnvExportModal(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-3">
              {envExportModal.loading ? (
                <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-400">
                  <Loader2 className="h-5 w-5 animate-spin text-amber-400" />
                  <span>Consultando AWS Parameter Store...</span>
                </div>
              ) : (
                <>
                  <pre className="max-h-96 overflow-auto rounded-xl border border-slate-800 bg-slate-950 p-4 font-mono text-xs text-emerald-200 whitespace-pre-wrap select-all">
                    {envExportModal.content}
                  </pre>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEnvExportModal(null)}
                      className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs text-slate-300 hover:bg-slate-700"
                    >
                      Cerrar
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        copyText(envExportModal.content, 'env-export', 'Bloque .env')
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Copiar .env
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
