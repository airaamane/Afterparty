<!-- Icon + name, used in every table. Purely presentational: props only. -->
<script lang="ts">
  interface Props {
    name: string
    kind: 'dir' | 'file' | 'other'
    cloud?: boolean
    warn?: boolean
    hint?: string
  }
  let { name, kind, cloud = false, warn = false, hint }: Props = $props()
</script>

<span class="item" title={hint ?? name}>
  <span class="icon {kind}" aria-hidden="true"></span>
  <span class="name" class:other={kind === 'other'}>{name}</span>
  {#if cloud}<span class="badge accent" title="Contains cloud-only files (counted as 0 bytes on disk)">cloud</span>{/if}
  {#if warn}<span class="badge warn" title="Some items inside could not be read">!</span>{/if}
</span>

<style>
  .item {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    max-width: 100%;
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .name.other {
    color: var(--fg-muted);
    font-style: italic;
  }
  .icon {
    flex: none;
    width: 14px;
    height: 11px;
    border-radius: 2px;
  }
  .icon.dir {
    background: var(--tm-1);
    clip-path: polygon(0 0, 40% 0, 50% 18%, 100% 18%, 100% 100%, 0 100%);
  }
  .icon.file {
    width: 10px;
    height: 13px;
    margin: 0 2px;
    background: var(--tm-0);
    clip-path: polygon(0 0, 65% 0, 100% 30%, 100% 100%, 0 100%);
  }
  .icon.other {
    background: var(--tm-other);
    border-radius: 50%;
    width: 10px;
    height: 10px;
    margin: 0 2px;
  }
</style>
