import { useCallback, useEffect, useMemo, useState, type FC } from 'react';
import { modelOptionLabels } from '@snaglet/shared/utils';
import { refreshModelData, useModelData } from '@desktop/components/ModelSelector/ModelSelector';
import { Select } from '@desktop/components/controls';
import { cn } from '@desktop/utils/classNames';

import styles from './AgentModelEditor.module.scss';
import { getErrorMessage } from '@snaglet/shared/utils';

export interface AgentModelEditorValue {
  providerId: string | null;
  modelId: string | null;
  credentialId: string | null;
  /** Only meaningful when the consumer renders the fallback toggle
   *  (`showFallbackToggle`). When true, a provider error fails the turn
   *  loudly instead of retrying on the next candidate model. */
  disableFallback?: boolean;
}

interface AgentModelEditorProps {
  /** Current persisted value. The editor will reseed its pending state
   *  whenever any field of `value` changes (so external refresh works). */
  value: AgentModelEditorValue;
  /** Optional fallback (e.g. the agent's own defaults) used to *prefill*
   *  the dropdowns when `value` has nulls. Purely a display concern:
   *  `hasOverride` (Reset button visibility) is still driven by raw
   *  `value`, so Reset only shows when there's an actual override.
   *  When undefined, null fields render blank. */
  fallback?: AgentModelEditorValue;
  /** Persist callback, called as soon as a select changes (a select is a
   *  discrete choice, so there is nothing to debounce). A provider change is
   *  the exception: it resets the model, so the save waits until a model is
   *  chosen rather than persisting a model-less agent. Should throw on
   *  failure: the error shows inline and the pending selection is kept, so
   *  the user can re-pick to retry. */
  onSave: (next: AgentModelEditorValue) => Promise<void>;
  /** When true, the editor permits `null` ("inherit / use default") for
   *  each field and renders a "Reset to default" button when any field
   *  is non-null. When false (e.g. editing an agent's own defaults),
   *  fields cannot be cleared back to null — there is no upstream default
   *  to inherit from. */
  allowNull?: boolean;
  /** Optional empty-option label for the provider select. Defaults to
   *  "— inherit —" when allowNull, otherwise hidden. */
  emptyOptionLabel?: string;
  /** When true, renders a "Disable model fallback" checkbox that rides
   *  the same pending flow as the selects. The current state
   *  comes from `value.disableFallback` and is persisted via `onSave`. */
  showFallbackToggle?: boolean;
  /** Label-left rows for a narrow surface, announced as a group named
   *  `label`; `quiet` makes them smaller. The credential select shows only
   *  when the provider has several. The editor draws no reset, status or
   *  save error here: the caller shows its own, so `onSave` should not throw. */
  compact?: { label: string; quiet?: boolean };
  /** Locks the selects while the caller saves something of its own. */
  disabled?: boolean;
}

const FLASH_MS = 1800;
const KEYLESS_PROVIDER_IDS = new Set(['ollama', 'lm-studio', 'apple-on-device']);

/** Shared editor for provider / model / credential selection.
 *
 *  Used for an agent's own defaults (allowNull=false) and for its summary
 *  model override (allowNull=true).
 *
 *  Component is presentational — the caller owns persistence (`onSave`)
 *  and decides what "clear" means for its target row.
 */
