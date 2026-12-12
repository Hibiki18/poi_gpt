import React from 'react'
import { faOpenai } from '@fortawesome/free-brands-svg-icons/faOpenai'

export function ChatGPTIcon({ size = 22 }) {
  const [width, height, , , path] = faOpenai.icon
  return <svg width={size} height={size} viewBox={'0 0 ' + width + ' ' + height}
    fill="currentColor" aria-hidden="true" data-icon="openai"><path d={path} /></svg>
}

const paths = {
  detach: 'M10 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5M14 3h7v7M21 3 10 14',
  dock: 'M10 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5M10 7v7h7M10 14 21 3',
  history: 'M3 12a9 9 0 1 1 2.6 6.4M3 5v7h7M12 7v5l4 2',
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0M16 16l5 5',
  trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
  compose: 'M11 5H6a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-5M10 14l.6-3.6 7.6-7.6a2.1 2.1 0 0 1 3 3l-7.6 7.6z',
  down: 'm6 9 6 6 6-6',
  right: 'm9 6 6 6-6 6',
  left: 'm15 6-6 6 6 6',
  sliders: 'M4 7h8m5 0h3M4 17h3m5 0h8M17 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M12 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  back: 'M20 12H4m6-6-6 6 6 6',
  close: 'M5 5l14 14M5 19 19 5',
  send: 'M12 20V4M5 11l7-7 7 7',
  stop: 'M6 6h12v12H6z',
  clipboard: 'M8 5H5v16h14V5h-3M8 3h8v4H8zM8.5 13l2.5 2.5 4.5-5',
  anchor: 'M12 8v13M8 11h8M5 14H2l1 3m16-3h3l-1 3M2 14q3 6 10 7 7-1 10-7M15 5a3 3 0 1 0-6 0 3 3 0 0 0 6 0',
  bell: 'M6 9a6 6 0 0 1 12 0q0 5 2.5 8h-17Q6 14 6 9M10 20q2 2 4 0',
  data: 'M3 6a9 3 0 1 0 18 0 9 3 0 1 0-18 0v12a9 3 0 1 0 18 0V6M3 12a9 3 0 1 0 18 0',
  copy: 'M9 9h11v12H9zM15 5V3H4v12h1',
  check: 'M4 12l5 5L20 6',
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v6M12 7v.5',
  undo: 'M9 5 4 10l5 5m-5-5h10a5 5 0 1 1 0 10h-3',
  reload: 'M21 4v6h-6M3 20v-6h6M20 9a8.5 8.5 0 0 0-16-1M4 15a8.5 8.5 0 0 0 16 1',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
}

export function Icon({ name, size = 18 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill={name === 'stop' ? 'currentColor' : 'none'}
    aria-hidden="true" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} />
  </svg>
}

export function IconButton({ name, label, ...props }) {
  return <button type="button" aria-label={label} title={label} className="pg-icon" {...props}><Icon name={name} /></button>
}

// Render a small Markdown subset as React text. No HTML, remote media,
// navigation or URL handling in the Node-enabled poi renderer.
function inline(text) {
  return text.split(/(\*\*[^*\n]+\*\*|\x60[^\x60\n]+\x60)/).map((part, i) =>
    !part || i % 2 === 0 ? part : part[0] === '*' ? <strong key={i}>{part.slice(2, -2)}</strong> : <code key={i}>{part.slice(1, -1)}</code>)
}

const cells = line => line.trim().replace(/^\||\|$/g, '').split('|').map(t => t.trim())
export const Answer = React.memo(function Answer({ text }) {
  const lines = text.split(/\r?\n/)
  const output = []
  let block = null
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (/^\x60{3}/.test(line)) {
      if (block) output.push(<pre key={i}>{block.join('\n')}</pre>)
      block = block ? null : []
    } else if (block) block.push(line)
    else if (line.includes('|') && lines[i + 1]?.includes('|') && cells(lines[i + 1]).every(x => /^:?-{2,}:?$/.test(x))) {
      const headings = cells(line)
      const rows = []
      i++
      while (lines[i + 1]?.includes('|')) rows.push(cells(lines[++i]))
      output.push(<div key={i} className="pg-table"><table><thead><tr>{headings.map((t, j) => <th key={j}>{inline(t)}</th>)}</tr></thead>
        <tbody>{rows.map((row, r) => <tr key={r}>{row.map((t, j) => <td key={j}>{inline(t)}</td>)}</tr>)}</tbody></table></div>)
    } else if (/^#{1,6} /.test(line)) output.push(<div className="pg-heading" key={i}>{inline(line.replace(/^#+ /, ''))}</div>)
    else output.push(<div key={i}>{line ? inline(line.replace(/^[-*] /, '• ')) : <div className="pg-gap" />}</div>)
  }
  if (block) output.push(<pre key="partial">{block.join('\n')}</pre>)
  return output
})
