/** The tabs that stay, in their order. An active one that goes hands over to its right neighbour, else its left. */
export function keepTabs(tabs: string[], active: string, keep: (id: string) => boolean): { tabs: string[]; active: string } {
  const left = tabs.filter(keep)
  const at = tabs.indexOf(active)
  return { tabs: left, active: left.includes(active) ? active : (tabs.slice(at + 1).find(keep) ?? left.at(-1) ?? '') }
}
