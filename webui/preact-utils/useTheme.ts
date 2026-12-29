import { useEffect } from 'preact/hooks'
import { useLocalStorage } from './useLocalStorage'

// TODO: configurable (later)
const KEY = 'clown-circus-theme'

// Light/dark theme: persisted state applied to <html data-theme> so the CSS tokens recolour.
export const useTheme = () => {
  const theme = useLocalStorage(KEY, 'dark')
  const toggleTheme = () => { theme.value = theme.value === 'dark' ? 'light' : 'dark' }

  useEffect(() => { document.documentElement.dataset.theme = theme.value }, [theme.value])

  return { theme: theme.value, toggleTheme }
}
