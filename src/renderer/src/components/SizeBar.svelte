<script lang="ts">
  interface Props {
    /** 0..1 */
    fraction: number
  }
  let { fraction }: Props = $props()
  const pct = $derived(Math.max(0, Math.min(1, fraction)) * 100)
</script>

<span class="bar" aria-hidden="true"><span class="fill" style:width="{pct}%"></span></span>

<style>
  .bar {
    display: inline-block;
    width: 100%;
    height: 6px;
    border-radius: 3px;
    background: var(--bg-sunken);
    overflow: hidden;
    vertical-align: middle;
  }
  .fill {
    display: block;
    height: 100%;
    background: var(--bar);
  }
</style>
