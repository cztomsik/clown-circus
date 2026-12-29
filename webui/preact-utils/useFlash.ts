import { signal } from '@preact/signals'

const sig = signal<string | null>(null)
let timer: ReturnType<typeof setTimeout> | undefined

// shared for all useFlash() callers
const flash = {
  get flash() {
    return sig.value
  },

  flashMsg: (msg: string) => {
    clearTimeout(timer)
    timer = setTimeout(() => sig.value = null, 6000)

    sig.value = msg
  }
}

export const useFlash = () => flash
