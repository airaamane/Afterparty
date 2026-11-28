<script lang="ts">
  import { toast } from '../lib/toast.svelte'
</script>

{#if toast.current}
  {#key toast.current.id}
    <div class="toast" class:error={toast.current.kind === 'error'} role="alert">
      <span>{toast.current.text}</span>
      <button type="button" aria-label="Dismiss" onclick={() => toast.dismiss()}>×</button>
    </div>
  {/key}
{/if}

<style>
  .toast {
    position: fixed;
    right: 16px;
    bottom: 54px;
    max-width: 520px;
    display: flex;
    gap: 12px;
    align-items: flex-start;
    padding: 8px 12px;
    border-radius: var(--radius);
    background: var(--bg-elev);
    border: 1px solid var(--border-strong);
    box-shadow: 0 6px 24px rgba(0, 0, 0, 0.25);
    z-index: 10;
  }
  .toast.error {
    border-color: var(--danger);
    color: var(--danger);
  }
  button {
    all: unset;
    cursor: pointer;
    color: var(--fg-muted);
  }
</style>
