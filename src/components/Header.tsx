import { Button } from '@create-figma-plugin/ui'
import { h, Ref } from 'preact'

import { getShortcutLabel } from '../hooks/useKeyboardShortcuts'
import { UsageState } from '../services/paymentSession'

interface HeaderProps {
  searchValue: string
  onSearchChange: (value: string) => void
  onSettingsClick: () => void
  onGenerateAllClick: () => void
  onCancelClick: () => void
  onRefreshClick: () => void
  refreshTitle: string
  scopeLabel: string
  pageName?: string
  overwriteExisting: boolean
  isGenerating: boolean
  isRefreshing: boolean
  isCoolingDown?: boolean
  progress: { current: number; total: number }
  generateCount: number
  searchInputRef?: Ref<HTMLInputElement>
  usageState: UsageState
  notice?: string | null
  onUpgrade: () => void
  onRetryUsage: () => void
}

export function Header({
  searchValue,
  onSearchChange,
  onSettingsClick,
  onGenerateAllClick,
  onCancelClick,
  onRefreshClick,
  refreshTitle,
  scopeLabel,
  pageName,
  overwriteExisting,
  isGenerating,
  isRefreshing,
  isCoolingDown = false,
  progress,
  generateCount,
  searchInputRef,
  usageState,
  notice,
  onUpgrade,
  onRetryUsage
}: HeaderProps) {
  const canGenerateAll = generateCount > 0 && !isCoolingDown
  const generateLabel = overwriteExisting
    ? `Replace ${generateCount}`
    : `Fill ${generateCount}`
  const generateTitle = isCoolingDown
    ? 'Just generated. Available again in a moment.'
    : generateCount === 0
      ? overwriteExisting
        ? 'Nothing to replace'
        : 'Nothing to fill'
      : overwriteExisting
        ? `Overwrites Figma descriptions (${getShortcutLabel('G', true)})`
        : `Writes onto Figma components. Skips existing. (${getShortcutLabel('G', true)})`
  const SparkleIcon = () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.582a.5.5 0 0 1 0 .963L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z" />
      <path d="M20 3v4" />
      <path d="M22 5h-4" />
    </svg>
  )

  const SettingsIcon = () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c0 .69.4 1.3 1 1.58.19.09.4.14.61.14H21a2 2 0 0 1 0 4h-.09c-.21 0-.42.05-.61.14-.6.28-1 .89-1 1.58Z" />
    </svg>
  )

  const usage = usageState.status === 'ready' ? usageState.usage : null
  const usageLabel = usage
    ? usage.plan === 'free'
      ? `${usage.used.toLocaleString('en-US')} / ${usage.limit.toLocaleString('en-US')} free`
      : `${usage.used.toLocaleString('en-US')} / ${usage.limit.toLocaleString('en-US')} this month`
    : usageState.status === 'loading' ? 'Loading usage…' : 'Usage unavailable'
  const usageTitle = usage?.plan === 'pro' && usage.resetsAt
    ? `Pro: ${usage.used.toLocaleString('en-US')} of ${usage.limit.toLocaleString('en-US')} descriptions used this month. Resets ${new Date(usage.resetsAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' })}.`
    : usage?.plan === 'free'
      ? `Free: ${usage.used.toLocaleString('en-US')} of ${usage.limit.toLocaleString('en-US')} lifetime credits used. Text uses 1 credit; requests with an image use 2.`
      : usageState.status === 'error' || usageState.status === 'unavailable' ? usageState.message : 'Loading current usage.'
  const canUpgrade = usage?.plan === 'free'
  const usageAction = canUpgrade ? onUpgrade : usageState.status === 'error' ? onRetryUsage : undefined
  const actionLabel = canUpgrade ? `Upgrade to Pro. ${usageTitle}` : 'Retry usage'

  const RefreshIcon = () => (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M8 2.5a5.487 5.487 0 0 0-4.131 1.869l1.204 1.204A.25.25 0 0 1 4.896 6H1.25A.25.25 0 0 1 1 5.75V2.104a.25.25 0 0 1 .427-.177l1.38 1.38A7.001 7.001 0 0 1 14.95 7.16a.75.75 0 0 1-1.49.178A5.501 5.501 0 0 0 8 2.5ZM1.705 8.005a.75.75 0 0 1 .834.656 5.501 5.501 0 0 0 9.592 2.97l-1.204-1.204a.25.25 0 0 1 .177-.427h3.646a.25.25 0 0 1 .25.25v3.646a.25.25 0 0 1-.427.177l-1.38-1.38A7.002 7.002 0 0 1 1.05 8.84a.75.75 0 0 1 .656-.834Z" />
    </svg>
  )

  const iconButtonStyle = {
    width: 32,
    height: 32,
    borderRadius: '6px',
    border: '1px solid var(--figma-color-border)',
    backgroundColor: 'var(--figma-color-bg)',
    color: 'var(--figma-color-text)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    flexShrink: 0
  }
  const usageStyle = {
    ...iconButtonStyle,
    width: 'auto',
    maxWidth: 170,
    padding: '0 8px',
    color: usageAction ? 'var(--figma-color-text)' : 'var(--figma-color-text-secondary)',
    fontSize: '10px',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    flexShrink: 1,
    cursor: usageAction ? 'pointer' : 'default'
  }
  const usageContent = (
    // The UI library sets `cursor: default` on spans, which would hide the button's pointer.
    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', cursor: 'inherit' }}>{usageLabel}</span>
  )

  return (
    <div style={{
      flexShrink: 0,
      backgroundColor: 'color-mix(in oklab, var(--figma-color-bg-secondary) 94%, var(--figma-color-text))',
      borderBottom: '1px solid var(--figma-color-border)'
    }}>
      <div style={{
        padding: '12px 12px 8px',
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        minHeight: '48px',
        boxSizing: 'border-box'
      }}>
        <h1
          title={pageName === undefined ? scopeLabel : `${scopeLabel} · ${pageName}`}
          style={{
            margin: 0,
            padding: 0,
            flex: 1,
            minWidth: 0,
            fontSize: '12px',
            lineHeight: '18px',
            fontWeight: 500,
            color: 'var(--figma-color-text)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap'
          }}
        >
          <span style={{ color: pageName === undefined ? undefined : 'var(--figma-color-text-secondary)' }}>
            {scopeLabel}
          </span>
          {pageName !== undefined && (
            <span style={{ fontWeight: 600 }}> · {pageName}</span>
          )}
        </h1>

        {usageAction ? (
          <button
            type="button"
            title={canUpgrade ? actionLabel : usageTitle}
            aria-label={actionLabel}
            onClick={usageAction}
            style={usageStyle}
          >
            {canUpgrade ? usageContent : actionLabel}
          </button>
        ) : (
          <span title={usageTitle} style={usageStyle}>
            {usageContent}
          </span>
        )}

        {/* Refresh component scan */}
        <button
          onClick={onRefreshClick}
          disabled={isRefreshing || isGenerating}
          aria-label={refreshTitle}
          title={isRefreshing ? 'Refreshing components...' : refreshTitle}
          style={{
            ...iconButtonStyle,
            color: isRefreshing || isGenerating
              ? 'var(--figma-color-text-disabled)'
              : 'var(--figma-color-text)',
            cursor: isRefreshing || isGenerating ? 'not-allowed' : 'pointer',
            opacity: isRefreshing || isGenerating ? 0.5 : 1
          }}
        >
          <RefreshIcon />
        </button>

        <button
          onClick={onSettingsClick}
          aria-label="Settings"
          title="Settings"
          style={iconButtonStyle}
        >
          <SettingsIcon />
        </button>
      </div>

      <div style={{
        padding: '0 12px 12px',
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        boxSizing: 'border-box'
      }}>
        <div
          style={{
            flex: 1,
            border: '1px solid var(--figma-color-border)',
            borderRadius: '6px',
            backgroundColor: 'var(--figma-color-bg)',
            position: 'relative',
            minWidth: 0
          }}
        >
          <input
            ref={searchInputRef}
            type="text"
            aria-label="Search components"
            placeholder={`Search components... (${getShortcutLabel('F')})`}
            value={searchValue}
            onInput={(e) => onSearchChange((e.target as HTMLInputElement).value)}
            style={{
              width: '100%',
              height: '32px',
              padding: '0 12px 0 32px',
              border: 'none',
              borderRadius: '6px',
              backgroundColor: 'transparent',
              color: 'var(--figma-color-text)',
              fontSize: '12px',
              outline: 'none',
              boxSizing: 'border-box'
            }}
          />
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="var(--figma-color-text-secondary)"
            stroke-width="2"
            style={{
              position: 'absolute',
              left: '10px',
              top: '50%',
              transform: 'translateY(-50%)',
              pointerEvents: 'none'
            }}
          >
            <circle cx="11" cy="11" r="8" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
        </div>

        {isGenerating ? (
          <Button
            onClick={onCancelClick}
            danger
            title="Already-written descriptions stay."
            style={{ flexShrink: 0 }}
          >
            Stop remaining ({progress.current}/{progress.total})
          </Button>
        ) : (
          <button
            onClick={onGenerateAllClick}
            disabled={!canGenerateAll}
            title={generateTitle}
            style={{
              height: 32,
              padding: '0 12px',
              borderRadius: '6px',
              border: 'none',
              backgroundColor: 'var(--figma-color-bg-brand)',
              color: 'var(--figma-color-text-onbrand)',
              fontSize: '12px',
              fontWeight: 500,
              cursor: canGenerateAll ? 'pointer' : 'not-allowed',
              opacity: canGenerateAll ? 1 : 0.5,
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              flexShrink: 0,
              whiteSpace: 'nowrap'
            }}
          >
            <SparkleIcon /> {generateLabel}
          </button>
        )}
      </div>

      {notice && (
        <div role="alert" title={notice} style={{
          padding: '6px 12px 0',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          color: 'var(--figma-color-text-danger)',
          fontSize: '10px'
        }}>
          {notice}
        </div>
      )}
    </div>
  )
}
