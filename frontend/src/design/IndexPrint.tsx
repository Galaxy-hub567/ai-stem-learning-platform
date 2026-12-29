type Motif = 'pages' | 'wave' | 'ruler' | 'lens'

// Small subject-specific engravings for empty states and section headings.
export default function IndexPrint({ motif = 'pages' }: { motif?: Motif }) {
  return (
    <svg className="index-print" viewBox="0 0 200 90" fill="none" stroke="currentColor"
      strokeWidth="1.05" strokeLinejoin="round" aria-hidden="true">
      {motif === 'pages' && Array.from({ length: 6 }, (_, i) => (
        <path key={i} d="M48 26 96 6 152 22 102 44Z" transform={`translate(0 ${i * 7.8})`}
          fill="var(--surface)" />)).reverse()}
      {motif === 'ruler' && Array.from({length: 18}, (_, i) => (
        <path key={i} d="M35 40 100 11 165 40 100 69Z" transform={`rotate(${i * 2 - 17} 100 40)`} />
      ))}
      {motif === 'wave' && Array.from({ length: 18 }, (_, i) => (
        <path key={i} d={`M6 ${47 + i} C52 ${-60 + 6 * i} 136 ${137 - i * 8} 194 ${28 + i}`} />
      ))}
      {motif === 'lens' && Array.from({length: 13}, (_, i) => (
        <ellipse key={i} cx="100" cy="45" rx="55" ry="16" transform={`rotate(${i * 5 - 30} 100 45)`} />
      ))}
      <circle cx="153" cy="20" r="4.2" fill="var(--vermilion)" stroke="none" />
    </svg>
  )
}