export const AgentModelEditor: FC<AgentModelEditorProps> = ({
  value,
  fallback,
  onSave,
  allowNull = false,
  emptyOptionLabel,
  showFallbackToggle: _showFallbackToggle = false,
  compact,
  disabled = false,
}) => {
  const { providers, models, credentials, loading } = useModelData();

  // The preferred credential if it is this provider's, else the provider's
  // declared primary credential — what the run path
  // (resolveCredentialIdForModel) actually uses when no credential is pinned.
  // Serves as the display/seed default for the credential select so "no pin"
  // never renders as an empty field. Both are validated against the loaded
  // credential rows so a stale pointer, or another provider's credential,
  // can't select a ghost.
  const resolveCredentialId = useCallback(
    (providerId: string | null, preferredId: string | null = null): string | null => {
      const own = credentials.filter((credential) => credential.providerId === providerId);
      const primaryId = providers.find(
        (candidate) => candidate.id === providerId
      )?.primaryCredentialId;
      return (
        (
          own.find((credential) => credential.id === preferredId) ??
          own.find((credential) => credential.id === primaryId)
        )?.id ?? null
      );
    },
    [providers, credentials]
  );

  // Baseline for pending-state seeding: the override where a field has one,
  // else the fallback, so the dropdowns display the value actually in use.
  // `hasOverride` (Reset visibility) still keys on raw `value` further down,
  // so prefill never lies about state.
  const baselineProviderId = value.providerId ?? fallback?.providerId ?? null;
  const baselineModelId = value.modelId ?? fallback?.modelId ?? null;
  // With no explicit or inherited credential, the baseline resolves to the
  // provider's primary credential — the auto-selection the server applies at
  // run time, made visible (and persisted alongside the user's next edit).
  const baselineCredentialId = resolveCredentialId(
    baselineProviderId,
    value.credentialId ?? fallback?.credentialId ?? null
  );
  const baselineDisableFallback = value.disableFallback ?? fallback?.disableFallback ?? false;

  const [pendingProviderId, setPendingProviderId] = useState<string | null>(baselineProviderId);
  const [pendingModelId, setPendingModelId] = useState<string | null>(baselineModelId);
  const [pendingCredentialId, setPendingCredentialId] = useState<string | null>(
    baselineCredentialId
  );
  const [pendingDisableFallback, setPendingDisableFallback] =
    useState<boolean>(baselineDisableFallback);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);

  // Reseed pending state whenever the persisted value OR fallback changes
  // (e.g. caller refreshes the underlying record, agent selection changes,
  // or the agent's own defaults are edited from another surface).
  useEffect(() => {
    setPendingProviderId(baselineProviderId);
    setPendingModelId(baselineModelId);
    setPendingCredentialId(baselineCredentialId);
    setPendingDisableFallback(baselineDisableFallback);
    setError(null);
    setSavedAt(null);
  }, [baselineProviderId, baselineModelId, baselineCredentialId, baselineDisableFallback]);

  // Auto-dismiss "saved" indicator.
  useEffect(() => {
    if (savedAt === null) return;
    const t = window.setTimeout(() => setSavedAt(null), FLASH_MS);
    return () => window.clearTimeout(t);
  }, [savedAt]);

  // hasOverride keys on raw `value` only — so the Reset button only
  // appears when there's an *actual* persisted override, never just
  // because the fallback prefilled non-null values.
  const hasOverride =
    value.providerId !== null || value.modelId !== null || value.credentialId !== null;

  // Filter models/credentials to those matching the chosen provider.
  // When provider is null we show everything (rare in practice — mostly
  // useful in the "inherit" case so users can still see what's available).
  const modelsForProvider = useMemo(
    () => (pendingProviderId ? models.filter((m) => m.providerId === pendingProviderId) : models),
    [models, pendingProviderId]
  );
  // The list arrives in picker order; two models that share a display name
  // (an alias and its dated snapshot) get distinct labels.
  const modelLabels = useMemo(() => modelOptionLabels(modelsForProvider), [modelsForProvider]);
  const credentialsForProvider = useMemo(
    () =>
      pendingProviderId
        ? credentials.filter((c) => c.providerId === pendingProviderId)
        : credentials,
    [credentials, pendingProviderId]
  );
  const credentialRequired =
    pendingProviderId !== null && !KEYLESS_PROVIDER_IDS.has(pendingProviderId);
  const missingRequiredCredential = !loading && credentialRequired && pendingCredentialId === null;
  const locked = loading || saving || disabled;
  const size = compact?.quiet ? 'sm' : 'md';
  const fieldClass = compact ? styles.compactField : styles.modelEditorField;
  const labelClass = compact ? undefined : styles.modelEditorLabel;

  // Reads its argument rather than pending state so a select's onChange can
  // save the value it just chose without waiting for the state update to flush.
  const persist = useCallback(
    async (next: AgentModelEditorValue) => {
      setSaving(true);
      setError(null);
      try {
        await onSave(next);
        setSavedAt(Date.now());
      } catch (err) {
        // Keep the pending selection so the user can re-pick to retry.
        setError(getErrorMessage(err, 'Save failed'));
      } finally {
        setSaving(false);
      }
    },
    [onSave]
  );

  // Soft metadata check: the per-request output
  const handleProviderChange = useCallback(
    (next: string | null) => {
      setPendingProviderId(next);
      // Another provider's models may have been imported since the last read.
      refreshModelData();
      // A provider change invalidates the model and atomically selects that
      // provider's declared primary credential. Never carry a credential across
      // providers, and never guess from the most recently updated credential.
      setPendingModelId(null);
      setPendingCredentialId(resolveCredentialId(next));
      // Intentionally not persisted here: model just reset to null, and
      // writing a provider with no model would leave the agent model-less.
      // The save fires when a model is chosen below.
    },
    [resolveCredentialId]
  );

  const handleModelChange = useCallback(
    (next: string | null) => {
      setPendingModelId(next);
      void persist({
        providerId: pendingProviderId,
        modelId: next,
        credentialId: pendingCredentialId,
        disableFallback: pendingDisableFallback,
      });
    },
    [persist, pendingProviderId, pendingCredentialId, pendingDisableFallback]
  );

  const handleCredentialChange = useCallback(
    (next: string | null) => {
      setPendingCredentialId(next);
      refreshModelData();
      // Same rule as a provider change: with no model picked yet, saving
      // would write a model-less agent. The credential rides along with the
      // model save instead.
      if (pendingModelId !== null) {
        void persist({
          providerId: pendingProviderId,
          modelId: pendingModelId,
          credentialId: next,
          disableFallback: pendingDisableFallback,
        });
      }
    },
    [persist, pendingProviderId, pendingModelId, pendingDisableFallback]
  );

  const handleReset = useCallback(async () => {
    // The persisted value is null (inherit), but the pending fields reseed
    // from the fallback so the selects show what "default" resolves to.
    // An override equal to the fallback leaves the baseline unchanged, so the
    // reseed effect would not run.
    const fallbackProviderId = fallback?.providerId ?? null;
    setPendingProviderId(fallbackProviderId);
    setPendingModelId(fallback?.modelId ?? null);
    setPendingCredentialId(resolveCredentialId(fallbackProviderId, fallback?.credentialId ?? null));
    setPendingDisableFallback(fallback?.disableFallback ?? false);
    setSaving(true);
    setError(null);
    try {
      await onSave({ providerId: null, modelId: null, credentialId: null, disableFallback: false });
      setSavedAt(Date.now());
    } catch (err) {
      setError(getErrorMessage(err, 'Reset failed'));
    } finally {
      setSaving(false);
    }
  }, [onSave, fallback, resolveCredentialId]);

  const inheritLabel = emptyOptionLabel ?? '— inherit —';

  return (
    <div
      className={cn(styles.modelEditor, compact && styles.compact)}
      role={compact ? 'group' : undefined}
      aria-label={compact?.label}
      data-quiet={compact?.quiet || undefined}
    >
      <div className={styles.modelEditorGrid}>
        <label className={fieldClass}>
          <span className={labelClass}>Provider</span>
          <Select
            size={size}
            value={pendingProviderId ?? ''}
            disabled={locked}
            onChange={(e) => handleProviderChange(e.target.value === '' ? null : e.target.value)}
          >
            {allowNull && <option value="">{inheritLabel}</option>}
            {!allowNull && pendingProviderId === null && (
              <option value="" disabled>
                Select provider…
              </option>
            )}
            {pendingProviderId !== null && !providers.some((p) => p.id === pendingProviderId) && (
              <option value={pendingProviderId}>{pendingProviderId}</option>
            )}
            {providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name || p.id}
              </option>
            ))}
          </Select>
        </label>

        <label className={fieldClass}>
          <span className={labelClass}>Model</span>
          <Select
            size={size}
            value={pendingModelId ?? ''}
            disabled={locked || pendingProviderId === null || missingRequiredCredential}
            onChange={(e) => handleModelChange(e.target.value === '' ? null : e.target.value)}
          >
            {allowNull && <option value="">{inheritLabel}</option>}
            {!allowNull && pendingModelId === null && (
              <option value="" disabled>
                Select model…
              </option>
            )}
            {pendingModelId !== null &&
              !modelsForProvider.some((m) => m.modelId === pendingModelId) && (
                <option value={pendingModelId}>{pendingModelId}</option>
              )}
            {modelsForProvider.map((m, index) => {
              // The option value is `m.modelId` (upstream identifier
              // like "gpt-4o"), not `m.id` (row PK). This is what gets
              // persisted to agent.modelId / participant.modelId.
              // Plan-blocked models stay selectable (pinnable) — a native
              // <option> can't hold a badge, so the label carries the note.
              const planBlocked = m.metadata?.entitlement?.status === 'plan_blocked';
              const label = modelLabels[index] ?? m.modelId;
              return (
                <option key={m.id} value={m.modelId}>
                  {planBlocked ? `${label} — not on your plan` : label}
                </option>
              );
            })}
          </Select>
        </label>
      </div>

      {pendingProviderId !== null && (!compact || credentialsForProvider.length > 1) && (
        <label className={fieldClass}>
          <span className={labelClass}>Credential</span>
          <Select
            size={size}
            value={pendingCredentialId ?? ''}
            disabled={locked}
            onChange={(e) => handleCredentialChange(e.target.value === '' ? null : e.target.value)}
          >
            {!compact && (
              <option value="">
                {credentialsForProvider.length === 0
                  ? 'No saved credential for this provider'
                  : 'Select credential…'}
              </option>
            )}
            {credentialsForProvider.map((c) => {
              // Badge the provider's primary credential — it is what runs
              // whenever no credential is explicitly chosen, so the label
              // should say so wherever it appears.
              const isPrimary = c.id === resolveCredentialId(pendingProviderId);
              const label = c.label || c.id;
              return (
                <option key={c.id} value={c.id}>
                  {isPrimary ? `${label} (primary)` : label}
                </option>
              );
            })}
          </Select>
        </label>
      )}

      {compact ? (
        missingRequiredCredential && (
          <p className={styles.compactNote}>
            Save a credential for this provider before choosing a model.
          </p>
        )
      ) : (
        <div className={styles.modelEditorActions}>
          {allowNull && hasOverride && (
            <button
              type="button"
              className={styles.resetBtn}
              disabled={locked}
              onClick={handleReset}
            >
              Reset to default
            </button>
          )}
          {saving && <span className={styles.modelEditorStatus}>Saving…</span>}
          {missingRequiredCredential && !error && (
            <span className={styles.modelEditorError}>
              Save a credential for this provider before choosing a model
            </span>
          )}
          {savedAt !== null && !saving && <span className={styles.modelEditorStatus}>Saved</span>}
          {error && <span className={styles.modelEditorError}>{error}</span>}
        </div>
      )}
    </div>
  );
};
