// Frappe swaps the live SVG for an animated copy. A ResizeObserver redraw
// during that swap tries to remove the original SVG a second time.
export function mountChart(Chart, container, options) {
  if (!container?.isConnected) return null
  const chart = new Chart(container, { ...options, animate: false })
  return () => {
    chart.destroy()
    container.replaceChildren()
  }
}

export function scheduleCharts(computation, render, onError, frames = window) {
  const cleanups = []
  const frame = frames.requestAnimationFrame(async () => {
    if (computation.invalidated) return
    try {
      await render((Chart, container, options) => {
        if (computation.invalidated) return
        const dispose = mountChart(Chart, container, options)
        if (dispose) cleanups.push(dispose)
      })
    } catch (error) {
      if (!computation.invalidated) onError(error)
    }
  })
  computation.onInvalidate(() => {
    frames.cancelAnimationFrame(frame)
    cleanups.forEach((dispose) => dispose())
  })
}
