import react from 'eslint-plugin-react'
import reactHooks from 'eslint-plugin-react-hooks'

export default [{
  files: ['**/*.{js,jsx}'],
  languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
  linterOptions: { reportUnusedDisableDirectives: 'error' },
  plugins: { react, 'react-hooks': reactHooks },
  rules: {
    'no-unused-vars': 'error',
    'react/jsx-uses-vars': 'error',
    'react/jsx-key': 'error',
    'react-hooks/rules-of-hooks': 'error',
    'react-hooks/exhaustive-deps': 'error',
  },
}]
