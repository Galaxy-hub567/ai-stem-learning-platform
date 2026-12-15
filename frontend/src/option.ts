/** Strip only a label that matches the option's position, leaving the stored answer untouched. */
export function stripOptionPrefix(text: string, letter: string) {
  const prefix = /^\s*(?:([A-D])[.．、)）:：]|[（(]([A-D])[）)])\s*/.exec(text)
  return prefix && (prefix[1] || prefix[2]) === letter ? text.slice(prefix[0].length) : text
}
