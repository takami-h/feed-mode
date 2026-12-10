import js from '@eslint/js';
import tseslint from 'typescript-eslint';

const htmlWriteMessage =
  'HTML を文字列として DOM に書き込む API は使用禁止です（XSS 対策）。textContent や createElement を使ってください。';

export default tseslint.config(
  { ignores: ['dist/', 'node_modules/'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      'no-restricted-properties': [
        'error',
        { property: 'innerHTML', message: htmlWriteMessage },
        { property: 'outerHTML', message: htmlWriteMessage },
        { property: 'insertAdjacentHTML', message: htmlWriteMessage },
        { object: 'document', property: 'write', message: htmlWriteMessage },
        { object: 'document', property: 'writeln', message: htmlWriteMessage },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: 'Property[key.name=/^(innerHTML|outerHTML)$/]',
          message: htmlWriteMessage,
        },
        {
          selector:
            'MemberExpression[computed=true][property.value=/^(innerHTML|outerHTML|insertAdjacentHTML)$/]',
          message: htmlWriteMessage,
        },
      ],
    },
  },
);
