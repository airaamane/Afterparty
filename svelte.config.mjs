import { vitePreprocess } from '@sveltejs/vite-plugin-svelte'

export default {
  preprocess: vitePreprocess(),
  compilerOptions: {
    // Runes mode everywhere: no legacy `export let`, `$:` or stores syntax.
    runes: true
  }
}
