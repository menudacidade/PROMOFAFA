/**
 * MODELO PARA DESENVOLVIMENTO LOCAL
 *
 * Passos:
 *   1. Copie este arquivo: js/env.local.example.js → js/env.local.js
 *   2. Substitua os valores pelos seus dados reais do Supabase
 *   3. O arquivo js/env.local.js está no .gitignore — nunca será commitado
 *
 * Em produção (Netlify), o js/env.js é gerado automaticamente pelo build.js
 * com as variáveis definidas no painel do Netlify.
 */
window.__env = {
  SUPABASE_URL:      'https://SEU_PROJETO.supabase.co',
  SUPABASE_ANON_KEY: 'eyJhbGci...SUA_CHAVE_ANON_AQUI...'
};
