/** The last `count` samples are all above `limit` (shared so the page can judge the CPU history it receives). */
export const hot = (samples: number[], limit = 90, count = 5): boolean =>
  samples.length >= count && samples.slice(-count).every((s) => s > limit)
