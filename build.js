/**
 * BUILD SCRIPT — PROMOCITY
 * Executado pelo Netlify antes de publicar o site.
 * Gera js/env.js com as variáveis de ambiente definidas
 * no painel do Netlify (Site configuration → Environment variables).
 *
 * Para desenvolvimento local:
 *   1. Copie js/env.local.example.js para js/env.local.js
 *   2. Preencha com suas credenciais reais
 *   3. Nunca commite js/env.local.js no Git
 */

const fs   = require('fs');
const path = require('path');

const SUPABASE_URL      = process.env.SUPABASE_URL      || '';
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || '';

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  console.error('\n❌  ERRO DE BUILD: Variáveis de ambiente ausentes.');
  console.error('    Defina SUPABASE_URL e SUPABASE_ANON_KEY no painel do Netlify:');
  console.error('    Site → Site configuration → Environment variables\n');
  process.exit(1);
}

const content = `/* Gerado automaticamente pelo build.js — NÃO edite nem commite este arquivo */
window.__env = {
  SUPABASE_URL:      '${SUPABASE_URL}',
  SUPABASE_ANON_KEY: '${SUPABASE_ANON_KEY}'
};
`;

const outPath = path.join(__dirname, 'js', 'env.js');
fs.writeFileSync(outPath, content, 'utf8');
console.log('✅  js/env.js gerado com sucesso.');
