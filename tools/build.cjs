const { buildSync } = require('esbuild')

buildSync({
  entryPoints: ['ui/Panel.jsx'],
  outfile: 'lib/panel.js',
  loader: { '.css': 'text' },
  external: ['react', 'react-dom', '@fortawesome/free-brands-svg-icons'],
  platform: 'node',
  format: 'cjs',
  target: 'es2022',
  bundle: true,
  legalComments: 'none',
})
